import {pinError} from './delivery-pin.js';
import {operations} from './operations.js';
import {publicPreregistration,preregistrationRoute} from './preregistration.js';
import {welcomeAdmin} from './customer-welcome.js';
import {serviceStatus,serviceControl,publicService,pausedResponse} from './service-control.js';
import {profilePhotoRoute} from './tracking-profile.js';
import {accessReport} from './storefront-accesses.js';
import {courierWalletRoute,courierChargeRoute,managedPayment,managedPaid} from './courier-wallet.js';
import {catalogImageResponse} from './catalog-images.js';
import {shoppingRoute,shoppingAvailability,shoppingByDeliveries,shoppingCanCollect,shoppingCanDeliver} from './shopping.js';
import {publicFeedbackRoute,adminFeedbackRoute} from './feedback.js';
import {walletRoute,walletWebhook} from './wallet.js';
import { socialPreview } from './social-preview.js';
import {adminObservations,reviewObservation} from './address-learning.js';
// =============================================================================
// CR JORNADA ENTREGAS — CONTROLADOR COMPLETO DA API BACK-END
// Compatível com Cloudflare Workers + D1 e Servidor Node.js + SQLite
// =============================================================================

import {
  generateSalt,
  generateSessionToken,
  hashPassword,
  verifyPassword
} from './crypto.js';
import {
  parseBrNumber,
  roundCurrency,
  formatBrCurrency,
  formatBrDecimal,
  calculateDeliveryPricing,
  calculateMotorcycleMetrics,
  calculateMaintenanceStatus
} from './calculations.js';
import {
  calculateFullStreetRoute,
  searchAddresses,
  testMapProviders,
  clearMemoryRouteCache
} from './maps.js';
import {
  DEFAULT_WHATSAPP_TEMPLATE,
  deliveryTemplate,
  formatDeliveryWhatsAppMessage,
  formatMaintenanceAlertMessage,
  connectEvolutionInstance,
  disconnectEvolutionInstance,
  restartEvolutionInstance,
  getEvolutionStatus,
  enqueueWhatsAppNotification,
  processNotificationQueue,
  retryQueueItem,
  getQueueSummary,
  handleEvolutionWebhook
} from './whatsapp.js';
import { streetFeatures, mutateStreet, streetNames, saveStreetName, resetStreetName } from './map-streets.js';
import { generateVapidKeys, sendPushToAudience } from './push.js';
import { buildPdf, buildCsv } from './pdf.js';
import { isCourier, route as courierRoute, distribute, processOffers } from './couriers.js';
import { liveStub,signalOfferChange,waitForOfferChange } from './courier-events.js';
import {privateProfile,privateRoute,registerPrivate,publicEnabled,isInternalGroup,privatePickup,guestEnabled,guestRoute} from './private-clients.js';

// Termos bloqueados pela LGPD no campo de observações/endereço (Seção 11 e 23: proibido armazenar dados de medicamentos/prescrições)
const PROHIBITED_MEDICAL_PATTERNS = /\b(receita\s+m[eé]dica|prescri[cç][aã]o|diagn[oó]stico|cid[-\s]?\d+|tarja\s+preta|antibiótico|psicotr[oó]pico|uso\s+controlado)\b/i;

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'strict-origin-when-cross-origin'
};

function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...SECURITY_HEADERS,
      ...extraHeaders
    }
  });
}

function fileResponse(body, { contentType, filename }) {
  const payload = typeof body === 'string' ? new TextEncoder().encode(body) : body;
  return new Response(payload, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
      ...SECURITY_HEADERS
    }
  });
}

/**
 * Proteção CSRF para requisições que alteram estado.
 * Como o sistema também aceita autenticação por cookie, é indispensável validar
 * a origem. A rota de webhook fica de fora porque é autenticada por token
 * secreto próprio (e é chamada por outro servidor).
 */
function isCrossSiteMutation(request, url) {
  const method = request.method.toUpperCase();
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) return false;
  if (['/api/webhooks/evolution','/api/webhooks/mercadopago'].includes(url.pathname)) return false;

  // Cabeçalhos modernos de Fetch Metadata
  const site = request.headers.get('Sec-Fetch-Site');
  if (site === 'cross-site') return true;

  const origin = request.headers.get('Origin');
  if (!origin) return false; // requisições de CLIs/testes não enviam Origin

  try {
    const originHost = new URL(origin).host;
    const requestHost = request.headers.get('Host') || url.host;
    return originHost !== requestHost;
  } catch {
    return true;
  }
}

function getBahiaDateTimeParts(date = new Date()) {
  try {
    const formatter = new Intl.DateTimeFormat('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    });
    const parts = formatter.formatToParts(date);
    const map = {};
    for (const p of parts) map[p.type] = p.value;
    return {
      isoDate: `${map.year}-${map.month}-${map.day}`,
      brDate: `${map.day}/${map.month}/${map.year}`,
      timeHM: `${map.hour}:${map.minute}`,
      fullIso: `${map.year}-${map.month}-${map.day} ${map.hour}:${map.minute}:${map.second}`
    };
  } catch {
    const iso = date.toISOString();
    return {
      isoDate: iso.slice(0, 10),
      brDate: iso.slice(0, 10).split('-').reverse().join('/'),
      timeHM: iso.slice(11, 16),
      fullIso: iso.slice(0, 19).replace('T', ' ')
    };
  }
}

async function logAudit(db, user, action, entityType, entityId, details = {}, ip = '') {
  try {
    await db
      .prepare(
        `INSERT INTO audit_logs (user_id, user_name, role, pharmacy_id, action, entity_type, entity_id, details_json, ip_address)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        user?.id || null,
        user?.name || 'Sistema',
        user?.role || 'system',
        user?.pharmacy_id || null,
        action,
        entityType,
        String(entityId ?? ''),
        JSON.stringify(details || {}),
        ip || ''
      )
      .run();
  } catch {
    // Continua sem bloquear fluxo
  }
}

async function logFinancialAudit(db, user, action, entityType, entityId, prevVal, newVal) {
  try {
    await db
      .prepare(
        `INSERT INTO financial_audit_logs (user_id, user_name, action, entity_type, entity_id, previous_value_json, new_value_json)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        user?.id || null,
        user?.name || 'Administrador',
        action,
        entityType,
        String(entityId ?? ''),
        JSON.stringify(prevVal || {}),
        JSON.stringify(newVal || {})
      )
      .run();
  } catch {
    // Continua
  }
}

async function authenticateRequest(db, request) {
  const authHeader = request.headers.get('Authorization') || '';
  let token = '';
  if (authHeader.startsWith('Bearer ')) {
    token = authHeader.slice(7).trim();
  } else {
    const cookieHeader = request.headers.get('Cookie') || '';
    const match = cookieHeader.match(/crj_session=([^;]+)/);
    if (match) token = match[1].trim();
  }
  if (!token) return null;

  const session = await db
    .prepare(
      `SELECT s.*, u.name, u.username, u.email, u.role as user_role, u.pharmacy_id as user_pharmacy_id,
              u.permissions_json, u.is_active as user_is_active
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token = ? AND s.expires_at > datetime('now')`
    )
    .bind(token)
    .first();

  if (!session || !session.user_is_active) return null;

  if (session.user_role === 'pharmacy' && !session.user_pharmacy_id) {
    if(await isCourier(db,session.user_id)) session.user_role='courier';
    else if(await privateProfile(db,session.user_id)) session.user_role='private_client';
    else return null;
  }
  let pharmacy = null;
  if (session.user_role === 'pharmacy' && session.user_pharmacy_id) {
    pharmacy = await db
      .prepare('SELECT * FROM pharmacies WHERE id = ?')
      .bind(session.user_pharmacy_id)
      .first();
    if (!pharmacy || !pharmacy.is_active) {
      return null; // Farmácia desativada não pode operar
    }
  }

  let permissions = {};
  try {
    permissions = JSON.parse(session.permissions_json || '{}');
  } catch {
    permissions = {};
  }

  return {
    token,
    id: session.user_id,
    name: session.name,
    username: session.username,
    email: session.email,
    role: session.user_role,
    pharmacy_id: session.user_pharmacy_id,
    permissions,
    pharmacy
  };
}

/**
 * Verifica e dispara alerta preventivo de manutenção pelo WhatsApp quando aplicável (Seção 15)
 */
async function checkAndTriggerMaintenanceWhatsAppAlert(db) {
  const moto = await db.prepare('SELECT * FROM motorcycle_config WHERE id = 1').first();
  if (!moto || !moto.whatsapp_alerts_enabled) return null;

  const status = calculateMaintenanceStatus(moto);
  if (status.should_trigger_whatsapp_alert) {
    const cfg = await db.prepare('SELECT * FROM api_configurations WHERE id = 1').first();
    const messageBody = formatMaintenanceAlertMessage({
      model: moto.model,
      kmRemaining: status.km_remaining_oil
    });
    const idempotencyKey = `MAINT_OIL_${status.next_oil_change_km}`;

    if(cfg?.admin_whatsapp_number) await enqueueWhatsAppNotification(db, {
      idempotencyKey,
      notificationType: 'MANUTENCAO_PREVENTIVA',
      recipientNumber: cfg?.admin_whatsapp_number || '',
      messageBody
    });

    await db
      .prepare('UPDATE motorcycle_config SET last_alert_sent_for_cycle_km = ? WHERE id = 1')
      .bind(status.next_oil_change_km)
      .run();

    await db
      .prepare(
        `INSERT INTO internal_notifications (target_role, type, title, message)
         VALUES ('admin', 'MANUTENCAO_PREVENTIVA', 'Alerta de Troca de Óleo', ?)`
      )
      .bind(`Faltam ${Math.max(0, Math.round(status.km_remaining_oil))} km para a próxima troca de óleo da ${moto.model}.`)
      .run();

    return { triggered: true, message: messageBody };
  }
  return { triggered: false };
}

/**
 * Calcula período inicial e final (YYYY-MM-DD) conforme filtro selecionado
 */
function resolvePeriodRange(periodType, customStart, customEnd) {
  const nowParts = getBahiaDateTimeParts(new Date());
  const today = nowParts.isoDate;
  const [y, m, d] = today.split('-').map(Number);

  if (periodType === 'dia' || periodType === 'today') {
    return { startDate: today, endDate: today };
  }
  if (periodType === 'semana' || periodType === 'week') {
    const dt = new Date(Date.UTC(y, m - 1, d));
    const dayOfWeek = dt.getUTCDay(); // 0 dom .. 6 sab
    const diffToMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
    dt.setUTCDate(dt.getUTCDate() - diffToMonday);
    return { startDate: dt.toISOString().slice(0, 10), endDate: today };
  }
  if (periodType === 'quinzena' || periodType === 'fortnight') {
    const startDay = d <= 15 ? '01' : '16';
    return { startDate: `${y}-${String(m).padStart(2, '0')}-${startDay}`, endDate: today };
  }
  if (periodType === 'ano' || periodType === 'year') {
    return { startDate: `${y}-01-01`, endDate: `${y}-12-31` };
  }
  if (periodType === 'personalizado' || periodType === 'custom') {
    return {
      startDate: customStart || `${y}-${String(m).padStart(2, '0')}-01`,
      endDate: customEnd || today
    };
  }
  // Padrão: mês atual
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return {
    startDate: `${y}-${String(m).padStart(2, '0')}-01`,
    endDate: `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`
  };
}

/**
 * Calcula indicadores financeiros consolidados e rentabilidade por farmácia (Seções 2, 14, 16, 18)
 */
async function buildFinancialAndProfitabilitySummary(db, { startDate, endDate, pharmacyId = null }) {
  const moto = await db.prepare('SELECT * FROM motorcycle_config WHERE id = 1').first();
  const baseMotoMetrics = calculateMotorcycleMetrics(moto, {});

  const pharmaciesRes = pharmacyId
    ? await db.prepare('SELECT * FROM pharmacies WHERE id = ?').bind(pharmacyId).all()
    : await db.prepare('SELECT * FROM pharmacies ORDER BY trade_name ASC').all();
  const pharmacies = pharmaciesRes.results || [];

  // Entregas no período
  let delivQuery = `
    SELECT d.*, p.trade_name as pharmacy_name
    FROM deliveries d
    JOIN pharmacies p ON p.id = d.pharmacy_id
    WHERE substr(d.created_at, 1, 10) >= ? AND substr(d.created_at, 1, 10) <= ?
  `;
  const delivParams = [startDate, endDate];
  if (pharmacyId) {
    delivQuery += ' AND d.pharmacy_id = ?';
    delivParams.push(pharmacyId);
  }
  const delivRes = await db.prepare(delivQuery).bind(...delivParams).all();
  const deliveries = delivRes.results || [];

  // Hodômetro real no período
  const odoRes = await db
    .prepare(
      `SELECT COALESCE(SUM(distance_km), 0) as real_km, COALESCE(SUM(fuel_cost), 0) as odo_fuel_cost
       FROM odometer_logs
       WHERE log_date >= ? AND log_date <= ?`
    )
    .bind(startDate, endDate)
    .first();

  // Despesas reais registradas no período
  let expQuery = `
    SELECT * FROM financial_expenses
    WHERE expense_date >= ? AND expense_date <= ?
  `;
  const expParams = [startDate, endDate];
  if (pharmacyId) {
    expQuery += ' AND (pharmacy_id = ? OR pharmacy_id IS NULL)';
    expParams.push(pharmacyId);
  }
  const expRes = await db.prepare(expQuery).bind(...expParams).all();
  const expenses = expRes.results || [];

  // Receitas manuais/contratuais registradas no período
  let revQuery = `
    SELECT * FROM financial_revenues
    WHERE competence_date >= ? AND competence_date <= ? AND status != 'CANCELADO'
  `;
  const revParams = [startDate, endDate];
  if (pharmacyId) {
    revQuery += ' AND pharmacy_id = ?';
    revParams.push(pharmacyId);
  }
  const revRes = await db.prepare(revQuery).bind(...revParams).all();
  const revenues = revRes.results || [];

  // Fechamentos no período
  let closingsQuery = `
    SELECT * FROM financial_closings
    WHERE period_end >= ? AND period_start <= ?
  `;
  const closingsParams = [startDate, endDate];
  if (pharmacyId) {
    closingsQuery += ' AND pharmacy_id = ?';
    closingsParams.push(pharmacyId);
  }
  const closingsRes = await db.prepare(closingsQuery).bind(...closingsParams).all();
  const closings = closingsRes.results || [];

  // Cálculos globais de entregas concluídas no período
  const completedDeliveries = deliveries.filter((d) => d.status === 'ENTREGUE');
  const cancelledDeliveries = deliveries.filter((d) => d.status === 'CANCELADA');

  const totalBilledDistanceKm = completedDeliveries.reduce(
    (acc, d) => acc + (Number(d.billed_distance_km) || 0),
    0
  );
  const totalCalculatedDistanceKm = completedDeliveries.reduce(
    (acc, d) => acc + (Number(d.calculated_distance_km) || 0),
    0
  );

  // Rentabilidade detalhada por farmácia (Seção 18)
  const pharmacyProfitability = [];
  let totalContractedRevenue = 0;
  let totalBilledDeliveryRevenue = 0;

  const totalCompletedCountAll = completedDeliveries.length;

  for (const pharm of pharmacies) {
    const pDeliveries = deliveries.filter((d) => Number(d.pharmacy_id) === Number(pharm.id));
    const pCompleted = pDeliveries.filter((d) => d.status === 'ENTREGUE');
    const pCancelled = pDeliveries.filter((d) => d.status === 'CANCELADA');

    const pBilledKm = pCompleted.reduce((acc, d) => acc + (Number(d.billed_distance_km) || 0), 0);
    const pDeliveryFeesSum = pCompleted.reduce(
      (acc, d) => acc + (Number(d.final_delivery_fee) || 0),
      0
    );

    // Receita da farmácia conforme modalidade:
    // Para MONTHLY: a receita contratada mensal é monthly_fee (independente do nº de entregas)
    // Para FIXED_PER_DELIVERY ou PER_KM: soma dos final_delivery_fee das entregas concluídas
    let pRevenue = 0;
    if (pharm.billing_mode === 'MONTHLY') {
      pRevenue = pharm.is_active ? Number(pharm.monthly_fee) || 0 : 0;
      totalContractedRevenue += pRevenue;
    } else {
      pRevenue = pDeliveryFeesSum;
      totalBilledDeliveryRevenue += pRevenue;
    }

    // Critério de rateio de custos operacionais da motocicleta (Seção 18)
    const criterion = pharm.cost_allocation_mode || moto?.cost_allocation_criterion || 'PROPORCIONAL_KM_COBRADO';
    let allocatedKm = pBilledKm;
    let criterionDescription = 'Proporcional à quilometragem cobrada nas rotas da farmácia';

    if (criterion === 'PROPORCIONAL_ENTREGAS' && totalCompletedCountAll > 0) {
      const share = pCompleted.length / totalCompletedCountAll;
      const refTotalKm = Number(odoRes?.real_km) > 0 ? Number(odoRes.real_km) : totalBilledDistanceKm;
      allocatedKm = refTotalKm * share;
      criterionDescription = 'Rateio proporcional à quantidade de entregas concluídas';
    } else if (criterion === 'DIRETO' && Number(pharm.direct_allocated_cost) > 0) {
      criterionDescription = 'Custo operacional atribuído diretamente à farmácia';
    }

    const estFuelCost = roundCurrency(allocatedKm * baseMotoMetrics.fuel_cost_per_km);
    const estOilWear = roundCurrency(allocatedKm * baseMotoMetrics.oil_cost_per_km);
    const estTiresWear = roundCurrency(allocatedKm * baseMotoMetrics.tires_cost_per_km);
    const estDrivetrainWear = roundCurrency(allocatedKm * baseMotoMetrics.drivetrain_cost_per_km);
    const estOtherWear = roundCurrency(allocatedKm * baseMotoMetrics.other_maintenance_cost_per_km);

    const directExpensesForPharm = expenses
      .filter((e) => Number(e.pharmacy_id) === Number(pharm.id))
      .reduce((acc, e) => acc + (Number(e.amount) || 0), 0);

    const estOperationalCost =
      criterion === 'DIRETO' && Number(pharm.direct_allocated_cost) > 0
        ? roundCurrency(Number(pharm.direct_allocated_cost) + directExpensesForPharm)
        : roundCurrency(
            estFuelCost + estOilWear + estTiresWear + estDrivetrainWear + estOtherWear + directExpensesForPharm
          );

    const avgRevPerDelivery =
      pCompleted.length > 0 ? roundCurrency(pRevenue / pCompleted.length) : 0;
    const avgCostPerDelivery =
      pCompleted.length > 0 ? roundCurrency(estOperationalCost / pCompleted.length) : 0;
    const estProfitPerDelivery = roundCurrency(avgRevPerDelivery - avgCostPerDelivery);
    const estTotalProfit = roundCurrency(pRevenue - estOperationalCost);
    const marginPct = pRevenue > 0 ? Number(((estTotalProfit / pRevenue) * 100).toFixed(2)) : 0;

    pharmacyProfitability.push({
      pharmacy_id: pharm.id,
      pharmacy_name: pharm.trade_name,
      billing_mode: pharm.billing_mode,
      is_active: Boolean(pharm.is_active),
      completed_deliveries: pCompleted.length,
      cancelled_deliveries: pCancelled.length,
      billed_distance_km: Number(pBilledKm.toFixed(2)),
      allocated_km: Number(allocatedKm.toFixed(2)),
      total_revenue: roundCurrency(pRevenue),
      avg_revenue_per_delivery: avgRevPerDelivery,
      estimated_fuel_cost: estFuelCost,
      estimated_oil_wear: estOilWear,
      estimated_tires_wear: estTiresWear,
      estimated_drivetrain_wear: estDrivetrainWear,
      direct_expenses: roundCurrency(directExpensesForPharm),
      estimated_operational_cost: estOperationalCost,
      estimated_profit_per_delivery: estProfitPerDelivery,
      estimated_monthly_profit: estTotalProfit,
      profit_margin_pct: marginPct,
      is_estimate: true,
      allocation_criterion: criterion,
      allocation_criterion_label: criterionDescription
    });
  }

  // Receitas manuais extras (sem duplicar fechamentos ou entregas)
  const extraManualRevenuesBilled = revenues
    .filter((r) => !r.closing_id && !r.delivery_id)
    .reduce((acc, r) => acc + (Number(r.billed_amount) || 0), 0);

  const extraManualRevenuesReceived = revenues
    .filter((r) => !r.closing_id && !r.delivery_id)
    .reduce((acc, r) => acc + (Number(r.received_amount) || 0), 0);

  const closingsPaidAmount = closings.reduce((acc, c) => acc + (Number(c.amount_paid) || 0), 0);
  const closingsPendingBalance = closings.reduce((acc, c) => acc + (Number(c.balance_due) || 0), 0);

  // Entregas concluídas ainda não incluídas em fechamento
  const unclosedDeliveriesAmount = completedDeliveries
    .filter((d) => !d.closing_id && d.billing_mode !== 'MONTHLY')
    .reduce((acc, d) => acc + (Number(d.final_delivery_fee) || 0), 0);

  // Contratos mensais ainda não fechados no período
  const closedMonthlyPharmIds = new Set(
    closings.filter((c) => c.billing_mode === 'MONTHLY').map((c) => Number(c.pharmacy_id))
  );
  const unclosedMonthlyAmount = pharmacies
    .filter((p) => p.is_active && p.billing_mode === 'MONTHLY' && !closedMonthlyPharmIds.has(Number(p.id)))
    .reduce((acc, p) => acc + (Number(p.monthly_fee) || 0), 0);

  const totalBilled = roundCurrency(
    totalContractedRevenue + totalBilledDeliveryRevenue + extraManualRevenuesBilled
  );
  const totalReceived = roundCurrency(closingsPaidAmount + extraManualRevenuesReceived);
  const totalPendingReceivable = roundCurrency(
    closingsPendingBalance +
      unclosedDeliveriesAmount +
      unclosedMonthlyAmount +
      revenues
        .filter((r) => !r.closing_id && !r.delivery_id)
        .reduce((acc, r) => acc + (Number(r.pending_amount) || 0), 0)
  );

  const totalRealExpenses = roundCurrency(
    expenses.reduce((acc, e) => acc + (Number(e.amount) || 0), 0)
  );

  const realOdometerKm = Number(odoRes?.real_km) || 0;
  const periodMotoMetrics = calculateMotorcycleMetrics(moto, {
    completedDeliveries: completedDeliveries.length,
    periodRevenue: totalBilled,
    billedDistanceKm: totalBilledDistanceKm,
    realDistanceKm: realOdometerKm
  });

  // Resultado financeiro efetivo (Caixa: Recebidos - Despesas Reais)
  const effectiveFinancialResult = roundCurrency(totalReceived - totalRealExpenses);
  // Lucro operacional estimado (Competência: Faturado - Custos Operacionais Estimados/Reais sem duplicidade)
  const estimatedOperationalProfit = roundCurrency(
    totalBilled - periodMotoMetrics.period_operational_cost
  );

  return {
    period: { startDate, endDate },
    deliveries_summary: {
      total: deliveries.length,
      completed: completedDeliveries.length,
      cancelled: cancelledDeliveries.length,
      calculated_distance_km: Number(totalCalculatedDistanceKm.toFixed(2)),
      billed_distance_km: Number(totalBilledDistanceKm.toFixed(2)),
      real_odometer_km: Number(realOdometerKm.toFixed(2))
    },
    financial_totals: {
      contracted_amount: roundCurrency(totalContractedRevenue),
      billed_amount: totalBilled,
      received_amount: totalReceived,
      pending_amount: totalPendingReceivable,
      real_expenses: totalRealExpenses,
      estimated_operational_costs: periodMotoMetrics.period_operational_cost,
      effective_financial_result: effectiveFinancialResult,
      estimated_operational_profit: estimatedOperationalProfit,
      profit_margin_pct: periodMotoMetrics.profit_margin_pct,
      avg_revenue_per_delivery: periodMotoMetrics.avg_revenue_per_delivery,
      avg_cost_per_delivery: periodMotoMetrics.avg_cost_per_delivery
    },
    motorcycle_metrics: periodMotoMetrics,
    pharmacy_profitability: pharmacyProfitability,
    revenues,
    expenses,
    closings
  };
}

export async function handleApiRequest(request, env, ctx) {
  const db = env.DB;
  const onOfferChange=()=>signalOfferChange(env);
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method.toUpperCase();
  if(path.startsWith('/api/public/shopping-image/'))return catalogImageResponse(db,path,method,request.headers.get('If-None-Match'));
  if (path === '/api/social-preview.png' && ['GET','HEAD'].includes(method)) return socialPreview(method);
  if(path==='/api/webhooks/mercadopago'&&method==='POST')return walletWebhook(request,env);
  const clientIp = request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For') || '127.0.0.1';

  if (isCrossSiteMutation(request, url)) {
    return jsonResponse(
      { error: 'Requisição bloqueada por proteção contra CSRF (origem diferente da aplicação).' },
      403
    );
  }

  let body = {};
  if (['POST', 'PUT', 'PATCH'].includes(method)||(method==='DELETE'&&path.startsWith('/api/admin/map-streets/'))) {
    try {
      const streetPath=path.startsWith('/api/admin/map-streets')||path==='/api/admin/map-street-names';
      if(streetPath&&Number(request.headers.get('Content-Length')||0)>40000)return jsonResponse({error:'Rua muito grande.'},413);
      const chatPath=/^\/api\/(?:guest\/chat|(?:courier\/deliveries|private\/orders)\/\d+\/chat)$/.test(path);
      if(chatPath&&Number(request.headers.get('Content-Length')||0)>800000)return jsonResponse({error:'Áudio muito grande.'},413);
      const catalogWrite=/^\/api\/admin\/shopping\/(?:stores|products)(?:\/\d+)?$/.test(path);
      if(catalogWrite&&Number(request.headers.get('Content-Length')||0)>200000)return jsonResponse({error:'Imagem muito grande.'},413);
      const text = await request.text();
      if(catalogWrite&&text.length>200000)return jsonResponse({error:'Imagem muito grande.'},413);
      if(streetPath&&text.length>40000)return jsonResponse({error:'Rua muito grande.'},413);
      if(chatPath&&text.length>800000)return jsonResponse({error:'Áudio muito grande.'},413);
      body = text ? JSON.parse(text) : {};
    } catch {
      return jsonResponse({ error: 'Formato JSON inválido na requisição.' }, 400);
    }
  }

  // ===========================================================================
  // 1. ROTAS PÚBLICAS E AUTENTICAÇÃO (/api/auth/*)
  // ===========================================================================
  if (path === '/api/auth/bootstrap-status' && method === 'GET') {
    const adminRow = await db
      .prepare("SELECT id, username, name FROM users WHERE role = 'admin' LIMIT 1")
      .first();
    const cfg = await db.prepare('SELECT timezone, city_default, state_default FROM api_configurations WHERE id = 1').first();
    return jsonResponse({
      needs_initial_setup: !adminRow,
      has_admin: Boolean(adminRow),
      private_signup_enabled: Boolean(adminRow)&&await publicEnabled(db),
      guest_order_enabled: Boolean(adminRow)&&await guestEnabled(db),
      timezone: 'America/Sao_Paulo',
      city_default: cfg?.city_default || 'Itanhém',
      state_default: cfg?.state_default || 'BA'
    });
  }

  if(path==='/api/public/preregistration'&&method==='GET')return publicPreregistration(db);
  if(path==='/api/public/service-status'&&method==='GET')return publicService(db);
  if(path==='/api/maps/street-names'&&method==='GET')return jsonResponse(await streetNames(db));
  if(path==='/api/maps/street-edits'&&method==='GET')return jsonResponse(await streetFeatures(db));
  if(path==='/api/public/feedback')return publicFeedbackRoute(db,{method,body,ip:clientIp});
  if(method==='POST'&&['/api/guest/quote','/api/guest/orders'].includes(path)&&!(await serviceStatus(db)).enabled)return pausedResponse();
  if(path.startsWith('/api/guest/'))return guestRoute(db,{path,method,body,origin:url.origin,ip:clientIp,onOfferChange});
  if(path==='/api/auth/register-client' && method==='POST')return registerPrivate(db,body,clientIp,ctx);
  // Webhook da Evolution API (público, autenticado por token secreto da instância)
  if (path === '/api/webhooks/evolution' && method === 'POST') {
    const result = await handleEvolutionWebhook(db, body, url.searchParams.get('token') || '');
    if (!result.ok) return jsonResponse({ error: result.error }, result.status || 400);
    return jsonResponse(result);
  }

  if (path === '/api/auth/setup-initial-admin' && method === 'POST') {
    const existingAdmin = await db
      .prepare("SELECT COUNT(*) as total FROM users WHERE role = 'admin'")
      .first();
    if (existingAdmin && Number(existingAdmin.total) > 0) {
      return jsonResponse({ error: 'O administrador principal já foi configurado.' }, 403);
    }

    const name = String(body.name || 'Proprietário CR Jornada').trim();
    const username = String(body.username || '').trim().toLowerCase();
    const email = String(body.email || '').trim();
    const password = String(body.password || '');

    if (!username || username.length < 3) {
      return jsonResponse({ error: 'Informe um usuário válido (mínimo 3 caracteres).' }, 400);
    }
    const weakPasswords = ['123456', '12345678', 'admin', 'admin123', 'senha', 'password', 'crjornada'];
    if (password.length < 8 || weakPasswords.includes(password.toLowerCase())) {
      return jsonResponse(
        { error: 'Por segurança, a senha administrativa deve ter pelo menos 8 caracteres e não pode ser uma senha padrão insegura.' },
        400
      );
    }

    const salt = generateSalt();
    const hash = await hashPassword(password, salt);
    const res = await db
      .prepare(
        `INSERT INTO users (role, name, username, email, password_hash, password_salt, is_active)
         VALUES ('admin', ?, ?, ?, ?, ?, 1)`
      )
      .bind(name, username, email, hash, salt)
      .run();

    const userId = res.meta.last_row_id;
    const token = generateSessionToken();
    await db
      .prepare(
        `INSERT INTO sessions (token, user_id, role, ip_address, expires_at)
         VALUES (?, ?, 'admin', ?, datetime('now', '+7 days'))`
      )
      .bind(token, userId, clientIp)
      .run();

    await logAudit(db, { id: userId, name, role: 'admin' }, 'SETUP_INITIAL_ADMIN', 'users', userId, { username }, clientIp);

    return jsonResponse({
      ok: true,
      token,
      user: { id: userId, name, username, email, role: 'admin', pharmacy_id: null }
    });
  }

  const portalLogin = path.match(/^\/api\/auth\/login\/(cliente|entregador|admin|empresa)$/);
  const portalRoles = {cliente:'private_client',entregador:'courier',admin:'admin',empresa:'pharmacy'};
  if ((path === '/api/auth/login' || portalLogin) && method === 'POST') {
    let username = String(body.username || '').trim().toLowerCase();
    const password = String(body.password || '');

    if (!username || !password) {
      return jsonResponse({ error: 'Informe o usuário e a senha.' }, 400);
    }

    // Preserve existing staff usernames and email logins; only clients get phone aliases.
    let user = await db.prepare("SELECT * FROM users WHERE lower(username) = ? OR (email IS NOT NULL AND email != '' AND lower(email) = ?)").bind(username, username).first();
    if (/^\+?[\d\s().-]+$/.test(username)) {
      const digits = username.replace(/\D/g, '');
      const phone = digits.length === 10 || digits.length === 11 ? '55'+digits : digits;
      if (/^55\d{10,11}$/.test(phone)) {
        if (!user) {
          const candidate = await db.prepare('SELECT * FROM users WHERE username = ?').bind(phone).first();
          if(candidate && await privateProfile(db,candidate.id))user=candidate;
        }
        if(user && user.username===phone && await privateProfile(db,user.id))username=phone;
      }
    }

    // Proteção contra tentativas excessivas de login (Rate Limit / Lockout)
    const attemptKey = `${username}|${clientIp}`;
    const attemptRow = await db
      .prepare('SELECT * FROM login_attempts WHERE identifier = ?')
      .bind(attemptKey)
      .first();

    if (attemptRow && attemptRow.locked_until) {
      const lockCheck = await db
        .prepare("SELECT 1 as still_locked FROM login_attempts WHERE identifier = ? AND locked_until > datetime('now')")
        .bind(attemptKey)
        .first();
      if (lockCheck) {
        return jsonResponse(
          { error: 'Muitas tentativas inválidas de login. Acesso temporariamente bloqueado por 15 minutos para sua segurança.' },
          429
        );
      }
    }

    let valid = false;
    if (user && user.is_active) {
      valid = await verifyPassword(password, user.password_salt, user.password_hash);
    }

    if (!valid || !user) {
      const currentAttempts = (attemptRow ? Number(attemptRow.attempts) : 0) + 1;
      const shouldLock = currentAttempts >= 5;
      await db
        .prepare(
          `INSERT INTO login_attempts (identifier, ip_address, attempts, locked_until, last_attempt_at)
           VALUES (?, ?, ?, CASE WHEN ? THEN datetime('now', '+15 minutes') ELSE NULL END, datetime('now'))
           ON CONFLICT(identifier) DO UPDATE SET
             attempts = excluded.attempts,
             locked_until = excluded.locked_until,
             last_attempt_at = datetime('now')`
        )
        .bind(attemptKey, clientIp, currentAttempts, shouldLock ? 1 : 0)
        .run();

      await logAudit(db, null, 'LOGIN_FAILED', 'auth', username, { attempts: currentAttempts }, clientIp);
      return jsonResponse({ error: 'Usuário ou senha inválidos.' }, 401);
    }

    if(user.role==='pharmacy' && !user.pharmacy_id){if(await isCourier(db,user.id))user.role='courier';else if(await privateProfile(db,user.id))user.role='private_client';}
    // Validate the portal after credentials and effective role, before issuing any session.
    if (portalLogin && user.role !== portalRoles[portalLogin[1]]) {
      await logAudit(db, user, 'LOGIN_PORTAL_DENIED', 'auth', user.id, {portal:portalLogin[1]}, clientIp);
      return jsonResponse({error:'Usuário ou senha inválidos para esta área.'},403);
    }
    // Se usuário for de farmácia, verifica se a farmácia está ativa
    let pharmacy = null;
    if (user.role === 'pharmacy') {
      pharmacy = await db
        .prepare('SELECT * FROM pharmacies WHERE id = ?')
        .bind(user.pharmacy_id)
        .first();
      if (!pharmacy || !pharmacy.is_active) {
        return jsonResponse({ error: 'Esta farmácia está desativada no momento. Contate o administrador.' }, 403);
      }
    }

    // Limpa tentativas após sucesso
    await db.prepare('DELETE FROM login_attempts WHERE identifier = ?').bind(attemptKey).run();

    const token = generateSessionToken();
    await db
      .prepare(
        `INSERT INTO sessions (token, user_id, role, pharmacy_id, ip_address, user_agent, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, datetime('now', '+7 days'))`
      )
      .bind(
        token,
        user.id,
        user.role,
        user.pharmacy_id || null,
        clientIp,
        request.headers.get('User-Agent') || ''
      )
      .run();

    await db
      .prepare("UPDATE users SET last_login_at = datetime('now') WHERE id = ?")
      .bind(user.id)
      .run();

    await logAudit(db, user, 'LOGIN_SUCCESS', 'auth', user.id, { role: user.role }, clientIp);

    let permissions = {};
    try {
      permissions = JSON.parse(user.permissions_json || '{}');
    } catch {
      permissions = {};
    }

    return jsonResponse(
      {
        ok: true,
        token,
        user: {
          id: user.id,
          name: user.name,
          username: user.username,
          email: user.email,
          role: user.role,
          pharmacy_id: user.pharmacy_id,
          permissions,
          pharmacy,
          ...(user.role==='private_client'?{shopping_navigation:await shoppingAvailability(db,user.id).catch(()=>null)}:{})
        }
      },
      200,
      {
        'Set-Cookie': `crj_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800`
      }
    );
  }

  // ===========================================================================
  // MIDDLEWARE DE AUTENTICAÇÃO PARA DEMAIS ROTAS /api/*
  // ===========================================================================
  const currentUser = await authenticateRequest(db, request);
  if (!currentUser) {
    return jsonResponse({ error: 'Sessão expirada ou não autenticada. Faça login novamente.' }, 401);
  }

  if(path==='/api/courier/live-ticket'&&method==='POST'){
    if(currentUser.role!=='courier')return jsonResponse({error:'Acesso negado.'},403);
    const stub=liveStub(env);
    return stub?stub.fetch('https://events.internal/ticket',{method:'POST'}):jsonResponse({error:'Indisponível'},503);
  }
  if(path==='/api/admin/operations'&&method==='GET'){
    if(currentUser.role!=='admin')return jsonResponse({error:'Acesso negado.'},403);
    return jsonResponse(await operations(env));
  }
  if(path==='/api/private/preregistration')return preregistrationRoute(db,method,currentUser);
  if(path==='/api/admin/customer-welcome')return welcomeAdmin(db,method,body,currentUser);
  if(path==='/api/admin/delivery-service')return serviceControl(db,method,body,currentUser);
  if(method==='POST'&&['/api/private/quote','/api/private/orders','/api/private/shopping/quote','/api/private/shopping/orders','/api/deliveries'].includes(path)&&!(await serviceStatus(db)).enabled)return pausedResponse();
  const courierPhoto=path.match(/^\/api\/admin\/couriers\/(\d+)\/photo$/);if(courierPhoto){if(currentUser.role!=='admin')return jsonResponse({error:'Acesso negado.'},403);return profilePhotoRoute(db,Number(courierPhoto[1]),method,body);}
  if(path==='/api/admin/storefront-accesses'){if(currentUser.role!=='admin')return jsonResponse({error:'Acesso negado.'},403);if(method!=='GET')return jsonResponse({error:'Método inválido.'},405);return accessReport(db,url.searchParams);}
  if(path==='/api/admin/learned-addresses'){
    if(currentUser.role!=='admin')return jsonResponse({error:'Acesso negado.'},403);
    if(method==='GET')return jsonResponse(await adminObservations(db));
    if(method==='PUT'){if(!await reviewObservation(db,body))return jsonResponse({error:'Revisão inválida.'},400);await logAudit(db,currentUser,'MAP_ADDRESS_REVIEW','map_address_observations',body.id,{state:body.state},clientIp);return jsonResponse({ok:true});}
    return jsonResponse({error:'Método inválido.'},405);
  }
  if(path==='/api/admin/map-street-names'){
    if(currentUser.role!=='admin')return jsonResponse({error:'Acesso negado.'},403);
    if(method==='GET')return jsonResponse(await streetNames(db));
    if(method==='POST'||method==='PUT'){
      const result=body.reset===true?await resetStreetName(db,body):await saveStreetName(db,body);
      if(result.error)return jsonResponse({error:result.error},result.status);
      await logAudit(db,currentUser,body.reset===true?'MAP_STREET_NAME_RESET':'MAP_STREET_NAME_UPDATE','map_street_names',result.source_id,{name:body.name||'',scope:result.scope},clientIp);
      return jsonResponse({ok:true,source_id:result.source_id});
    }
    return jsonResponse({error:'Método inválido.'},405);
  }
  if(path==='/api/admin/map-streets'||/^\/api\/admin\/map-streets\/\d+$/.test(path)){
    if(currentUser.role!=='admin')return jsonResponse({error:'Acesso negado.'},403);
    if(path==='/api/admin/map-streets'&&method==='GET')return jsonResponse(await streetFeatures(db));
    const id=Number(path.split('/').pop());
    if((path==='/api/admin/map-streets'&&method==='POST')||(Number.isSafeInteger(id)&&id>0&&['PUT','DELETE'].includes(method))){
      const result=await mutateStreet(db,method,id,body);
      if(result.error)return jsonResponse({error:result.error},result.status);
      await logAudit(db,currentUser,'MAP_STREET_'+method,'map_street_edits',result.id,{name:body.name||''},clientIp);
      return jsonResponse({ok:true,id:result.id},result.status);
    }
    return jsonResponse({error:'Método inválido.'},405);
  }
  if(path==='/api/courier/events'&&method==='GET'){if(currentUser.role!=='courier')return jsonResponse({error:'Acesso negado.'},403);return waitForOfferChange(env,url.searchParams.get('cursor'));}
  if (path === '/api/auth/logout' && method === 'POST') {
    await db.prepare('DELETE FROM sessions WHERE token = ?').bind(currentUser.token).run();
    await logAudit(db, currentUser, 'LOGOUT', 'auth', currentUser.id, {}, clientIp);
    return jsonResponse(
      { ok: true },
      200,
      { 'Set-Cookie': 'crj_session=; Path=/; HttpOnly; Max-Age=0' }
    );
  }

  if (path === '/api/auth/me' && method === 'GET') {
    const portal=url.searchParams.get('portal');
    if(portal && (!Object.hasOwn(portalRoles,portal)||currentUser.role!==portalRoles[portal]))return jsonResponse({error:'Acesso negado para esta área.'},403);
    const shopping_navigation=currentUser.role==='private_client'?await shoppingAvailability(db,currentUser.id).catch(()=>null):undefined;
    return jsonResponse({ user: {...currentUser,...(currentUser.role==='private_client'?{shopping_navigation}:{})} });
  }

  if(/^\/api\/(?:admin|private)\/shopping(?:\/|$)/.test(path))return shoppingRoute(db,{path,method,body,user:currentUser,origin:url.origin,onOfferChange,privateRoute});
  if(/^\/api\/admin\/feedback(?:\/|$)/.test(path))return adminFeedbackRoute(db,{path,method,body,user:currentUser,params:url.searchParams});
  if(/^\/api\/(?:admin\/courier-wallet|courier\/wallet)(?:\/|$)/.test(path)){
    try{return await courierWalletRoute(db,{path,method,body,user:currentUser,env})}catch(e){return jsonResponse({error:'Não foi possível concluir a operação financeira. Confira a configuração e tente novamente.'},409)}
  }
  const managedCharge=path.match(/^\/api\/courier\/deliveries\/(\d+)\/payment$/);
  if(managedCharge&&['GET','POST'].includes(method)){try{return await courierChargeRoute(db,{id:Number(managedCharge[1]),user:currentUser,method,body,env})}catch(e){return jsonResponse({error:'Não foi possível processar a cobrança.'},409)}}
  if(/^\/api\/(?:admin|private)\/wallet(?:\/|$)/.test(path)){
    try{return await walletRoute(db,{path,method,body,user:currentUser,env,origin:url.origin})}catch(e){if(e.message==='Valor inválido.')return jsonResponse({error:e.message},400);console.error('wallet route failure');return jsonResponse({error:'Não foi possível concluir a operação da carteira.'},503)}
  }
  if(path.startsWith('/api/private/') || path.startsWith('/api/admin/private/')){
    try{return await privateRoute(db,{path,method,body,user:currentUser,origin:url.origin,onOfferChange})}catch(e){if(String(e.message).includes('WALLET_INSUFFICIENT'))return jsonResponse({error:'Saldo insuficiente ou carteira desativada. Recarregue ou escolha outra forma de pagamento.'},409);throw e}
  }
  if(currentUser.role==='private_client' && !['/api/push/config','/api/push/subscribe','/api/push/unsubscribe','/api/push/test'].includes(path))return jsonResponse({error:'Acesso negado.'},403);
  if(path.startsWith('/api/courier/') || path.startsWith('/api/admin/couriers')) {
    const response=await courierRoute(db,{path,method,body,user:currentUser,origin:url.origin,live:url.searchParams.get('live')==='1',params:url.searchParams});
    if(response.ok&&((method==='POST'&&/^\/api\/courier\/deliveries\/\d+\/(counter|accept|decline|abandon|arrival)$/.test(path))||(method==='PATCH'&&/^\/api\/courier\/deliveries\/\d+\/status$/.test(path))))await onOfferChange();
    return response;
  }
  if(currentUser.role==='courier' && !['/api/push/config','/api/push/subscribe','/api/push/unsubscribe','/api/push/test'].includes(path)) return jsonResponse({error:'Acesso negado.'},403);

  // ===========================================================================
  // 2. DASHBOARD ADMINISTRATIVO COMPLETO (Seção 2 - Todos os 17 indicadores reais)
  // ===========================================================================
  if (path === '/api/admin/dashboard' && method === 'GET') {
    if (currentUser.role !== 'admin') {
      return jsonResponse({ error: 'Acesso restrito ao painel administrativo.' }, 403);
    }

    const nowParts = getBahiaDateTimeParts(new Date());
    const today = nowParts.isoDate;
    const monthPrefix = today.slice(0, 7);

    // Contadores de entregas
    const countsRow = await db
      .prepare(
        `SELECT
           SUM(CASE WHEN substr(created_at, 1, 10) = ? THEN 1 ELSE 0 END) as entregas_hoje,
           SUM(CASE WHEN status = 'AGUARDANDO_ATENDIMENTO' THEN 1 ELSE 0 END) as entregas_pendentes,
           SUM(CASE WHEN status = 'ENTREGA_ACEITA' THEN 1 ELSE 0 END) as entregas_aceitas,
           SUM(CASE WHEN status IN ('PEDIDO_COLETADO', 'SAIU_PARA_ENTREGA') THEN 1 ELSE 0 END) as entregas_em_andamento,
           SUM(CASE WHEN status = 'ENTREGUE' THEN 1 ELSE 0 END) as entregas_concluidas,
           SUM(CASE WHEN status = 'CANCELADA' THEN 1 ELSE 0 END) as entregas_canceladas,
           COALESCE(SUM(CASE WHEN status = 'ENTREGUE' AND substr(created_at, 1, 10) = ? THEN final_delivery_fee ELSE 0 END), 0) as receita_entregas_hoje,
           COALESCE(SUM(CASE WHEN status = 'ENTREGUE' THEN billed_distance_km ELSE 0 END), 0) as km_cobrado_total
         FROM deliveries`
      )
      .bind(today, today)
      .first();

    const activePharmaciesRow = await db
      .prepare('SELECT COUNT(*) as total FROM pharmacies WHERE is_active = 1')
      .first();

    // Resumo financeiro do mês atual
    const monthRange = resolvePeriodRange('mes');
    const monthSummary = await buildFinancialAndProfitabilitySummary(db, {
      startDate: monthRange.startDate,
      endDate: monthRange.endDate
    });

    // Receitas manuais recebidas/faturadas hoje
    const revTodayRow = await db
      .prepare(
        `SELECT COALESCE(SUM(billed_amount), 0) as billed_today
         FROM financial_revenues
         WHERE competence_date = ? AND status != 'CANCELADO' AND delivery_id IS NULL`
      )
      .bind(today)
      .first();

    const faturamentoDiario = roundCurrency(
      (Number(countsRow?.receita_entregas_hoje) || 0) + (Number(revTodayRow?.billed_today) || 0)
    );

    // Quilometragem total do hodômetro registrada + km cobrado
    const odoTotalRow = await db
      .prepare('SELECT COALESCE(SUM(distance_km), 0) as total_odo_km FROM odometer_logs')
      .first();
    const totalOdoKm = Number(odoTotalRow?.total_odo_km) || 0;
    const totalBilledKm = Number(countsRow?.km_cobrado_total) || 0;
    const displayKmPercorrida = totalOdoKm > 0 ? totalOdoKm : totalBilledKm;

    // Alertas de manutenção e contratos
    const moto = await db.prepare('SELECT * FROM motorcycle_config WHERE id = 1').first();
    const maintenanceStatus = calculateMaintenanceStatus(moto);

    const recentDeliveriesRes = await db
      .prepare(
        `SELECT d.*, p.trade_name as pharmacy_name, p.phone as pharmacy_phone
         FROM deliveries d
         JOIN pharmacies p ON p.id = d.pharmacy_id
         ORDER BY
           CASE WHEN d.status = 'AGUARDANDO_ATENDIMENTO' THEN 0 ELSE 1 END ASC,
           d.created_at DESC
         LIMIT 15`
      )
      .all();

    const overdueClosingsRes = await db
      .prepare(
        `SELECT fc.*, p.trade_name as pharmacy_name
         FROM financial_closings fc
         JOIN pharmacies p ON p.id = fc.pharmacy_id
         WHERE fc.status != 'PAGO' AND fc.due_date < ?
         ORDER BY fc.due_date ASC`
      )
      .bind(today)
      .all();

    return jsonResponse({
      indicators: {
        entregas_hoje: Number(countsRow?.entregas_hoje) || 0,
        entregas_pendentes: Number(countsRow?.entregas_pendentes) || 0,
        entregas_aceitas: Number(countsRow?.entregas_aceitas) || 0,
        entregas_em_andamento: Number(countsRow?.entregas_em_andamento) || 0,
        entregas_concluidas: Number(countsRow?.entregas_concluidas) || 0,
        entregas_canceladas: Number(countsRow?.entregas_canceladas) || 0,
        farmacias_ativas: Number(activePharmaciesRow?.total) || 0,
        faturamento_diario: faturamentoDiario,
        faturamento_mensal: monthSummary.financial_totals.billed_amount,
        valores_a_receber: monthSummary.financial_totals.pending_amount,
        valores_recebidos: monthSummary.financial_totals.received_amount,
        despesas_operacionais:
          monthSummary.financial_totals.real_expenses > 0
            ? monthSummary.financial_totals.real_expenses
            : monthSummary.financial_totals.estimated_operational_costs,
        despesas_reais_mes: monthSummary.financial_totals.real_expenses,
        custos_operacionais_estimados_mes: monthSummary.financial_totals.estimated_operational_costs,
        lucro_liquido_estimado: monthSummary.financial_totals.estimated_operational_profit,
        resultado_financeiro_efetivo: monthSummary.financial_totals.effective_financial_result,
        margem_de_lucro: monthSummary.financial_totals.profit_margin_pct,
        quilometragem_percorrida: Number(displayKmPercorrida.toFixed(2)),
        quilometragem_cobrada: Number(totalBilledKm.toFixed(2)),
        quilometragem_real_hodometro: Number(totalOdoKm.toFixed(2)),
        custo_medio_por_entrega: monthSummary.financial_totals.avg_cost_per_delivery,
        receita_media_por_entrega: monthSummary.financial_totals.avg_revenue_per_delivery
      },
      maintenance_status: maintenanceStatus,
      recent_deliveries: recentDeliveriesRes.results || [],
      overdue_closings: overdueClosingsRes.results || [],
      pharmacy_profitability: monthSummary.pharmacy_profitability
    });
  }

  // ===========================================================================
  // 3. CADASTRO E GERENCIAMENTO DE FARMÁCIAS E USUÁRIOS (Seção 3 & 4)
  // ===========================================================================
  if (path === '/api/pharmacies' && method === 'GET') {
    if (currentUser.role === 'pharmacy') {
      // Isolamento estrito: farmácia vê exclusivamente seus próprios dados
      const ownPharm = await db
        .prepare('SELECT * FROM pharmacies WHERE id = ?')
        .bind(currentUser.pharmacy_id)
        .first();
      return jsonResponse({ pharmacies: ownPharm ? [ownPharm] : [] });
    }

    const rows = await db
      .prepare(
        `SELECT p.*,
           (SELECT COUNT(*) FROM deliveries d WHERE d.pharmacy_id = p.id AND d.status = 'ENTREGUE') as completed_deliveries_count,
           (SELECT COUNT(*) FROM deliveries d WHERE d.pharmacy_id = p.id AND d.status = 'AGUARDANDO_ATENDIMENTO') as pending_deliveries_count,
           (SELECT COUNT(*) FROM users u WHERE u.pharmacy_id = p.id) as users_count
         FROM pharmacies p
         ORDER BY p.trade_name ASC`
      )
      .all();

    const establishments=rows.results||[];
    for(const p of establishments)if(p.document==='CRJ_INTERNAL_PRIVATE' && await isInternalGroup(db,p.id))p.internal_private_group=true;
    return jsonResponse({ pharmacies: establishments });
  }

  const pharmDetailMatch = path.match(/^\/api\/pharmacies\/(\d+)$/);
  if (pharmDetailMatch && method === 'GET') {
    const pharmId = Number(pharmDetailMatch[1]);
    if (currentUser.role === 'pharmacy' && Number(currentUser.pharmacy_id) !== pharmId) {
      return jsonResponse({ error: 'Acesso negado: você só pode acessar os dados da sua própria farmácia.' }, 403);
    }

    const pharmacy = await db.prepare('SELECT * FROM pharmacies WHERE id = ?').bind(pharmId).first();
    if (!pharmacy) return jsonResponse({ error: 'Farmácia não encontrada.' }, 404);

    const usersRes = await db
      .prepare(
        'SELECT id, role, pharmacy_id, name, username, email, permissions_json, is_active, last_login_at, created_at FROM users WHERE pharmacy_id = ? ORDER BY name ASC'
      )
      .bind(pharmId)
      .all();

    const deliveriesRes = await db
      .prepare('SELECT * FROM deliveries WHERE pharmacy_id = ? ORDER BY created_at DESC LIMIT 50')
      .bind(pharmId)
      .all();

    const paymentsRes = await db
      .prepare(
        `SELECT cp.*, fc.closing_code, fc.period_start, fc.period_end
         FROM closing_payments cp
         JOIN financial_closings fc ON fc.id = cp.closing_id
         WHERE cp.pharmacy_id = ?
         ORDER BY cp.payment_date DESC`
      )
      .bind(pharmId)
      .all();

    const contractHistoryRes = await db
      .prepare('SELECT * FROM contract_history WHERE pharmacy_id = ? ORDER BY created_at DESC')
      .bind(pharmId)
      .all();

    return jsonResponse({
      pharmacy,
      users: usersRes.results || [],
      deliveries: deliveriesRes.results || [],
      payments: paymentsRes.results || [],
      contract_history: contractHistoryRes.results || []
    });
  }

  if (path === '/api/pharmacies' && method === 'POST') {
    if (currentUser.role !== 'admin') {
      return jsonResponse({ error: 'Somente o administrador pode cadastrar farmácias.' }, 403);
    }

    const tradeName = String(body.trade_name || '').trim();
    if (!tradeName) {
      return jsonResponse({ error: 'O nome comercial da farmácia é obrigatório.' }, 400);
    }

    const billingMode = ['MONTHLY', 'FIXED_PER_DELIVERY', 'PER_KM'].includes(body.billing_mode)
      ? body.billing_mode
      : 'PER_KM';

    const monthlyFee = roundCurrency(parseBrNumber(body.monthly_fee, false));
    const fixedDeliveryFee = roundCurrency(parseBrNumber(body.fixed_delivery_fee, false));
    const kmRate = roundCurrency(parseBrNumber(body.km_rate ?? 3.0, false));
    const minDeliveryFee = roundCurrency(parseBrNumber(body.min_delivery_fee, false));
    const additionalFee = roundCurrency(parseBrNumber(body.additional_fee, false));
    const roundTrip = body.round_trip ? 1 : 0;
    const dueDay = Math.min(31, Math.max(1, parseInt(body.due_day, 10) || 10));
    const lat = parseBrNumber(body.latitude, true) ?? -17.1653;
    const lng = parseBrNumber(body.longitude, true) ?? -40.3306;

    const nowParts = getBahiaDateTimeParts();
    const contractStartDate = body.contract_start_date || nowParts.isoDate;
    const billingCycle = body.billing_cycle || 'MENSAL';
    const paymentMethod = body.payment_method || 'PIX';
    const contractNotes = String(body.contract_notes || '').trim();
    const contractStatus = body.contract_status || 'ATIVO';

    const insertRes = await db
      .prepare(
        `INSERT INTO pharmacies (
          trade_name, legal_name, document, logo_url, phone, whatsapp,
          street, address_number, neighborhood, complement, reference_point,
          city, state, postal_code, latitude, longitude, is_active,
          billing_mode, monthly_fee, fixed_delivery_fee, km_rate, min_delivery_fee, additional_fee, round_trip,
          contract_start_date, due_day, billing_cycle, payment_method, contract_notes, contract_status,
          cost_allocation_mode, direct_allocated_cost
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        tradeName,
        String(body.legal_name || '').trim(),
        String(body.document || '').trim(),
        String(body.logo_url || '').trim(),
        String(body.phone || '').trim(),
        String(body.whatsapp || body.phone || '').trim(),
        String(body.street || '').trim(),
        String(body.address_number || '').trim(),
        String(body.neighborhood || '').trim(),
        String(body.complement || '').trim(),
        String(body.reference_point || '').trim(),
        String(body.city || 'Itanhém').trim(),
        String(body.state || 'BA').trim(),
        String(body.postal_code || '45970-000').trim(),
        lat,
        lng,
        body.is_active === false || body.is_active === 0 ? 0 : 1,
        billingMode,
        monthlyFee,
        fixedDeliveryFee,
        kmRate,
        minDeliveryFee,
        additionalFee,
        roundTrip,
        contractStartDate,
        dueDay,
        billingCycle,
        paymentMethod,
        contractNotes,
        contractStatus,
        body.cost_allocation_mode || 'PROPORCIONAL_KM_COBRADO',
        roundCurrency(parseBrNumber(body.direct_allocated_cost, false))
      )
      .run();

    const pharmacyId = insertRes.meta.last_row_id;

    // Cria contrato inicial e histórico de tarifas
    await db
      .prepare(
        `INSERT INTO contracts (
          pharmacy_id, billing_mode, monthly_fee, fixed_delivery_fee, km_rate,
          min_delivery_fee, additional_fee, round_trip, start_date, due_day,
          billing_cycle, payment_method, notes, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        pharmacyId,
        billingMode,
        monthlyFee,
        fixedDeliveryFee,
        kmRate,
        minDeliveryFee,
        additionalFee,
        roundTrip,
        contractStartDate,
        dueDay,
        billingCycle,
        paymentMethod,
        contractNotes,
        contractStatus
      )
      .run();

    await db
      .prepare(
        `INSERT INTO tariffs_history (
          pharmacy_id, billing_mode, monthly_fee, fixed_delivery_fee, km_rate,
          min_delivery_fee, additional_fee, round_trip, changed_by_user_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        pharmacyId,
        billingMode,
        monthlyFee,
        fixedDeliveryFee,
        kmRate,
        minDeliveryFee,
        additionalFee,
        roundTrip,
        currentUser.id
      )
      .run();

    await db
      .prepare(
        `INSERT INTO contract_history (pharmacy_id, changed_by_user_id, changed_by_name, previous_data_json, new_data_json, change_summary)
         VALUES (?, ?, ?, '{}', ?, 'Cadastro inicial do contrato e tarifas da farmácia')`
      )
      .bind(
        pharmacyId,
        currentUser.id,
        currentUser.name,
        JSON.stringify({ billingMode, monthlyFee, fixedDeliveryFee, kmRate, minDeliveryFee, additionalFee, roundTrip })
      )
      .run();

    // Se enviou usuário inicial no cadastro da farmácia, cria o usuário
    let createdUser = null;
    if (body.initial_username && body.initial_password) {
      const uName = String(body.initial_user_name || `Atendente - ${tradeName}`).trim();
      const uLogin = String(body.initial_username).trim().toLowerCase();
      const existingU = await db.prepare('SELECT id FROM users WHERE lower(username) = ?').bind(uLogin).first();
      if (!existingU) {
        const salt = generateSalt();
        const hash = await hashPassword(String(body.initial_password), salt);
        const uRes = await db
          .prepare(
            `INSERT INTO users (role, pharmacy_id, name, username, email, password_hash, password_salt, is_active)
             VALUES ('pharmacy', ?, ?, ?, ?, ?, ?, 1)`
          )
          .bind(pharmacyId, uName, uLogin, String(body.initial_email || ''), hash, salt)
          .run();
        createdUser = { id: uRes.meta.last_row_id, name: uName, username: uLogin };
      }
    }

    const createdPharmacy = await db.prepare('SELECT * FROM pharmacies WHERE id = ?').bind(pharmacyId).first();
    await logAudit(db, currentUser, 'CREATE_PHARMACY', 'pharmacies', pharmacyId, { tradeName, billingMode }, clientIp);

    return jsonResponse({ ok: true, pharmacy: createdPharmacy, initial_user: createdUser }, 201);
  }

  if (pharmDetailMatch && method === 'PUT') {
    if (currentUser.role !== 'admin') {
      return jsonResponse({ error: 'Somente o administrador pode editar farmácias e tarifas.' }, 403);
    }
    const pharmId = Number(pharmDetailMatch[1]);
    const existing = await db.prepare('SELECT * FROM pharmacies WHERE id = ?').bind(pharmId).first();
    if (!existing) return jsonResponse({ error: 'Farmácia não encontrada.' }, 404);

    if(await isInternalGroup(db,pharmId))return jsonResponse({error:'Configure os clientes particulares na aba Clientes.'},403);
    const tradeName = String(body.trade_name ?? existing.trade_name).trim();
    if (!tradeName) return jsonResponse({ error: 'Nome comercial não pode ficar vazio.' }, 400);

    const billingMode = ['MONTHLY', 'FIXED_PER_DELIVERY', 'PER_KM'].includes(body.billing_mode)
      ? body.billing_mode
      : existing.billing_mode;

    const monthlyFee =
      body.monthly_fee !== undefined
        ? roundCurrency(parseBrNumber(body.monthly_fee, false))
        : existing.monthly_fee;
    const fixedDeliveryFee =
      body.fixed_delivery_fee !== undefined
        ? roundCurrency(parseBrNumber(body.fixed_delivery_fee, false))
        : existing.fixed_delivery_fee;
    const kmRate =
      body.km_rate !== undefined
        ? roundCurrency(parseBrNumber(body.km_rate, false))
        : existing.km_rate;
    const minDeliveryFee =
      body.min_delivery_fee !== undefined
        ? roundCurrency(parseBrNumber(body.min_delivery_fee, false))
        : existing.min_delivery_fee;
    const additionalFee =
      body.additional_fee !== undefined
        ? roundCurrency(parseBrNumber(body.additional_fee, false))
        : existing.additional_fee;
    const roundTrip =
      body.round_trip !== undefined ? (body.round_trip ? 1 : 0) : existing.round_trip;

    const dueDay =
      body.due_day !== undefined
        ? Math.min(31, Math.max(1, parseInt(body.due_day, 10) || 10))
        : existing.due_day;

    const lat = body.latitude !== undefined ? (parseBrNumber(body.latitude, true) ?? existing.latitude) : existing.latitude;
    const lng = body.longitude !== undefined ? (parseBrNumber(body.longitude, true) ?? existing.longitude) : existing.longitude;
    const isActive = body.is_active !== undefined ? (body.is_active ? 1 : 0) : existing.is_active;

    await db
      .prepare(
        `UPDATE pharmacies SET
          trade_name = ?, legal_name = ?, document = ?, logo_url = ?, phone = ?, whatsapp = ?,
          street = ?, address_number = ?, neighborhood = ?, complement = ?, reference_point = ?,
          city = ?, state = ?, postal_code = ?, latitude = ?, longitude = ?, is_active = ?,
          billing_mode = ?, monthly_fee = ?, fixed_delivery_fee = ?, km_rate = ?,
          min_delivery_fee = ?, additional_fee = ?, round_trip = ?,
          contract_start_date = ?, due_day = ?, billing_cycle = ?, payment_method = ?,
          contract_notes = ?, contract_status = ?, cost_allocation_mode = ?, direct_allocated_cost = ?,
          updated_at = datetime('now')
         WHERE id = ?`
      )
      .bind(
        tradeName,
        String(body.legal_name ?? existing.legal_name).trim(),
        String(body.document ?? existing.document).trim(),
        String(body.logo_url ?? existing.logo_url).trim(),
        String(body.phone ?? existing.phone).trim(),
        String(body.whatsapp ?? existing.whatsapp).trim(),
        String(body.street ?? existing.street).trim(),
        String(body.address_number ?? existing.address_number).trim(),
        String(body.neighborhood ?? existing.neighborhood).trim(),
        String(body.complement ?? existing.complement).trim(),
        String(body.reference_point ?? existing.reference_point).trim(),
        String(body.city ?? existing.city).trim(),
        String(body.state ?? existing.state).trim(),
        String(body.postal_code ?? existing.postal_code).trim(),
        lat,
        lng,
        isActive,
        billingMode,
        monthlyFee,
        fixedDeliveryFee,
        kmRate,
        minDeliveryFee,
        additionalFee,
        roundTrip,
        String(body.contract_start_date ?? existing.contract_start_date),
        dueDay,
        String(body.billing_cycle ?? existing.billing_cycle),
        String(body.payment_method ?? existing.payment_method),
        String(body.contract_notes ?? existing.contract_notes),
        String(body.contract_status ?? existing.contract_status),
        String(body.cost_allocation_mode ?? existing.cost_allocation_mode),
        body.direct_allocated_cost !== undefined
          ? roundCurrency(parseBrNumber(body.direct_allocated_cost, false))
          : existing.direct_allocated_cost,
        pharmId
      )
      .run();

    // Verifica se houve alteração de tarifa ou modalidade contratual -> registra no histórico sem alterar entregas passadas!
    const tariffChanged =
      existing.billing_mode !== billingMode ||
      Number(existing.monthly_fee) !== monthlyFee ||
      Number(existing.fixed_delivery_fee) !== fixedDeliveryFee ||
      Number(existing.km_rate) !== kmRate ||
      Number(existing.min_delivery_fee) !== minDeliveryFee ||
      Number(existing.additional_fee) !== additionalFee ||
      Number(existing.round_trip) !== roundTrip;

    if (tariffChanged) {
      await db
        .prepare(
          `INSERT INTO tariffs_history (
            pharmacy_id, billing_mode, monthly_fee, fixed_delivery_fee, km_rate,
            min_delivery_fee, additional_fee, round_trip, changed_by_user_id
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          pharmId,
          billingMode,
          monthlyFee,
          fixedDeliveryFee,
          kmRate,
          minDeliveryFee,
          additionalFee,
          roundTrip,
          currentUser.id
        )
        .run();

      await db
        .prepare(
          `INSERT INTO contract_history (pharmacy_id, changed_by_user_id, changed_by_name, previous_data_json, new_data_json, change_summary)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .bind(
          pharmId,
          currentUser.id,
          currentUser.name,
          JSON.stringify({
            billing_mode: existing.billing_mode,
            monthly_fee: existing.monthly_fee,
            fixed_delivery_fee: existing.fixed_delivery_fee,
            km_rate: existing.km_rate,
            min_delivery_fee: existing.min_delivery_fee,
            additional_fee: existing.additional_fee,
            round_trip: existing.round_trip
          }),
          JSON.stringify({
            billing_mode: billingMode,
            monthly_fee: monthlyFee,
            fixed_delivery_fee: fixedDeliveryFee,
            km_rate: kmRate,
            min_delivery_fee: minDeliveryFee,
            additional_fee: additionalFee,
            round_trip: roundTrip
          }),
          body.change_summary || 'Atualização de modalidade/tarifas (aplicável apenas a solicitações futuras)'
        )
        .run();

      await logFinancialAudit(
        db,
        currentUser,
        'UPDATE_PHARMACY_TARIFFS',
        'pharmacies',
        pharmId,
        existing,
        { billingMode, monthlyFee, fixedDeliveryFee, kmRate, minDeliveryFee, additionalFee, roundTrip }
      );
    }

    const updated = await db.prepare('SELECT * FROM pharmacies WHERE id = ?').bind(pharmId).first();
    return jsonResponse({ ok: true, pharmacy: updated });
  }

  // Gerenciamento de múltiplos usuários por farmácia
  const pharmUsersMatch = path.match(/^\/api\/pharmacies\/(\d+)\/users$/);
  if (pharmUsersMatch && method === 'GET') {
    if (currentUser.role !== 'admin') {
      return jsonResponse({ error: 'Apenas o administrador pode gerenciar usuários.' }, 403);
    }
    const pharmId = Number(pharmUsersMatch[1]);
    const rows = await db
      .prepare(
        'SELECT id, role, pharmacy_id, name, username, email, permissions_json, is_active, last_login_at, created_at FROM users WHERE pharmacy_id = ? ORDER BY name ASC'
      )
      .bind(pharmId)
      .all();
    return jsonResponse({ users: rows.results || [] });
  }

  if (pharmUsersMatch && method === 'POST') {
    if (currentUser.role !== 'admin') {
      return jsonResponse({ error: 'Apenas o administrador pode criar usuários.' }, 403);
    }
    const pharmId = Number(pharmUsersMatch[1]);
    if(await isInternalGroup(db,pharmId))return jsonResponse({error:'Grupo interno. Use a aba Clientes.'},403);
    const name = String(body.name || '').trim();
    const username = String(body.username || '').trim().toLowerCase();
    const email = String(body.email || '').trim();
    const password = String(body.password || '');

    if (!name || !username || password.length < 6) {
      return jsonResponse({ error: 'Informe nome, login e uma senha com pelo menos 6 caracteres.' }, 400);
    }

    const exists = await db.prepare('SELECT id FROM users WHERE lower(username) = ?').bind(username).first();
    if (exists) {
      return jsonResponse({ error: 'Já existe um usuário cadastrado com este nome de login.' }, 409);
    }

    const permissions = body.permissions || {
      can_request_delivery: true,
      can_cancel_pending: true,
      can_edit_pending: true,
      can_view_history: true,
      can_view_financial: true
    };

    const salt = generateSalt();
    const hash = await hashPassword(password, salt);

    const res = await db
      .prepare(
        `INSERT INTO users (role, pharmacy_id, name, username, email, password_hash, password_salt, permissions_json, is_active)
         VALUES ('pharmacy', ?, ?, ?, ?, ?, ?, ?, 1)`
      )
      .bind(pharmId, name, username, email, hash, salt, JSON.stringify(permissions))
      .run();

    await logAudit(db, currentUser, 'CREATE_PHARMACY_USER', 'users', res.meta.last_row_id, { pharmId, username }, clientIp);

    return jsonResponse(
      {
        ok: true,
        user: {
          id: res.meta.last_row_id,
          role: 'pharmacy',
          pharmacy_id: pharmId,
          name,
          username,
          email,
          permissions,
          is_active: 1
        }
      },
      201
    );
  }

  const userEditMatch = path.match(/^\/api\/users\/(\d+)$/);
  if (userEditMatch && method === 'PUT') {
    if (currentUser.role !== 'admin') {
      return jsonResponse({ error: 'Apenas o administrador pode editar usuários ou redefinir senhas.' }, 403);
    }
    const targetUserId = Number(userEditMatch[1]);
    const existing = await db.prepare('SELECT * FROM users WHERE id = ?').bind(targetUserId).first();
    if (!existing) return jsonResponse({ error: 'Usuário não encontrado.' }, 404);

    const name = String(body.name ?? existing.name).trim();
    const username = String(body.username ?? existing.username).trim().toLowerCase();
    const email = String(body.email ?? existing.email).trim();
    const isActive = body.is_active !== undefined ? (body.is_active ? 1 : 0) : existing.is_active;
    const permissionsJson = body.permissions
      ? JSON.stringify(body.permissions)
      : existing.permissions_json;

    let hash = existing.password_hash;
    let salt = existing.password_salt;
    if (body.password && String(body.password).trim().length > 0) {
      if (String(body.password).length < 6) {
        return jsonResponse({ error: 'A nova senha deve ter no mínimo 6 caracteres.' }, 400);
      }
      salt = generateSalt();
      hash = await hashPassword(String(body.password), salt);
    }

    await db
      .prepare(
        `UPDATE users SET name = ?, username = ?, email = ?, password_hash = ?, password_salt = ?,
         permissions_json = ?, is_active = ?, updated_at = datetime('now')
         WHERE id = ?`
      )
      .bind(name, username, email, hash, salt, permissionsJson, isActive, targetUserId)
      .run();

    if (!isActive) {
      await db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(targetUserId).run();
    }

    await logAudit(db, currentUser, 'UPDATE_USER', 'users', targetUserId, { username, isActive, passwordReset: Boolean(body.password) }, clientIp);
    return jsonResponse({ ok: true });
  }

  // ===========================================================================
  // 4. INTEGRAÇÃO DE MAPAS, BUSCA DE ENDEREÇOS E ROTAS (Seções 5, 6, 7 e 8)
  // ===========================================================================
  if (path === '/api/maps/search' && method === 'GET') {
    const q = url.searchParams.get('q') || '';
    const city = url.searchParams.get('city') || 'Itanhém';
    const state = url.searchParams.get('state') || 'BA';
    const searchRes = await searchAddresses(db, q, city, state);
    return jsonResponse(searchRes);
  }

  if (path === '/api/maps/calculate-route' && method === 'POST') {
    // Determina a farmácia para aplicar as regras tarifárias corretas
    const targetPharmacyId =
      currentUser.role === 'pharmacy'
        ? currentUser.pharmacy_id
        : Number(body.pharmacy_id || 0);

    const pharmacy = await db
      .prepare('SELECT * FROM pharmacies WHERE id = ?')
      .bind(targetPharmacyId)
      .first();

    if (!pharmacy) {
      return jsonResponse({ error: 'Selecione uma farmácia válida para calcular a rota e a tarifa.' }, 400);
    }

    const originLat = Number(body.origin_lat ?? pharmacy.latitude);
    const originLng = Number(body.origin_lng ?? pharmacy.longitude);
    const destLat = parseBrNumber(body.dest_lat, true);
    const destLng = parseBrNumber(body.dest_lng, true);

    if (destLat === null || destLng === null) {
      return jsonResponse({ error: 'Selecione a localização do cliente no mapa ou busque o endereço.' }, 400);
    }

    const roundTrip = Boolean(Number(pharmacy.round_trip));

    // Regra Seção 6: Farmácia nunca pode informar livremente uma distância para alterar o valor da cobrança.
    // Apenas o administrador pode informar distância manual caso a API esteja indisponível.
    if (body.manual_distance_km !== undefined && body.manual_distance_km !== null && body.manual_distance_km !== '') {
      if (currentUser.role !== 'admin') {
        return jsonResponse(
          { error: 'Operação não permitida: apenas o administrador pode informar distância manualmente em caso de indisponibilidade da API.' },
          403
        );
      }
      const manualKm = parseBrNumber(body.manual_distance_km, true);
      if (manualKm === null || manualKm <= 0) {
        return jsonResponse({ error: 'Informe uma distância manual válida maior que zero.' }, 400);
      }
      const outboundMeters = Math.round(manualKm * 1000);
      const returnMeters = roundTrip ? outboundMeters : 0;
      const pricing = calculateDeliveryPricing({
        billingMode: pharmacy.billing_mode,
        outboundDistanceMeters: outboundMeters,
        returnDistanceMeters: returnMeters,
        roundTrip,
        kmRate: pharmacy.km_rate,
        minDeliveryFee: pharmacy.min_delivery_fee,
        additionalFee: pharmacy.additional_fee,
        fixedDeliveryFee: pharmacy.fixed_delivery_fee,
        monthlyFee: pharmacy.monthly_fee
      });

      return jsonResponse({
        ok: true,
        is_manual_distance: true,
        provider: 'manual_admin_override',
        estimated_duration_minutes: null,
        duration_notice:
          'Distância informada manualmente pelo administrador. Não há tempo de percurso calculado por provedor de rotas.',
        outbound_geometry: [],
        return_geometry: [],
        pricing,
        pharmacy_summary: {
          id: pharmacy.id,
          trade_name: pharmacy.trade_name,
          billing_mode: pharmacy.billing_mode
        }
      });
    }

    const route = await calculateFullStreetRoute(db, {
      originLat,
      originLng,
      destLat,
      destLng,
      roundTrip
    });

    if (!route.ok) {
      return jsonResponse(
        {
          ok: false,
          api_unavailable: true,
          can_admin_override: currentUser.role === 'admin',
          error: route.error
        },
        503
      );
    }

    const pricing = calculateDeliveryPricing({
      billingMode: pharmacy.billing_mode,
      outboundDistanceMeters: route.outbound_distance_meters,
      returnDistanceMeters: route.return_distance_meters,
      roundTrip,
      kmRate: pharmacy.km_rate,
      minDeliveryFee: pharmacy.min_delivery_fee,
      additionalFee: pharmacy.additional_fee,
      fixedDeliveryFee: pharmacy.fixed_delivery_fee,
      monthlyFee: pharmacy.monthly_fee
    });

    return jsonResponse({
      ok: true,
      is_manual_distance: false,
      provider: route.provider,
      from_cache: route.from_cache,
      estimated_duration_minutes: route.estimated_duration_minutes,
      outbound_geometry: route.outbound_geometry,
      return_geometry: route.return_geometry,
      quota_warning: route.quota_warning,
      pricing,
      pharmacy_summary: {
        id: pharmacy.id,
        trade_name: pharmacy.trade_name,
        billing_mode: pharmacy.billing_mode
      }
    });
  }

  // Aba Mapas e Rotas no Painel Administrativo (Seção 6)
  if (path === '/api/admin/maps-config' && method === 'GET') {
    if (currentUser.role !== 'admin') {
      return jsonResponse({ error: 'Acesso restrito ao administrador.' }, 403);
    }
    const cfg = await db.prepare('SELECT * FROM api_configurations WHERE id = 1').first();
    const errorLogs = await db
      .prepare('SELECT * FROM maps_error_logs ORDER BY created_at DESC LIMIT 30')
      .all();
    const cacheCount = await db
      .prepare('SELECT COUNT(*) as routes_cached FROM route_cache')
      .first();

    const dailyLimit = Number(cfg?.maps_daily_limit) || 2000;
    const reqToday = Number(cfg?.maps_requests_today) || 0;
    const dailyPct = dailyLimit > 0 ? Number(((reqToday / dailyLimit) * 100).toFixed(1)) : 0;

    return jsonResponse({
      config: {
        maps_provider: cfg?.maps_provider || 'osrm',
        has_api_key: Boolean(cfg?.maps_api_key && cfg.maps_api_key.length > 4),
        masked_api_key: cfg?.maps_api_key
          ? cfg.maps_api_key.slice(0, 4) + '••••••••' + cfg.maps_api_key.slice(-4)
          : '',
        maps_base_url: cfg?.maps_base_url || 'https://api.openrouteservice.org',
        osrm_base_url: cfg?.osrm_base_url || 'https://router.project-osrm.org',
        maps_daily_limit: dailyLimit,
        maps_monthly_limit: Number(cfg?.maps_monthly_limit) || 40000,
        maps_alert_threshold_pct: Number(cfg?.maps_alert_threshold_pct) || 80,
        maps_requests_today: reqToday,
        maps_requests_month: Number(cfg?.maps_requests_month) || 0,
        maps_cache_hits: Number(cfg?.maps_cache_hits) || 0,
        routes_cached_count: Number(cacheCount?.routes_cached) || 0,
        daily_usage_pct: dailyPct,
        near_limit_alert: dailyPct >= (Number(cfg?.maps_alert_threshold_pct) || 80),
        maps_status: cfg?.maps_status || 'ATIVO',
        maps_last_tested_at: cfg?.maps_last_tested_at || '',
        city_default: cfg?.city_default || 'Itanhém',
        state_default: cfg?.state_default || 'BA',
        default_lat: cfg?.default_lat ?? -17.1653,
        default_lng: cfg?.default_lng ?? -40.3306
      },
      commercial_terms_notice:
        'Atenção aos Termos de Uso: O plano padrão gratuito do OpenRouteService (api.openrouteservice.org) possui licença CC-BY-SA 4.0 voltada a uso não comercial/avaliação, salvo autorização expressa. Para utilização comercial 100% gratuita e irrestrita, o CR Jornada Entregas disponibiliza nativamente integração com o motor de código aberto OSRM (Open Source Routing Machine - Licença BSD 2-Clause) + dados viários OpenStreetMap (ODbL com atribuição obrigatória).',
      error_logs: errorLogs.results || []
    });
  }

  if (path === '/api/admin/maps-config' && method === 'PUT') {
    if (currentUser.role !== 'admin') {
      return jsonResponse({ error: 'Acesso restrito ao administrador.' }, 403);
    }
    const cfg = await db.prepare('SELECT * FROM api_configurations WHERE id = 1').first();
    const newKey =
      body.maps_api_key !== undefined && !String(body.maps_api_key).includes('••••')
        ? String(body.maps_api_key).trim()
        : cfg.maps_api_key;

    await db
      .prepare(
        `UPDATE api_configurations SET
          maps_provider = ?,
          maps_api_key = ?,
          maps_base_url = ?,
          osrm_base_url = ?,
          maps_daily_limit = ?,
          maps_monthly_limit = ?,
          maps_alert_threshold_pct = ?,
          city_default = ?,
          state_default = ?,
          default_lat = ?,
          default_lng = ?,
          updated_at = datetime('now')
         WHERE id = 1`
      )
      .bind(
        body.maps_provider || cfg.maps_provider,
        newKey,
        String(body.maps_base_url ?? cfg.maps_base_url).trim(),
        String(body.osrm_base_url ?? cfg.osrm_base_url).trim(),
        Math.max(1, parseInt(body.maps_daily_limit ?? cfg.maps_daily_limit, 10) || 2000),
        Math.max(1, parseInt(body.maps_monthly_limit ?? cfg.maps_monthly_limit, 10) || 40000),
        Math.min(100, Math.max(10, parseInt(body.maps_alert_threshold_pct ?? cfg.maps_alert_threshold_pct, 10) || 80)),
        String(body.city_default ?? cfg.city_default).trim(),
        String(body.state_default ?? cfg.state_default).trim(),
        parseBrNumber(body.default_lat, true) ?? cfg.default_lat,
        parseBrNumber(body.default_lng, true) ?? cfg.default_lng
      )
      .run();

    await logAudit(db, currentUser, 'UPDATE_MAPS_CONFIG', 'api_configurations', 1, { provider: body.maps_provider }, clientIp);
    return jsonResponse({ ok: true });
  }

  if (path === '/api/admin/maps-config/test' && method === 'POST') {
    if (currentUser.role !== 'admin') {
      return jsonResponse({ error: 'Acesso restrito ao administrador.' }, 403);
    }
    const testResult = await testMapProviders(db);

    const newStatus = testResult.ok ? `CONECTADO (${testResult.provider})` : 'ERRO_CONEXAO';
    await db
      .prepare(
        "UPDATE api_configurations SET maps_status = ?, maps_last_tested_at = datetime('now') WHERE id = 1"
      )
      .bind(newStatus)
      .run();

    await logAudit(db, currentUser, 'TEST_MAPS_PROVIDERS', 'api_configurations', 1, testResult, clientIp);

    return jsonResponse({
      ok: testResult.ok,
      status: newStatus,
      provider: testResult.provider,
      providers: testResult.results,
      checked_at: new Date().toISOString(),
      note: testResult.ok
        ? 'Consulta real executada contra o provedor configurado (nenhum valor foi simulado).'
        : 'Nenhum provedor de rotas respondeu. O sistema continuará retornando erro explícito e não gerará distâncias.'
    });
  }

  if (path === '/api/admin/maps-config/clear-cache' && method === 'POST') {
    if (currentUser.role !== 'admin') return jsonResponse({ error: 'Acesso negado.' }, 403);
    await db.prepare('DELETE FROM route_cache').run();
    await db.prepare('DELETE FROM geocode_cache').run();
    clearMemoryRouteCache();
    return jsonResponse({ ok: true });
  }

  // ===========================================================================
  // 5. SOLICITAÇÃO E GERENCIAMENTO DE ENTREGAS (Seções 7, 8, 9 e 11)
  // ===========================================================================
  if (path === '/api/deliveries' && method === 'GET') {
    const statusFilter = url.searchParams.get('status') || '';
    const pharmFilter = url.searchParams.get('pharmacyId') || '';
    const startDate = url.searchParams.get('startDate') || '';
    const endDate = url.searchParams.get('endDate') || '';
    const search = (url.searchParams.get('search') || '').trim().toLowerCase();

    let sql = `
      SELECT d.*, p.trade_name as pharmacy_name, p.phone as pharmacy_phone, p.whatsapp as pharmacy_whatsapp
      FROM deliveries d
      JOIN pharmacies p ON p.id = d.pharmacy_id
      WHERE 1 = 1
    `;
    const params = [];

    // Isolamento multiempresa obrigatório (Seção 1, 3, 23)
    if (currentUser.role === 'pharmacy') {
      sql += ' AND d.pharmacy_id = ?';
      params.push(currentUser.pharmacy_id);
    } else if (pharmFilter) {
      sql += ' AND d.pharmacy_id = ?';
      params.push(Number(pharmFilter));
    }

    if (statusFilter) {
      sql += ' AND d.status = ?';
      params.push(statusFilter);
    }
    if (startDate) {
      sql += ' AND substr(d.created_at, 1, 10) >= ?';
      params.push(startDate);
    }
    if (endDate) {
      sql += ' AND substr(d.created_at, 1, 10) <= ?';
      params.push(endDate);
    }
    if (search) {
      sql += ' AND (lower(d.customer_name) LIKE ? OR lower(d.order_code) LIKE ? OR lower(d.street) LIKE ?)';
      params.push(`%${search}%`, `%${search}%`, `%${search}%`);
    }

    // Seção 9: Organizar as entregas pendentes por ordem de chegada (FIFO), seguidas das demais mais recentes
    if (statusFilter === 'AGUARDANDO_ATENDIMENTO') {
      sql += ' ORDER BY d.created_at ASC, d.id ASC';
    } else {
      sql += `
        ORDER BY
          CASE WHEN d.status = 'AGUARDANDO_ATENDIMENTO' THEN 0 ELSE 1 END ASC,
          CASE WHEN d.status = 'AGUARDANDO_ATENDIMENTO' THEN d.id ELSE -d.id END ASC
      `;
    }

    const res = await db.prepare(sql).bind(...params).all();
    const nowMs = Date.now();
    const list = (res.results || []).map((row) => {
      const createdMs = new Date(row.created_at.replace(' ', 'T') + (row.created_at.includes('Z') ? '' : 'Z')).getTime();
      const endRefStr = row.delivered_at || row.cancelled_at || null;
      const endMs = endRefStr
        ? new Date(endRefStr.replace(' ', 'T') + (endRefStr.includes('Z') ? '' : 'Z')).getTime()
        : nowMs;
      const waitingMinutes = Math.max(0, Math.round((endMs - createdMs) / 60000));
      return {
        ...row,
        waiting_minutes: Number.isFinite(waitingMinutes) ? waitingMinutes : 0
      };
    });

    if(currentUser.role==='pharmacy') for(const d of list) delete d.courier_pay;
    return jsonResponse({ deliveries: list });
  }

  const deliveryIdMatch = path.match(/^\/api\/deliveries\/(\d+)$/);
  if (deliveryIdMatch && method === 'GET') {
    const delivId = Number(deliveryIdMatch[1]);
    const delivery = await db
      .prepare(
        `SELECT d.*, p.trade_name as pharmacy_name, p.phone as pharmacy_phone, p.whatsapp as pharmacy_whatsapp
         FROM deliveries d
         JOIN pharmacies p ON p.id = d.pharmacy_id
         WHERE d.id = ?`
      )
      .bind(delivId)
      .first();

    if (!delivery) return jsonResponse({ error: 'Entrega não encontrada.' }, 404);
    if (currentUser.role === 'pharmacy' && Number(delivery.pharmacy_id) !== Number(currentUser.pharmacy_id)) {
      return jsonResponse({ error: 'Acesso negado: esta entrega pertence a outro estabelecimento.' }, 403);
    }

    const historyRes = await db
      .prepare('SELECT * FROM delivery_status_history WHERE delivery_id = ? ORDER BY created_at ASC, id ASC')
      .bind(delivId)
      .all();

    if(currentUser.role==='admin'){const pickup=await privatePickup(db,delivery.id);if(pickup)delivery.private_pickup=pickup;const purchases=await shoppingByDeliveries(db,[delivery.id]);if(purchases.has(delivery.id))delivery.purchase=purchases.get(delivery.id);}
    if(currentUser.role==='pharmacy') delete delivery.courier_pay;
    return jsonResponse({
      delivery,
      status_history: historyRes.results || []
    });
  }

  // Criar Nova Solicitação de Entrega (Painel da Farmácia ou Admin)
  if (path === '/api/deliveries' && method === 'POST') {
    const pharmacyId =
      currentUser.role === 'pharmacy'
        ? Number(currentUser.pharmacy_id)
        : Number(body.pharmacy_id);

    if (currentUser.role === 'pharmacy' && currentUser.permissions?.can_request_delivery === false) {
      return jsonResponse({ error: 'Seu usuário não possui permissão para solicitar entregas.' }, 403);
    }

    const pharmacy = await db.prepare('SELECT * FROM pharmacies WHERE id = ?').bind(pharmacyId).first();
    if (!pharmacy || !pharmacy.is_active) {
      return jsonResponse({ error: 'Farmácia inválida ou inativa.' }, 400);
    }

    if(await isInternalGroup(db,pharmacyId))return jsonResponse({error:'Use o painel de clientes particulares.'},403);
    // Proteção contra solicitações duplicadas (Idempotência)
    if (body.idempotency_key) {
      const dup = await db
        .prepare('SELECT * FROM deliveries WHERE idempotency_key = ?')
        .bind(String(body.idempotency_key))
        .first();
      if (dup) {
        return jsonResponse({ ok: true, deduplicated: true, delivery: dup }, 200);
      }
    }

    const customerName = String(body.customer_name || '').trim();
    const customerPhone = String(body.customer_phone || '').trim();
    const street = String(body.street || '').trim();
    const addressNumber = String(body.address_number || 'S/N').trim();
    const neighborhood = String(body.neighborhood || '').trim();
    const complement = String(body.complement || '').trim();
    const referencePoint = String(body.reference_point || '').trim();
    const city = String(body.city || pharmacy.city || 'Itanhém').trim();
    const state = String(body.state || pharmacy.state || 'BA').trim();
    const notes = String(body.notes || '').trim();

    if (!customerName || !street) {
      return jsonResponse({ error: 'Informe o nome do cliente e o endereço de entrega.' }, 400);
    }

    // LGPD: Proibição de armazenar informações sobre medicamentos, diagnósticos ou prescrições (Seção 11 e 23)
    if (PROHIBITED_MEDICAL_PATTERNS.test(notes) || PROHIBITED_MEDICAL_PATTERNS.test(complement)) {
      return jsonResponse(
        {
          error:
            'Conformidade LGPD: Não é permitido inserir informações sobre medicamentos, diagnósticos ou prescrições médicas nas observações da entrega.'
        },
        400
      );
    }

    const destLat = parseBrNumber(body.dest_lat, true);
    const destLng = parseBrNumber(body.dest_lng, true);
    if (destLat === null || destLng === null) {
      return jsonResponse({ error: 'Selecione a localização do cliente no mapa.' }, 400);
    }

    const originLat = Number(pharmacy.latitude);
    const originLng = Number(pharmacy.longitude);
    const roundTrip = Boolean(Number(pharmacy.round_trip));

    let outboundMeters = 0;
    let returnMeters = 0;
    let estimatedDurationMinutes = 0;
    let routingProvider = 'nao_definido';
    let isManualDistance = 0;
    let manualDistanceReason = '';
    let outboundGeometry = [];
    let returnGeometry = [];

    if (body.manual_distance_km !== undefined && body.manual_distance_km !== null && body.manual_distance_km !== '') {
      if (currentUser.role !== 'admin') {
        return jsonResponse(
          { error: 'Não é permitido que a farmácia informe manualmente a distância para alterar a cobrança.' },
          403
        );
      }
      const manualKm = parseBrNumber(body.manual_distance_km, true);
      if (!manualKm || manualKm <= 0) {
        return jsonResponse({ error: 'Distância manual inválida.' }, 400);
      }
      outboundMeters = Math.round(manualKm * 1000);
      returnMeters = roundTrip ? outboundMeters : 0;
      isManualDistance = 1;
      manualDistanceReason = String(body.manual_distance_reason || '').trim();
      if (manualDistanceReason.length < 5) {
        return jsonResponse(
          { error: 'Informe o motivo da distância manual (mínimo 5 caracteres). O registro fica auditado.' },
          400
        );
      }
      routingProvider = 'manual_admin';
      estimatedDurationMinutes = 0; // duração não calculada: distância informada manualmente
      outboundGeometry = [];
    } else {
      const route = await calculateFullStreetRoute(db, {
        originLat,
        originLng,
        destLat,
        destLng,
        roundTrip
      });
      if (!route.ok) {
        return jsonResponse({ error: route.error, api_unavailable: true }, 503);
      }
      outboundMeters = route.outbound_distance_meters;
      returnMeters = route.return_distance_meters;
      estimatedDurationMinutes = route.estimated_duration_minutes;
      routingProvider = route.provider;
      outboundGeometry = route.outbound_geometry;
      returnGeometry = route.return_geometry;
    }

    // Cálculo oficial no back-end (Seção 8)
    const pricing = calculateDeliveryPricing({
      billingMode: pharmacy.billing_mode,
      outboundDistanceMeters: outboundMeters,
      returnDistanceMeters: returnMeters,
      roundTrip,
      kmRate: pharmacy.km_rate,
      minDeliveryFee: pharmacy.min_delivery_fee,
      additionalFee: pharmacy.additional_fee,
      fixedDeliveryFee: pharmacy.fixed_delivery_fee,
      monthlyFee: pharmacy.monthly_fee
    });

    const merchandiseValue = roundCurrency(parseBrNumber(body.merchandise_value, false));
    const paymentMethod = ['DINHEIRO', 'PIX', 'CARTAO_CREDITO', 'CARTAO_DEBITO', 'JA_PAGO'].includes(
      body.payment_method
    )
      ? body.payment_method
      : 'JA_PAGO';
    const changeNeeded = roundCurrency(parseBrNumber(body.change_needed, false));

    // Gera código sequencial do pedido (#00001)
    const maxIdRow = await db.prepare('SELECT COALESCE(MAX(id), 0) as max_id FROM deliveries').first();
    const nextNum = (Number(maxIdRow?.max_id) || 0) + 1;
    const orderCode = '#' + String(nextNum).padStart(5, '0');

    const insertRes = await db
      .prepare(
        `INSERT INTO deliveries (
          order_code, pharmacy_id, requested_by_user_id, requested_by_name,
          customer_name, customer_phone, street, address_number, neighborhood,
          complement, reference_point, city, state,
          origin_lat, origin_lng, dest_lat, dest_lng,
          route_geometry_json, return_route_geometry_json,
          estimated_duration_minutes, routing_provider, is_manual_distance, manual_distance_reason,
          merchandise_value, payment_method, change_needed, notes,
          billing_mode, round_trip, outbound_distance_meters, return_distance_meters,
          calculated_distance_meters, calculated_distance_km,
          billed_distance_meters, billed_distance_km,
          applied_rate, additional_fee, minimum_fee, final_delivery_fee, is_included_in_monthly,
          status, idempotency_key
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'AGUARDANDO_ATENDIMENTO', ?)`
      )
      .bind(
        orderCode,
        pharmacy.id,
        currentUser.id,
        currentUser.name,
        customerName,
        customerPhone,
        street,
        addressNumber,
        neighborhood,
        complement,
        referencePoint,
        city,
        state,
        originLat,
        originLng,
        destLat,
        destLng,
        JSON.stringify(outboundGeometry),
        JSON.stringify(returnGeometry),
        estimatedDurationMinutes,
        routingProvider,
        isManualDistance,
        manualDistanceReason,
        merchandiseValue,
        paymentMethod,
        changeNeeded,
        notes,
        pricing.billing_mode,
        pricing.round_trip,
        pricing.outbound_distance_meters,
        pricing.return_distance_meters,
        pricing.calculated_distance_meters,
        pricing.calculated_distance_km,
        pricing.billed_distance_meters,
        pricing.billed_distance_km,
        pricing.applied_rate,
        pricing.additional_fee,
        pricing.minimum_fee,
        pricing.final_delivery_fee,
        pricing.is_included_in_monthly,
        body.idempotency_key ? String(body.idempotency_key) : null
      )
      .run();

    const deliveryId = insertRes.meta.last_row_id;

    // Histórico inicial de status
    await db
      .prepare(
        `INSERT INTO delivery_status_history (delivery_id, previous_status, new_status, changed_by_user_id, changed_by_name, notes)
         VALUES (?, '', 'AGUARDANDO_ATENDIMENTO', ?, ?, ?)`
      )
      .bind(
        deliveryId,
        currentUser.id,
        currentUser.name,
        isManualDistance ? `Solicitação criada (Distância manual: ${manualDistanceReason})` : 'Solicitação de entrega registrada'
      )
      .run();

    // Notificação Interna / Push para o Painel Administrativo (Seção 12)
    await db
      .prepare(
        `INSERT INTO internal_notifications (target_role, type, title, message, delivery_id)
         VALUES ('admin', 'NOVA_ENTREGA', ?, ?, ?)`
      )
      .bind(
        `Nova Entrega ${orderCode} — ${pharmacy.trade_name}`,
        `Cliente: ${customerName} | ${street}, ${addressNumber} (${formatBrDecimal(pricing.billed_distance_km, 1)} km)`,
        deliveryId
      )
      .run();

    // Notificação Automática Imediata pelo WhatsApp (Seção 11)
    const cfg = await db.prepare('SELECT * FROM api_configurations WHERE id = 1').first();
    const nowParts = getBahiaDateTimeParts();
    const baseUrl = `${url.protocol}//${url.host}`;
    const deliveryLink = `${baseUrl}/admin?deliveryId=${deliveryId}`;
    const fullAddress = `${street}, ${addressNumber}${neighborhood ? ' - ' + neighborhood : ''}`;

    const whatsappMessage = formatDeliveryWhatsAppMessage({
      template: cfg?.whatsapp_message_template || DEFAULT_WHATSAPP_TEMPLATE,
      pharmacyName: pharmacy.trade_name,
      orderCode,
      customerName,
      addressText: fullAddress,
      distanceKm: pricing.billed_distance_km,
      billingMode: pricing.billing_mode,
      deliveryFee: pricing.final_delivery_fee,
      merchandiseValue,
      paymentMethod,
      createdAtTime: nowParts.timeHM,
      deliveryLink
    });

    const whatsappQueueResult = await enqueueWhatsAppNotification(db, {
      idempotencyKey: `NEW_DELIVERY_${deliveryId}`,
      deliveryId,
      notificationType: 'NOVA_ENTREGA',
      recipientNumber: cfg?.admin_whatsapp_number || '',
      messageBody: whatsappMessage
    });

    const createdDelivery = await db
      .prepare(
        `SELECT d.*, p.trade_name as pharmacy_name
         FROM deliveries d
         JOIN pharmacies p ON p.id = d.pharmacy_id
         WHERE d.id = ?`
      )
      .bind(deliveryId)
      .first();

    if (isManualDistance) {
      await db
        .prepare(
          `INSERT INTO delivery_manual_distances
           (delivery_id, previous_distance_meters, new_distance_meters, reason, confirmed_by_user_id, confirmed_by_name)
           VALUES (?, 0, ?, ?, ?, ?)`
        )
        .bind(deliveryId, pricing.billed_distance_meters, manualDistanceReason, currentUser.id, currentUser.name)
        .run();
      await logFinancialAudit(
        db,
        currentUser,
        'MANUAL_DISTANCE_ON_CREATE',
        'deliveries',
        deliveryId,
        {},
        { billed_distance_meters: pricing.billed_distance_meters, reason: manualDistanceReason }
      );
    }

    // Web Push real para os administradores (funciona com o painel fechado)
    const pushResult = await sendPushToAudience(db, {
      audience: { role: 'admin' },
      notificationType: 'NOVA_ENTREGA',
      deliveryId,
      payload: {
        title: `📦 Nova entrega ${orderCode}`,
        body: `${pharmacy.trade_name} • ${formatBrDecimal(pricing.billed_distance_km, 1)} km • ${
          pricing.billing_mode === 'MONTHLY' ? 'inclusa na mensalidade' : formatBrCurrency(pricing.final_delivery_fee)
        }`,
        deliveryId,
        orderCode,
        url: `/admin?deliveryId=${deliveryId}`,
        tag: `delivery-${deliveryId}`,
        requireAuth: true,
        urgency: 'high'
      }
    });

    try { await distribute(db,deliveryId); await onOfferChange(); await processOffers(db,url.origin); } catch(e) { console.error('courier offers:',e.message); }
    if(currentUser.role==='pharmacy' && createdDelivery) delete createdDelivery.courier_pay;
    await logAudit(db, currentUser, 'CREATE_DELIVERY', 'deliveries', deliveryId, { orderCode, pharmacyId: pharmacy.id }, clientIp);

    return jsonResponse(
      {
        ok: true,
        delivery: createdDelivery,
        whatsapp_notification: whatsappQueueResult,
        push_notification: pushResult
      },
      201
    );
  }

  // Editar Solicitação de Entrega (Seção 9: Farmácia só edita antes da aceitação; se endereço mudar, recalcula distância e valor!)
  if (deliveryIdMatch && method === 'PUT') {
    const delivId = Number(deliveryIdMatch[1]);
    const existing = await db.prepare('SELECT * FROM deliveries WHERE id = ?').bind(delivId).first();
    if (!existing) return jsonResponse({ error: 'Entrega não encontrada.' }, 404);
    if(await privatePickup(db,delivId))return jsonResponse({error:'Endereços e tarifa da encomenda particular ficam congelados. Cancele e solicite uma nova entrega.'},409);

    if (currentUser.role === 'pharmacy') {
      if (Number(existing.pharmacy_id) !== Number(currentUser.pharmacy_id)) {
        return jsonResponse({ error: 'Acesso negado.' }, 403);
      }
      if (existing.status !== 'AGUARDANDO_ATENDIMENTO') {
        return jsonResponse(
          { error: 'Esta entrega já foi aceita pelo administrador. Alterações agora dependem da autorização do administrador.' },
          403
        );
      }
      if (currentUser.permissions?.can_edit_pending === false) {
        return jsonResponse({ error: 'Seu usuário não possui permissão para editar solicitações.' }, 403);
      }
    }

    const newStreet = String(body.street ?? existing.street).trim();
    const newNumber = String(body.address_number ?? existing.address_number).trim();
    const newNeighborhood = String(body.neighborhood ?? existing.neighborhood).trim();
    const newDestLat = body.dest_lat !== undefined ? (parseBrNumber(body.dest_lat, true) ?? existing.dest_lat) : existing.dest_lat;
    const newDestLng = body.dest_lng !== undefined ? (parseBrNumber(body.dest_lng, true) ?? existing.dest_lng) : existing.dest_lng;

    const addressOrLocationChanged =
      newStreet !== existing.street ||
      newNumber !== existing.address_number ||
      newNeighborhood !== existing.neighborhood ||
      Math.abs(newDestLat - existing.dest_lat) > 0.00001 ||
      Math.abs(newDestLng - existing.dest_lng) > 0.00001;

    let pricingUpdate = {
      outbound_distance_meters: existing.outbound_distance_meters,
      return_distance_meters: existing.return_distance_meters,
      calculated_distance_meters: existing.calculated_distance_meters,
      calculated_distance_km: existing.calculated_distance_km,
      billed_distance_meters: existing.billed_distance_meters,
      billed_distance_km: existing.billed_distance_km,
      final_delivery_fee: existing.final_delivery_fee,
      route_geometry_json: existing.route_geometry_json,
      return_route_geometry_json: existing.return_route_geometry_json,
      estimated_duration_minutes: existing.estimated_duration_minutes
    };

    if (addressOrLocationChanged && !existing.closing_id) {
      const route = await calculateFullStreetRoute(db, {
        originLat: existing.origin_lat,
        originLng: existing.origin_lng,
        destLat: newDestLat,
        destLng: newDestLng,
        roundTrip: Boolean(existing.round_trip)
      });

      if (route.ok) {
        const recalc = calculateDeliveryPricing({
          billingMode: existing.billing_mode,
          outboundDistanceMeters: route.outbound_distance_meters,
          returnDistanceMeters: route.return_distance_meters,
          roundTrip: existing.round_trip,
          kmRate: existing.applied_rate,
          minDeliveryFee: existing.minimum_fee,
          additionalFee: existing.additional_fee,
          fixedDeliveryFee: existing.applied_rate,
          monthlyFee: existing.applied_rate
        });
        pricingUpdate = {
          outbound_distance_meters: recalc.outbound_distance_meters,
          return_distance_meters: recalc.return_distance_meters,
          calculated_distance_meters: recalc.calculated_distance_meters,
          calculated_distance_km: recalc.calculated_distance_km,
          billed_distance_meters: recalc.billed_distance_meters,
          billed_distance_km: recalc.billed_distance_km,
          final_delivery_fee: existing.status === 'CANCELADA' ? 0 : recalc.final_delivery_fee,
          route_geometry_json: JSON.stringify(route.outbound_geometry),
          return_route_geometry_json: JSON.stringify(route.return_geometry),
          estimated_duration_minutes: route.estimated_duration_minutes
        };
      }
    }

    const merchandiseValue =
      body.merchandise_value !== undefined
        ? roundCurrency(parseBrNumber(body.merchandise_value, false))
        : existing.merchandise_value;
    const changeNeeded =
      body.change_needed !== undefined
        ? roundCurrency(parseBrNumber(body.change_needed, false))
        : existing.change_needed;

    const editResult=await db
      .prepare(
        `UPDATE deliveries SET
          customer_name = ?, customer_phone = ?, street = ?, address_number = ?, neighborhood = ?,
          complement = ?, reference_point = ?, dest_lat = ?, dest_lng = ?,
          merchandise_value = ?, payment_method = ?, change_needed = ?, notes = ?,
          outbound_distance_meters = ?, return_distance_meters = ?,
          calculated_distance_meters = ?, calculated_distance_km = ?,
          billed_distance_meters = ?, billed_distance_km = ?,
          final_delivery_fee = ?, route_geometry_json = ?, return_route_geometry_json = ?,
          estimated_duration_minutes = ?, updated_at = datetime('now')
         WHERE id = ? AND status = ?`
      )
      .bind(
        String(body.customer_name ?? existing.customer_name).trim(),
        String(body.customer_phone ?? existing.customer_phone).trim(),
        newStreet,
        newNumber,
        newNeighborhood,
        String(body.complement ?? existing.complement).trim(),
        String(body.reference_point ?? existing.reference_point).trim(),
        newDestLat,
        newDestLng,
        merchandiseValue,
        body.payment_method || existing.payment_method,
        changeNeeded,
        String(body.notes ?? existing.notes).trim(),
        pricingUpdate.outbound_distance_meters,
        pricingUpdate.return_distance_meters,
        pricingUpdate.calculated_distance_meters,
        pricingUpdate.calculated_distance_km,
        pricingUpdate.billed_distance_meters,
        pricingUpdate.billed_distance_km,
        pricingUpdate.final_delivery_fee,
        pricingUpdate.route_geometry_json,
        pricingUpdate.return_route_geometry_json,
        pricingUpdate.estimated_duration_minutes,
        delivId, existing.status
      )
      .run();
    if(!editResult.meta?.changes) return jsonResponse({error:'Entrega alterada. Atualize a página.'},409);

    if (addressOrLocationChanged) {
      await db
        .prepare(
          `INSERT INTO delivery_status_history (delivery_id, previous_status, new_status, changed_by_user_id, changed_by_name, notes)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .bind(
          delivId,
          existing.status,
          existing.status,
          currentUser.id,
          currentUser.name,
          `Endereço alterado: distância recalculada de ${formatBrDecimal(existing.billed_distance_km, 2)} km para ${formatBrDecimal(pricingUpdate.billed_distance_km, 2)} km (Valor: ${formatBrCurrency(pricingUpdate.final_delivery_fee)})`
        )
        .run();
    }

    const updated = await db.prepare('SELECT * FROM deliveries WHERE id = ?').bind(delivId).first();
    if(currentUser.role==='pharmacy') delete updated.courier_pay;
    return jsonResponse({ ok: true, delivery: updated, recalculated: addressOrLocationChanged });
  }

  // Atualizar Status da Entrega (Seção 9)
  const statusMatch = path.match(/^\/api\/deliveries\/(\d+)\/status$/);
  if (statusMatch && method === 'PATCH') {
    const delivId = Number(statusMatch[1]);
    const existing = await db.prepare('SELECT * FROM deliveries WHERE id = ?').bind(delivId).first();
    if (!existing) return jsonResponse({ error: 'Entrega não encontrada.' }, 404);

    const newStatus = String(body.status || '').toUpperCase();
    const validStatuses = [
      'AGUARDANDO_ATENDIMENTO',
      'ENTREGA_ACEITA',
      'PEDIDO_COLETADO',
      'SAIU_PARA_ENTREGA',
      'ENTREGUE',
      'CANCELADA'
    ];
    if (!validStatuses.includes(newStatus)) {
      return jsonResponse({ error: 'Status de entrega inválido.' }, 400);
    }

    // Regras de permissão por perfil (Seção 9)
    if (currentUser.role === 'pharmacy') {
      if (Number(existing.pharmacy_id) !== Number(currentUser.pharmacy_id)) {
        return jsonResponse({ error: 'Acesso negado.' }, 403);
      }
      if (newStatus !== 'CANCELADA' || existing.status !== 'AGUARDANDO_ATENDIMENTO') {
        return jsonResponse(
          { error: 'A farmácia só pode cancelar uma solicitação enquanto ela estiver aguardando atendimento.' },
          403
        );
      }
      if (currentUser.permissions?.can_cancel_pending === false) {
        return jsonResponse({ error: 'Seu usuário não possui permissão para cancelar solicitações.' }, 403);
      }
    }

    if(['PEDIDO_COLETADO','SAIU_PARA_ENTREGA','ENTREGUE'].includes(newStatus)&&!await shoppingCanCollect(db,delivId))return jsonResponse({error:'Confira os produtos e o valor da compra antes de avançar.'},409);
    if(newStatus==='ENTREGUE'&&await managedPayment(db,delivId)&&!await managedPaid(db,delivId))return jsonResponse({error:'Confirme o recebimento antes de finalizar.'},409);
    if(newStatus==='ENTREGUE'&&!await shoppingCanDeliver(db,delivId))return jsonResponse({error:'Confirme o recebimento integral da compra antes de finalizar.'},409);
    if(newStatus==='ENTREGUE'){
      const issue=await pinError(db,delivId,body.delivery_code);
      if(issue)return jsonResponse({error:issue.error},issue.status);
    }
    const cancelReason = String(body.cancel_reason || body.notes || '').trim();
    // Seção 8: Entregas canceladas não deverão gerar cobrança automaticamente
    const updatedFee = newStatus === 'CANCELADA' ? 0 : existing.final_delivery_fee;

    const updateResult=await db
      .prepare(
        `UPDATE deliveries SET
          status = ?,
          final_delivery_fee = ?,
          cancel_reason = CASE WHEN ? = 'CANCELADA' THEN ? ELSE cancel_reason END,
          cancelled_by_user_id = CASE WHEN ? = 'CANCELADA' THEN ? ELSE cancelled_by_user_id END,
          accepted_at = CASE WHEN ? = 'ENTREGA_ACEITA' AND accepted_at IS NULL THEN datetime('now') ELSE accepted_at END,
          collected_at = CASE WHEN ? = 'PEDIDO_COLETADO' AND collected_at IS NULL THEN datetime('now') ELSE collected_at END,
          out_for_delivery_at = CASE WHEN ? = 'SAIU_PARA_ENTREGA' AND out_for_delivery_at IS NULL THEN datetime('now') ELSE out_for_delivery_at END,
          delivered_at = CASE WHEN ? = 'ENTREGUE' THEN datetime('now') ELSE delivered_at END,
          cancelled_at = CASE WHEN ? = 'CANCELADA' THEN datetime('now') ELSE cancelled_at END,
          updated_at = datetime('now')
         WHERE id = ? AND status = ?`
      )
      .bind(
        newStatus,
        updatedFee,
        newStatus,
        cancelReason,
        newStatus,
        currentUser.id,
        newStatus,
        newStatus,
        newStatus,
        newStatus,
        newStatus,
        delivId, existing.status
      )
      .run();
    if(!updateResult.meta?.changes) return jsonResponse({error:'Entrega alterada. Atualize a página.'},409);

    await db
      .prepare(
        `INSERT INTO delivery_status_history (delivery_id, previous_status, new_status, changed_by_user_id, changed_by_name, notes)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .bind(
        delivId,
        existing.status,
        newStatus,
        currentUser.id,
        currentUser.name,
        cancelReason || `Status atualizado para ${newStatus}`
      )
      .run();

    // Notifica painel da farmácia sobre mudança de status
    await db
      .prepare(
        `INSERT INTO internal_notifications (target_role, target_pharmacy_id, type, title, message, delivery_id)
         VALUES ('pharmacy', ?, 'STATUS_ENTREGA', ?, ?, ?)`
      )
      .bind(
        existing.pharmacy_id,
        `Pedido ${existing.order_code}: ${newStatus.replace(/_/g, ' ')}`,
        `Cliente: ${existing.customer_name}`,
        delivId
      )
      .run();

    // Web Push real para o painel da farmácia (atualização de status com app fechado)
    const statusLabels = {
      ENTREGA_ACEITA: 'Entrega aceita',
      PEDIDO_COLETADO: 'Pedido coletado',
      SAIU_PARA_ENTREGA: 'Saiu para entrega',
      ENTREGUE: 'Entregue',
      CANCELADA: 'Cancelada'
    };
    const pushStatus = await sendPushToAudience(db, {
      audience: { role: 'pharmacy', pharmacyId: existing.pharmacy_id },
      notificationType: 'STATUS_ENTREGA',
      deliveryId: delivId,
      payload: {
        title: `Pedido ${existing.order_code}: ${statusLabels[newStatus] || newStatus}`,
        body: 'Toque para acompanhar a entrega.',
        deliveryId: delivId,
        orderCode: existing.order_code,
        status: newStatus,
        url: `/empresa?deliveryId=${delivId}`,
        tag: `delivery-${delivId}`,
        urgency: 'normal'
      }
    });

    const updated = await db
      .prepare(
        `SELECT d.*, p.trade_name as pharmacy_name
         FROM deliveries d
         JOIN pharmacies p ON p.id = d.pharmacy_id
         WHERE d.id = ?`
      )
      .bind(delivId)
      .first();

    if(currentUser.role==='pharmacy') delete updated.courier_pay;
    return jsonResponse({ ok: true, delivery: updated, push_notification: pushStatus });
  }

  // Confirmação MANUAL de distância pelo administrador (API indisponível), auditada
  const manualDistMatch = path.match(/^\/api\/deliveries\/(\d+)\/manual-distance$/);
  if (manualDistMatch && method === 'POST') {
    if (currentUser.role !== 'admin') {
      return jsonResponse(
        { error: 'Somente o administrador pode confirmar manualmente a distância de uma entrega.' },
        403
      );
    }
    const delivId = Number(manualDistMatch[1]);
    const delivery = await db.prepare('SELECT * FROM deliveries WHERE id = ?').bind(delivId).first();
    if (!delivery) return jsonResponse({ error: 'Entrega não encontrada.' }, 404);
    if(await privatePickup(db,delivId))return jsonResponse({error:'Tarifa particular congelada na cotação.'},409);
    if (delivery.closing_id) {
      return jsonResponse(
        { error: 'Esta entrega já faz parte de um fechamento financeiro. A distância não pode mais ser alterada.' },
        409
      );
    }

    const km = parseBrNumber(body.distance_km, true);
    const reason = String(body.reason || '').trim();
    if (km === null || km <= 0) {
      return jsonResponse({ error: 'Informe a distância manual real em km (maior que zero).' }, 400);
    }
    if (reason.length < 5) {
      return jsonResponse(
        { error: 'Informe o motivo da confirmação manual (mínimo 5 caracteres). O motivo fica registrado em auditoria.' },
        400
      );
    }

    const outboundMeters = Math.round(km * 1000);
    const returnMeters = Number(delivery.round_trip) ? outboundMeters : 0;

    const repriced = calculateDeliveryPricing({
      billingMode: delivery.billing_mode,
      outboundDistanceMeters: outboundMeters,
      returnDistanceMeters: returnMeters,
      roundTrip: Boolean(Number(delivery.round_trip)),
      kmRate: delivery.applied_rate,
      minDeliveryFee: delivery.minimum_fee,
      additionalFee: delivery.additional_fee,
      fixedDeliveryFee: delivery.applied_rate,
      monthlyFee: delivery.applied_rate
    });

    const newFee = delivery.status === 'CANCELADA' ? 0 : repriced.final_delivery_fee;

    await db
      .prepare(
        `UPDATE deliveries SET
          outbound_distance_meters = ?, return_distance_meters = ?,
          calculated_distance_meters = ?, calculated_distance_km = ?,
          billed_distance_meters = ?, billed_distance_km = ?,
          final_delivery_fee = ?, is_manual_distance = 1,
          manual_distance_reason = ?, routing_provider = 'manual_admin',
          estimated_duration_minutes = 0, updated_at = datetime('now')
         WHERE id = ?`
      )
      .bind(
        outboundMeters,
        returnMeters,
        repriced.calculated_distance_meters,
        repriced.calculated_distance_km,
        repriced.billed_distance_meters,
        repriced.billed_distance_km,
        newFee,
        reason,
        delivId
      )
      .run();

    await db
      .prepare(
        `INSERT INTO delivery_manual_distances
         (delivery_id, previous_distance_meters, new_distance_meters, reason, confirmed_by_user_id, confirmed_by_name)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .bind(
        delivId,
        Number(delivery.billed_distance_meters) || 0,
        repriced.billed_distance_meters,
        reason,
        currentUser.id,
        currentUser.name
      )
      .run();

    await db
      .prepare(
        `INSERT INTO delivery_status_history (delivery_id, previous_status, new_status, changed_by_user_id, changed_by_name, notes)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .bind(
        delivId,
        delivery.status,
        delivery.status,
        currentUser.id,
        currentUser.name,
        `Distância confirmada manualmente pelo administrador: ${formatBrDecimal(repriced.billed_distance_km, 2)} km — motivo: ${reason}`
      )
      .run();

    await logFinancialAudit(
      db,
      currentUser,
      'MANUAL_DISTANCE_CONFIRMED',
      'deliveries',
      delivId,
      { billed_distance_meters: delivery.billed_distance_meters, final_delivery_fee: delivery.final_delivery_fee },
      { billed_distance_meters: repriced.billed_distance_meters, final_delivery_fee: newFee, reason }
    );

    const updated = await db.prepare('SELECT * FROM deliveries WHERE id = ?').bind(delivId).first();
    return jsonResponse({
      ok: true,
      delivery: updated,
      note: 'Distância manual registrada em auditoria. Nenhuma distância automática foi estimada.'
    });
  }

  // ===========================================================================
  // 6. GERENCIAMENTO DE CONTRATOS (Seção 19)
  // ===========================================================================
  if (path === '/api/contracts' && method === 'GET') {
    if (currentUser.role === 'pharmacy') {
      const own = await db
        .prepare('SELECT * FROM pharmacies WHERE id = ?')
        .bind(currentUser.pharmacy_id)
        .first();
      return jsonResponse({ contracts: own ? [own] : [], history: [] });
    }

    const pharmaciesRes = await db
      .prepare('SELECT * FROM pharmacies ORDER BY trade_name ASC')
      .all();
    const historyRes = await db
      .prepare(
        `SELECT ch.*, p.trade_name as pharmacy_name
         FROM contract_history ch
         JOIN pharmacies p ON p.id = ch.pharmacy_id
         ORDER BY ch.created_at DESC LIMIT 50`
      )
      .all();

    const nowParts = getBahiaDateTimeParts();
    const currentDay = Number(nowParts.isoDate.split('-')[2]);

    const contracts = (pharmaciesRes.results || []).map((p) => {
      const dueDay = Number(p.due_day) || 10;
      const daysUntilDue = dueDay >= currentDay ? dueDay - currentDay : 30 - currentDay + dueDay;
      return {
        ...p,
        days_until_due: daysUntilDue,
        near_due_alert: daysUntilDue <= 5
      };
    });

    return jsonResponse({
      contracts,
      history: historyRes.results || []
    });
  }

  // ===========================================================================
  // 7. CONTROLE FINANCEIRO E FECHAMENTO FINANCEIRO POR FARMÁCIA (Seções 16, 17, 18)
  // ===========================================================================
  if (path === '/api/financial/summary' && method === 'GET') {
    if (currentUser.role !== 'admin') {
      return jsonResponse({ error: 'Área financeira exclusiva do administrador.' }, 403);
    }
    const period = url.searchParams.get('period') || 'mes';
    const customStart = url.searchParams.get('startDate') || '';
    const customEnd = url.searchParams.get('endDate') || '';
    const pharmacyId = url.searchParams.get('pharmacyId')
      ? Number(url.searchParams.get('pharmacyId'))
      : null;

    const range = resolvePeriodRange(period, customStart, customEnd);
    const summary = await buildFinancialAndProfitabilitySummary(db, {
      startDate: range.startDate,
      endDate: range.endDate,
      pharmacyId
    });

    return jsonResponse(summary);
  }

  if (path === '/api/financial/revenues' && method === 'POST') {
    if (currentUser.role !== 'admin') return jsonResponse({ error: 'Acesso negado.' }, 403);
    const description = String(body.description || '').trim();
    if (!description) return jsonResponse({ error: 'Informe a descrição da receita.' }, 400);

    const contracted = roundCurrency(parseBrNumber(body.contracted_amount ?? body.billed_amount, false));
    const billed = roundCurrency(parseBrNumber(body.billed_amount, false));
    const received = roundCurrency(parseBrNumber(body.received_amount, false));
    const pending = Math.max(0, roundCurrency(billed - received));
    const status = received >= billed && billed > 0 ? 'RECEBIDO' : received > 0 ? 'PARCIAL' : (body.status || 'PENDENTE');
    const nowParts = getBahiaDateTimeParts();

    const res = await db
      .prepare(
        `INSERT INTO financial_revenues (
          pharmacy_id, category, description, contracted_amount, billed_amount,
          received_amount, pending_amount, competence_date, due_date, received_date,
          payment_method, status, notes
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        body.pharmacy_id ? Number(body.pharmacy_id) : null,
        body.category || 'OUTRA_RECEITA',
        description,
        contracted,
        billed,
        received,
        pending,
        body.competence_date || nowParts.isoDate,
        body.due_date || nowParts.isoDate,
        received > 0 ? (body.received_date || nowParts.isoDate) : '',
        body.payment_method || 'PIX',
        status,
        String(body.notes || '').trim()
      )
      .run();

    await logFinancialAudit(db, currentUser, 'CREATE_REVENUE', 'financial_revenues', res.meta.last_row_id, {}, body);
    return jsonResponse({ ok: true, id: res.meta.last_row_id }, 201);
  }

  const revIdMatch = path.match(/^\/api\/financial\/revenues\/(\d+)$/);
  if (revIdMatch && method === 'PUT') {
    if (currentUser.role !== 'admin') return jsonResponse({ error: 'Acesso negado.' }, 403);
    const revId = Number(revIdMatch[1]);
    const existing = await db.prepare('SELECT * FROM financial_revenues WHERE id = ?').bind(revId).first();
    if (!existing) return jsonResponse({ error: 'Receita não encontrada.' }, 404);

    const billed = body.billed_amount !== undefined ? roundCurrency(parseBrNumber(body.billed_amount, false)) : existing.billed_amount;
    const received = body.received_amount !== undefined ? roundCurrency(parseBrNumber(body.received_amount, false)) : existing.received_amount;
    const contracted = body.contracted_amount !== undefined ? roundCurrency(parseBrNumber(body.contracted_amount, false)) : existing.contracted_amount;
    const pending = Math.max(0, roundCurrency(billed - received));
    const status = body.status || (received >= billed && billed > 0 ? 'RECEBIDO' : received > 0 ? 'PARCIAL' : 'PENDENTE');

    await db
      .prepare(
        `UPDATE financial_revenues SET
          pharmacy_id = ?, category = ?, description = ?, contracted_amount = ?, billed_amount = ?,
          received_amount = ?, pending_amount = ?, competence_date = ?, due_date = ?, received_date = ?,
          payment_method = ?, status = ?, notes = ?, updated_at = datetime('now')
         WHERE id = ?`
      )
      .bind(
        body.pharmacy_id !== undefined ? (body.pharmacy_id ? Number(body.pharmacy_id) : null) : existing.pharmacy_id,
        body.category || existing.category,
        String(body.description ?? existing.description).trim(),
        contracted,
        billed,
        received,
        pending,
        body.competence_date || existing.competence_date,
        body.due_date ?? existing.due_date,
        body.received_date ?? existing.received_date,
        body.payment_method || existing.payment_method,
        status,
        String(body.notes ?? existing.notes).trim(),
        revId
      )
      .run();

    await logFinancialAudit(db, currentUser, 'UPDATE_REVENUE', 'financial_revenues', revId, existing, body);
    return jsonResponse({ ok: true });
  }

  if (revIdMatch && method === 'DELETE') {
    if (currentUser.role !== 'admin') return jsonResponse({ error: 'Acesso negado.' }, 403);
    const revId = Number(revIdMatch[1]);
    const existing = await db.prepare('SELECT * FROM financial_revenues WHERE id = ?').bind(revId).first();
    await db.prepare('DELETE FROM financial_revenues WHERE id = ?').bind(revId).run();
    await logFinancialAudit(db, currentUser, 'DELETE_REVENUE', 'financial_revenues', revId, existing, {});
    return jsonResponse({ ok: true });
  }

  if (path === '/api/financial/expenses' && method === 'POST') {
    if (currentUser.role !== 'admin') return jsonResponse({ error: 'Acesso negado.' }, 403);
    const description = String(body.description || '').trim();
    const amount = roundCurrency(parseBrNumber(body.amount, false));
    if (!description || amount <= 0) {
      return jsonResponse({ error: 'Informe a descrição e um valor válido para a despesa.' }, 400);
    }
    const nowParts = getBahiaDateTimeParts();

    const res = await db
      .prepare(
        `INSERT INTO financial_expenses (
          pharmacy_id, category, description, amount, expense_date, payment_method, status, notes
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        body.pharmacy_id ? Number(body.pharmacy_id) : null,
        body.category || 'OUTRAS',
        description,
        amount,
        body.expense_date || nowParts.isoDate,
        body.payment_method || 'PIX',
        body.status || 'PAGO',
        String(body.notes || '').trim()
      )
      .run();

    await logFinancialAudit(db, currentUser, 'CREATE_EXPENSE', 'financial_expenses', res.meta.last_row_id, {}, body);
    return jsonResponse({ ok: true, id: res.meta.last_row_id }, 201);
  }

  const expIdMatch = path.match(/^\/api\/financial\/expenses\/(\d+)$/);
  if (expIdMatch && method === 'PUT') {
    if (currentUser.role !== 'admin') return jsonResponse({ error: 'Acesso negado.' }, 403);
    const expId = Number(expIdMatch[1]);
    const existing = await db.prepare('SELECT * FROM financial_expenses WHERE id = ?').bind(expId).first();
    if (!existing) return jsonResponse({ error: 'Despesa não encontrada.' }, 404);

    const amount = body.amount !== undefined ? roundCurrency(parseBrNumber(body.amount, false)) : existing.amount;
    await db
      .prepare(
        `UPDATE financial_expenses SET
          pharmacy_id = ?, category = ?, description = ?, amount = ?,
          expense_date = ?, payment_method = ?, status = ?, notes = ?, updated_at = datetime('now')
         WHERE id = ?`
      )
      .bind(
        body.pharmacy_id !== undefined ? (body.pharmacy_id ? Number(body.pharmacy_id) : null) : existing.pharmacy_id,
        body.category || existing.category,
        String(body.description ?? existing.description).trim(),
        amount,
        body.expense_date || existing.expense_date,
        body.payment_method || existing.payment_method,
        body.status || existing.status,
        String(body.notes ?? existing.notes).trim(),
        expId
      )
      .run();

    await logFinancialAudit(db, currentUser, 'UPDATE_EXPENSE', 'financial_expenses', expId, existing, body);
    return jsonResponse({ ok: true });
  }

  if (expIdMatch && method === 'DELETE') {
    if (currentUser.role !== 'admin') return jsonResponse({ error: 'Acesso negado.' }, 403);
    const expId = Number(expIdMatch[1]);
    const existing = await db.prepare('SELECT * FROM financial_expenses WHERE id = ?').bind(expId).first();
    await db.prepare('DELETE FROM financial_expenses WHERE id = ?').bind(expId).run();
    await logFinancialAudit(db, currentUser, 'DELETE_EXPENSE', 'financial_expenses', expId, existing, {});
    return jsonResponse({ ok: true });
  }

  // FECHAMENTO FINANCEIRO POR FARMÁCIA (Seção 17)
  // ---------------------------------------------------------------------------
  // EXPORTAÇÃO REAL (CSV e PDF gerados no servidor) DE FECHAMENTOS
  // ---------------------------------------------------------------------------
  const closingExportMatch = path.match(/^\/api\/closings\/(\d+)\/export\/(csv|pdf)$/);
  if (closingExportMatch && method === 'GET') {
    const closingId = Number(closingExportMatch[1]);
    const format = closingExportMatch[2];

    const closing = await db
      .prepare(
        `SELECT fc.*, p.trade_name AS pharmacy_name, p.document AS pharmacy_document
         FROM financial_closings fc
         JOIN pharmacies p ON p.id = fc.pharmacy_id
         WHERE fc.id = ?`
      )
      .bind(closingId)
      .first();

    if (!closing) return jsonResponse({ error: 'Fechamento não encontrado.' }, 404);
    if (currentUser.role === 'pharmacy' && Number(closing.pharmacy_id) !== Number(currentUser.pharmacy_id)) {
      return jsonResponse({ error: 'Acesso negado.' }, 403);
    }

    const deliveriesRes = await db
      .prepare('SELECT * FROM deliveries WHERE closing_id = ? ORDER BY created_at ASC')
      .bind(closingId)
      .all();
    const deliveries = deliveriesRes.results || [];

    const paymentsRes = await db
      .prepare('SELECT * FROM closing_payments WHERE closing_id = ? ORDER BY payment_date ASC')
      .bind(closingId)
      .all();
    const payments = paymentsRes.results || [];

    if (format === 'csv') {
      const header = [
        'Pedido',
        'Data/Hora',
        'Cliente',
        'Endereco',
        'Bairro',
        'Modalidade',
        'Distancia cobrada (km)',
        'Valor entrega (R$)',
        'Valor mercadoria (R$)',
        'Status'
      ];
      const rows = deliveries.map((d) => [
        d.order_code,
        d.created_at,
        d.customer_name,
        `${d.street}, ${d.address_number}`,
        d.neighborhood,
        d.billing_mode,
        Number(d.billed_distance_km || 0).toFixed(2).replace('.', ','),
        Number(d.final_delivery_fee || 0).toFixed(2).replace('.', ','),
        Number(d.merchandise_value || 0).toFixed(2).replace('.', ','),
        d.status
      ]);
      const summary = [
        [],
        ['Fechamento', closing.closing_code],
        ['Farmacia', closing.pharmacy_name],
        ['Periodo', `${closing.period_start} a ${closing.period_end}`],
        ['Modalidade', closing.billing_mode],
        ['Entregas concluidas', String(closing.completed_deliveries_count)],
        ['Canceladas', String(closing.cancelled_deliveries_count)],
        ['Distancia total (km)', Number(closing.total_distance_km || 0).toFixed(2).replace('.', ',')],
        ['Valor total (R$)', Number(closing.total_amount || 0).toFixed(2).replace('.', ',')],
        ['Recebido (R$)', Number(closing.amount_paid || 0).toFixed(2).replace('.', ',')],
        ['Saldo (R$)', Number(closing.balance_due || 0).toFixed(2).replace('.', ',')],
        ['Vencimento', closing.due_date],
        ['Situacao', closing.status]
      ];
      const csv = buildCsv(header, [...rows, ...summary]);
      return fileResponse(csv, {
        contentType: 'text/csv; charset=utf-8',
        filename: `fechamento-${closing.closing_code.replace('#', '')}.csv`
      });
    }

    const pdf = buildPdf({
      brand: 'CR JORNADA ENTREGAS · Itanhem-BA',
      title: `Demonstrativo de fechamento ${closing.closing_code}`,
      subtitle: `${closing.pharmacy_name} · ${closing.period_start} a ${closing.period_end} · ${closing.billing_mode}`,
      meta: [
        { label: 'Entregas concluidas', value: String(closing.completed_deliveries_count) },
        { label: 'Entregas canceladas', value: String(closing.cancelled_deliveries_count) },
        {
          label: 'Distancia total cobrada',
          value: `${Number(closing.total_distance_km || 0).toFixed(2).replace('.', ',')} km`
        },
        { label: 'Valor total', value: formatBrCurrency(closing.total_amount) },
        { label: 'Recebido', value: formatBrCurrency(closing.amount_paid) },
        { label: 'Saldo em aberto', value: formatBrCurrency(closing.balance_due) },
        { label: 'Vencimento', value: closing.due_date },
        { label: 'Situacao', value: closing.status }
      ],
      tables: [
        {
          title: 'Entregas do periodo',
          header: ['Pedido', 'Data', 'Cliente', 'Bairro', 'Km', 'Entrega', 'Status'],
          widths: [58, 72, 120, 78, 42, 62, 80],
          rows: deliveries.map((d) => [
            d.order_code,
            String(d.created_at || '').slice(0, 16),
            d.customer_name,
            d.neighborhood || '',
            Number(d.billed_distance_km || 0).toFixed(2).replace('.', ','),
            formatBrCurrency(d.final_delivery_fee),
            d.status
          ])
        },
        {
          title: 'Pagamentos registrados',
          header: ['Data', 'Metodo', 'Valor'],
          widths: [90, 140, 90],
          rows: payments.map((pay) => [
            pay.payment_date,
            pay.payment_method,
            formatBrCurrency(pay.amount)
          ])
        }
      ],
      footer: [
        'O valor da mercadoria e apenas informativo: nao integra a receita de entrega.',
        'Documento gerado automaticamente pelo CR Jornada Entregas.'
      ]
    });

    return fileResponse(pdf, {
      contentType: 'application/pdf',
      filename: `fechamento-${closing.closing_code.replace('#', '')}.pdf`
    });
  }

  // Recibo de pagamento (PDF real gerado no servidor)
  const receiptMatch = path.match(/^\/api\/payments\/(\d+)\/receipt\.pdf$/);
  if (receiptMatch && method === 'GET') {
    const payment = await db
      .prepare(
        `SELECT pay.*, fc.closing_code, fc.period_start, fc.period_end, fc.total_amount, fc.billing_mode,
                p.trade_name AS pharmacy_name, p.document AS pharmacy_document
         FROM closing_payments pay
         JOIN financial_closings fc ON fc.id = pay.closing_id
         JOIN pharmacies p ON p.id = pay.pharmacy_id
         WHERE pay.id = ?`
      )
      .bind(Number(receiptMatch[1]))
      .first();

    if (!payment) return jsonResponse({ error: 'Pagamento não encontrado.' }, 404);
    if (currentUser.role === 'pharmacy' && Number(payment.pharmacy_id) !== Number(currentUser.pharmacy_id)) {
      return jsonResponse({ error: 'Acesso negado.' }, 403);
    }

    const pdf = buildPdf({
      brand: 'CR JORNADA ENTREGAS · Itanhem-BA',
      title: `Recibo de pagamento nº ${String(payment.id).padStart(5, '0')}`,
      subtitle: `Referente ao fechamento ${payment.closing_code}`,
      meta: [
        { label: 'Pagador', value: payment.pharmacy_name },
        { label: 'Documento', value: payment.pharmacy_document || 'nao informado' },
        { label: 'Periodo do fechamento', value: `${payment.period_start} a ${payment.period_end}` },
        { label: 'Modalidade', value: payment.billing_mode },
        { label: 'Valor do fechamento', value: formatBrCurrency(payment.total_amount) },
        { label: 'Valor pago', value: formatBrCurrency(payment.amount) },
        { label: 'Data do pagamento', value: payment.payment_date },
        { label: 'Forma de pagamento', value: payment.payment_method }
      ],
      tables: [
        {
          title: 'Observacoes',
          header: ['Descricao'],
          widths: [480],
          rows: [[payment.notes || 'Servico de entregas terceirizadas no periodo informado.']]
        }
      ],
      footer: [
        'Recibo gerado eletronicamente pelo CR Jornada Entregas.',
        'O valor da mercadoria transportada nao integra este recibo: aqui consta apenas o servico de entrega.'
      ]
    });

    return fileResponse(pdf, {
      contentType: 'application/pdf',
      filename: `recibo-${String(payment.id).padStart(5, '0')}.pdf`
    });
  }

  // Relatório consolidado em PDF (admin)
  if (path === '/api/reports/export-pdf' && method === 'GET') {
    if (currentUser.role !== 'admin') return jsonResponse({ error: 'Acesso negado.' }, 403);
    const period = url.searchParams.get('period') || 'mes';
    const range = resolvePeriodRange(period, url.searchParams.get('startDate'), url.searchParams.get('endDate'));
    const summary = await buildFinancialAndProfitabilitySummary(db, {
      startDate: range.startDate,
      endDate: range.endDate,
      pharmacyId: url.searchParams.get('pharmacyId') ? Number(url.searchParams.get('pharmacyId')) : null
    });

    const deliveriesRes = await db
      .prepare(
        `SELECT d.*, p.trade_name AS pharmacy_name
         FROM deliveries d JOIN pharmacies p ON p.id = d.pharmacy_id
         WHERE substr(d.created_at, 1, 10) >= ? AND substr(d.created_at, 1, 10) <= ?
         ORDER BY d.created_at ASC`
      )
      .bind(range.startDate, range.endDate)
      .all();
    const deliveries = deliveriesRes.results || [];

    const pdf = buildPdf({
      brand: 'CR JORNADA ENTREGAS · Itanhem-BA',
      title: 'Relatorio operacional e financeiro',
      subtitle: `Periodo de ${range.startDate} a ${range.endDate}`,
      meta: [
        { label: 'Entregas registradas', value: String(deliveries.length) },
        { label: 'Receita de entregas', value: formatBrCurrency(summary.total_revenue || 0) },
        { label: 'Despesas registradas', value: formatBrCurrency(summary.total_expenses || 0) },
        { label: 'Lucro do periodo', value: formatBrCurrency(summary.net_profit || 0) }
      ],
      tables: [
        {
          title: 'Por farmacia',
          header: ['Farmacia', 'Entregas', 'Km', 'Receita', 'Modo'],
          widths: [150, 60, 60, 90, 90],
          rows: (summary.pharmacy_profitability || []).map((p) => [
            p.trade_name,
            String(p.deliveries_count ?? p.total_deliveries ?? ''),
            Number(p.total_km ?? p.distance_km ?? 0).toFixed(2).replace('.', ','),
            formatBrCurrency(p.revenue ?? p.total_revenue ?? 0),
            p.billing_mode || ''
          ])
        },
        {
          title: 'Entregas do periodo',
          header: ['Pedido', 'Data', 'Farmacia', 'Km', 'Entrega', 'Status'],
          widths: [52, 72, 120, 40, 62, 82],
          rows: deliveries.map((d) => [
            d.order_code,
            String(d.created_at || '').slice(0, 16),
            d.pharmacy_name,
            Number(d.billed_distance_km || 0).toFixed(2).replace('.', ','),
            formatBrCurrency(d.final_delivery_fee),
            d.status
          ])
        }
      ],
      footer: ['Documento gerado automaticamente pelo CR Jornada Entregas.']
    });

    return fileResponse(pdf, {
      contentType: 'application/pdf',
      filename: `relatorio-${range.startDate}-a-${range.endDate}.pdf`
    });
  }

  if (path === '/api/closings' && method === 'GET') {
    let sql = `
      SELECT fc.*, p.trade_name as pharmacy_name, p.whatsapp as pharmacy_whatsapp
      FROM financial_closings fc
      JOIN pharmacies p ON p.id = fc.pharmacy_id
      WHERE 1 = 1
    `;
    const params = [];
    if (currentUser.role === 'pharmacy') {
      sql += ' AND fc.pharmacy_id = ?';
      params.push(currentUser.pharmacy_id);
    } else if (url.searchParams.get('pharmacyId')) {
      sql += ' AND fc.pharmacy_id = ?';
      params.push(Number(url.searchParams.get('pharmacyId')));
    }
    sql += ' ORDER BY fc.created_at DESC';

    const closingsRes = await db.prepare(sql).bind(...params).all();
    const paymentsRes = await db
      .prepare('SELECT * FROM closing_payments ORDER BY payment_date DESC, id DESC')
      .all();

    const paymentsByClosing = {};
    for (const pay of paymentsRes.results || []) {
      if (!paymentsByClosing[pay.closing_id]) paymentsByClosing[pay.closing_id] = [];
      paymentsByClosing[pay.closing_id].push(pay);
    }

    const list = (closingsRes.results || []).map((c) => ({
      ...c,
      payments: paymentsByClosing[c.id] || []
    }));

    return jsonResponse({ closings: list });
  }

  if (path === '/api/closings/generate' && method === 'POST') {
    if (currentUser.role !== 'admin') {
      return jsonResponse({ error: 'Somente o administrador pode gerar fechamentos financeiros.' }, 403);
    }

    const pharmacyId = Number(body.pharmacy_id);
    const periodStart = String(body.period_start || '').trim();
    const periodEnd = String(body.period_end || '').trim();
    if (!pharmacyId || !periodStart || !periodEnd) {
      return jsonResponse({ error: 'Informe a farmácia, a data inicial e a data final do fechamento.' }, 400);
    }

    const pharmacy = await db.prepare('SELECT * FROM pharmacies WHERE id = ?').bind(pharmacyId).first();
    if (!pharmacy) return jsonResponse({ error: 'Farmácia não encontrada.' }, 404);

    // Seção 17: Impedir que uma mesma entrega seja incluída em dois fechamentos financeiros (closing_id IS NULL)
    const eligibleDeliveriesRes = await db
      .prepare(
        `SELECT * FROM deliveries
         WHERE pharmacy_id = ?
           AND closing_id IS NULL
           AND substr(created_at, 1, 10) >= ?
           AND substr(created_at, 1, 10) <= ?
           AND status IN ('ENTREGUE', 'CANCELADA')`
      )
      .bind(pharmacyId, periodStart, periodEnd)
      .all();

    const eligibleDeliveries = eligibleDeliveriesRes.results || [];
    const completed = eligibleDeliveries.filter((d) => d.status === 'ENTREGUE');
    const cancelled = eligibleDeliveries.filter((d) => d.status === 'CANCELADA');

    if (eligibleDeliveries.length === 0 && pharmacy.billing_mode !== 'MONTHLY') {
      return jsonResponse(
        { error: 'Não há entregas concluídas (e ainda não fechadas) para esta farmácia no período informado.' },
        400
      );
    }

    // Para contratos mensais, verifica se já existe fechamento mensal para o mesmo ciclo
    if (pharmacy.billing_mode === 'MONTHLY') {
      const existingMonthly = await db
        .prepare(
          `SELECT id FROM financial_closings
           WHERE pharmacy_id = ? AND billing_mode = 'MONTHLY'
             AND substr(period_start, 1, 7) = ?`
        )
        .bind(pharmacyId, periodStart.slice(0, 7))
        .first();
      if (existingMonthly && eligibleDeliveries.length === 0) {
        return jsonResponse(
          { error: 'Já existe um fechamento do ciclo mensal gerado para esta competência.' },
          409
        );
      }
    }

    const totalDistanceKm = Number(
      completed.reduce((acc, d) => acc + (Number(d.billed_distance_km) || 0), 0).toFixed(2)
    );

    let totalAmount = 0;
    if (pharmacy.billing_mode === 'MONTHLY') {
      totalAmount = roundCurrency(pharmacy.monthly_fee);
    } else if (pharmacy.billing_mode === 'FIXED_PER_DELIVERY') {
      totalAmount = roundCurrency(completed.reduce((acc, d) => acc + (Number(d.final_delivery_fee) || 0), 0));
    } else {
      totalAmount = roundCurrency(completed.reduce((acc, d) => acc + (Number(d.final_delivery_fee) || 0), 0));
    }

    const maxClosingRow = await db.prepare('SELECT COALESCE(MAX(id), 0) as max_id FROM financial_closings').first();
    const closingCode = 'FECH-' + String((Number(maxClosingRow?.max_id) || 0) + 1).padStart(4, '0');
    const dueDate =
      body.due_date ||
      `${periodEnd.slice(0, 7)}-${String(Math.min(28, Math.max(1, Number(pharmacy.due_day) || 10))).padStart(2, '0')}`;

    const insertRes = await db
      .prepare(
        `INSERT INTO financial_closings (
          closing_code, pharmacy_id, billing_mode, billing_cycle, period_start, period_end,
          completed_deliveries_count, cancelled_deliveries_count, total_distance_km,
          total_amount, amount_paid, balance_due, due_date, status, notes, created_by_user_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 'PENDENTE', ?, ?)`
      )
      .bind(
        closingCode,
        pharmacyId,
        pharmacy.billing_mode,
        body.billing_cycle || pharmacy.billing_cycle || 'MENSAL',
        periodStart,
        periodEnd,
        completed.length,
        cancelled.length,
        totalDistanceKm,
        totalAmount,
        totalAmount,
        dueDate,
        String(body.notes || '').trim(),
        currentUser.id
      )
      .run();

    const closingId = insertRes.meta.last_row_id;

    // Vincula todas as entregas do período a este fechamento para impedir duplicidade futura!
    for (const deliv of eligibleDeliveries) {
      await db
        .prepare('UPDATE deliveries SET closing_id = ? WHERE id = ? AND closing_id IS NULL')
        .bind(closingId, deliv.id)
        .run();
    }

    const createdClosing = await db
      .prepare(
        `SELECT fc.*, p.trade_name as pharmacy_name
         FROM financial_closings fc
         JOIN pharmacies p ON p.id = fc.pharmacy_id
         WHERE fc.id = ?`
      )
      .bind(closingId)
      .first();

    await logFinancialAudit(db, currentUser, 'GENERATE_CLOSING', 'financial_closings', closingId, {}, createdClosing);

    return jsonResponse({ ok: true, closing: createdClosing }, 201);
  }

  // Registrar Pagamento Integral ou Parcial no Fechamento (Seção 17)
  const closingPayMatch = path.match(/^\/api\/closings\/(\d+)\/payments$/);
  if (closingPayMatch && method === 'POST') {
    if (currentUser.role !== 'admin') return jsonResponse({ error: 'Acesso negado.' }, 403);
    const closingId = Number(closingPayMatch[1]);
    const closing = await db.prepare('SELECT * FROM financial_closings WHERE id = ?').bind(closingId).first();
    if (!closing) return jsonResponse({ error: 'Fechamento não encontrado.' }, 404);

    const amount = roundCurrency(parseBrNumber(body.amount, false));
    if (amount <= 0) {
      return jsonResponse({ error: 'Informe um valor de pagamento maior que zero.' }, 400);
    }

    const nowParts = getBahiaDateTimeParts();
    const paymentDate = body.payment_date || nowParts.isoDate;
    const paymentMethod = body.payment_method || 'PIX';
    const notes = String(body.notes || '').trim();

    await db
      .prepare(
        `INSERT INTO closing_payments (closing_id, pharmacy_id, amount, payment_date, payment_method, notes, recorded_by_user_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(closingId, closing.pharmacy_id, amount, paymentDate, paymentMethod, notes, currentUser.id)
      .run();

    const newPaid = roundCurrency((Number(closing.amount_paid) || 0) + amount);
    const newBalance = Math.max(0, roundCurrency((Number(closing.total_amount) || 0) - newPaid));
    const newStatus = newBalance <= 0 ? 'PAGO' : 'PARCIAL';

    await db
      .prepare(
        `UPDATE financial_closings
         SET amount_paid = ?, balance_due = ?, status = ?, updated_at = datetime('now')
         WHERE id = ?`
      )
      .bind(newPaid, newBalance, newStatus, closingId)
      .run();

    const updatedClosing = await db
      .prepare(
        `SELECT fc.*, p.trade_name as pharmacy_name
         FROM financial_closings fc
         JOIN pharmacies p ON p.id = fc.pharmacy_id
         WHERE fc.id = ?`
      )
      .bind(closingId)
      .first();

    await logFinancialAudit(
      db,
      currentUser,
      'RECORD_CLOSING_PAYMENT',
      'financial_closings',
      closingId,
      closing,
      { amount_paid: newPaid, balance_due: newBalance, status: newStatus }
    );

    return jsonResponse({ ok: true, closing: updatedClosing });
  }

  // Enviar Demonstrativo de Fechamento à Farmácia pelo WhatsApp (Seção 17)
  const closingWhatsappMatch = path.match(/^\/api\/closings\/(\d+)\/send-whatsapp$/);
  if (closingWhatsappMatch && method === 'POST') {
    if (currentUser.role !== 'admin') return jsonResponse({ error: 'Acesso negado.' }, 403);
    const closingId = Number(closingWhatsappMatch[1]);
    const closing = await db
      .prepare(
        `SELECT fc.*, p.trade_name as pharmacy_name, p.whatsapp as pharmacy_whatsapp, p.phone as pharmacy_phone
         FROM financial_closings fc
         JOIN pharmacies p ON p.id = fc.pharmacy_id
         WHERE fc.id = ?`
      )
      .bind(closingId)
      .first();

    if (!closing) return jsonResponse({ error: 'Fechamento não encontrado.' }, 404);

    const targetNumber = body.recipient_number || closing.pharmacy_whatsapp || closing.pharmacy_phone;
    const messageBody =
      `📊 *DEMONSTRATIVO DE FECHAMENTO — CR JORNADA ENTREGAS*\n\n` +
      `🏥 *Farmácia:* ${closing.pharmacy_name}\n` +
      `🧾 *Código:* ${closing.closing_code}\n` +
      `📅 *Período:* ${closing.period_start.split('-').reverse().join('/')} a ${closing.period_end.split('-').reverse().join('/')}\n` +
      `📦 *Entregas concluídas:* ${closing.completed_deliveries_count}\n` +
      `❌ *Entregas canceladas:* ${closing.cancelled_deliveries_count}\n` +
      `🛣️ *Quilometragem total:* ${formatBrDecimal(closing.total_distance_km, 2)} km\n` +
      `💰 *Valor total:* ${formatBrCurrency(closing.total_amount)}\n` +
      `✅ *Valor recebido:* ${formatBrCurrency(closing.amount_paid)}\n` +
      `⏳ *Saldo pendente:* ${formatBrCurrency(closing.balance_due)}\n` +
      `📆 *Vencimento:* ${closing.due_date.split('-').reverse().join('/')}\n` +
      `📌 *Situação:* ${closing.status}`;

    const qRes = await enqueueWhatsAppNotification(db, {
      idempotencyKey: `CLOSING_WA_${closingId}_${Date.now()}`,
      notificationType: 'FECHAMENTO_FINANCEIRO',
      recipientNumber: targetNumber,
      messageBody
    });

    await db
      .prepare("UPDATE financial_closings SET whatsapp_sent_at = datetime('now') WHERE id = ?")
      .bind(closingId)
      .run();

    return jsonResponse({ ok: true, whatsapp_result: qRes });
  }

  // ===========================================================================
  // 8. MINHA MOTOCICLETA E MANUTENÇÃO (Seções 13, 14 e 15)
  // ===========================================================================
  if (path === '/api/motorcycle' && method === 'GET') {
    if (currentUser.role !== 'admin') return jsonResponse({ error: 'Acesso negado.' }, 403);
    const moto = await db.prepare('SELECT * FROM motorcycle_config WHERE id = 1').first();
    const odoLogs = await db
      .prepare('SELECT * FROM odometer_logs ORDER BY log_date DESC, id DESC LIMIT 60')
      .all();
    const maintLogs = await db
      .prepare('SELECT * FROM maintenance_logs ORDER BY maintenance_date DESC, id DESC LIMIT 60')
      .all();

    // Obtém estatísticas do mês atual para cálculo de receita/custo médio por entrega
    const monthRange = resolvePeriodRange('mes');
    const delivStats = await db
      .prepare(
        `SELECT COUNT(*) as completed_count,
                COALESCE(SUM(billed_distance_km), 0) as billed_km,
                COALESCE(SUM(final_delivery_fee), 0) as fees_sum
         FROM deliveries
         WHERE status = 'ENTREGUE'
           AND substr(created_at, 1, 10) >= ?
           AND substr(created_at, 1, 10) <= ?`
      )
      .bind(monthRange.startDate, monthRange.endDate)
      .first();

    const monthlyContractsRow = await db
      .prepare(
        "SELECT COALESCE(SUM(monthly_fee), 0) as monthly_sum FROM pharmacies WHERE is_active = 1 AND billing_mode = 'MONTHLY'"
      )
      .first();

    const odoMonthRow = await db
      .prepare(
        `SELECT COALESCE(SUM(distance_km), 0) as real_km
         FROM odometer_logs
         WHERE log_date >= ? AND log_date <= ?`
      )
      .bind(monthRange.startDate, monthRange.endDate)
      .first();

    const periodRevenue =
      (Number(delivStats?.fees_sum) || 0) + (Number(monthlyContractsRow?.monthly_sum) || 0);

    const metrics = calculateMotorcycleMetrics(moto, {
      completedDeliveries: Number(delivStats?.completed_count) || 0,
      periodRevenue,
      billedDistanceKm: Number(delivStats?.billed_km) || 0,
      realDistanceKm: Number(odoMonthRow?.real_km) || 0
    });

    const maintenanceStatus = calculateMaintenanceStatus(moto);

    return jsonResponse({
      config: moto,
      metrics,
      maintenance_status: maintenanceStatus,
      odometer_logs: odoLogs.results || [],
      maintenance_logs: maintLogs.results || []
    });
  }

  if (path === '/api/motorcycle' && method === 'PUT') {
    if (currentUser.role !== 'admin') return jsonResponse({ error: 'Acesso negado.' }, 403);
    const existing = await db.prepare('SELECT * FROM motorcycle_config WHERE id = 1').first();

    const fuelPrice =
      body.fuel_price_per_liter !== undefined
        ? (parseBrNumber(body.fuel_price_per_liter, true) ?? 0)
        : existing.fuel_price_per_liter;
    const avgConsumption =
      body.avg_consumption_kml !== undefined
        ? (parseBrNumber(body.avg_consumption_kml, true) ?? 0)
        : existing.avg_consumption_kml;
    const avgDailyKm =
      body.avg_daily_km !== undefined
        ? (parseBrNumber(body.avg_daily_km, true) ?? 0)
        : existing.avg_daily_km;
    const currentOdo =
      body.current_odometer_km !== undefined
        ? (parseBrNumber(body.current_odometer_km, true) ?? 0)
        : existing.current_odometer_km;
    const workDays =
      body.work_days_per_week !== undefined
        ? Math.min(7, Math.max(0, parseInt(body.work_days_per_week, 10) || 0))
        : existing.work_days_per_week;

    const oilPrice =
      body.oil_price_per_liter !== undefined
        ? (parseBrNumber(body.oil_price_per_liter, true) ?? 0)
        : existing.oil_price_per_liter;
    const oilLiters =
      body.oil_liters_per_change !== undefined
        ? (parseBrNumber(body.oil_liters_per_change, true) ?? 0)
        : existing.oil_liters_per_change;
    const oilLabor =
      body.oil_labor_cost !== undefined
        ? (parseBrNumber(body.oil_labor_cost, true) ?? 0)
        : existing.oil_labor_cost;

    const explicitOilTotal =
      body.oil_total_cost !== undefined && body.oil_total_cost !== ''
        ? parseBrNumber(body.oil_total_cost, true)
        : roundCurrency(oilPrice * oilLiters + oilLabor);

    const oilInterval =
      body.oil_change_interval_km !== undefined
        ? (parseBrNumber(body.oil_change_interval_km, true) ?? 0)
        : existing.oil_change_interval_km;
    const lastOilKm =
      body.last_oil_change_km !== undefined
        ? (parseBrNumber(body.last_oil_change_km, true) ?? 0)
        : existing.last_oil_change_km;

    const frontTireCost =
      body.front_tire_cost !== undefined
        ? (parseBrNumber(body.front_tire_cost, true) ?? 0)
        : existing.front_tire_cost;
    const frontTireLife =
      body.front_tire_lifespan_km !== undefined
        ? (parseBrNumber(body.front_tire_lifespan_km, true) ?? 0)
        : existing.front_tire_lifespan_km;
    const lastFrontTireKm =
      body.last_front_tire_change_km !== undefined
        ? (parseBrNumber(body.last_front_tire_change_km, true) ?? existing.last_front_tire_change_km)
        : existing.last_front_tire_change_km;

    const rearTireCost =
      body.rear_tire_cost !== undefined
        ? (parseBrNumber(body.rear_tire_cost, true) ?? 0)
        : existing.rear_tire_cost;
    const rearTireLife =
      body.rear_tire_lifespan_km !== undefined
        ? (parseBrNumber(body.rear_tire_lifespan_km, true) ?? 0)
        : existing.rear_tire_lifespan_km;
    const lastRearTireKm =
      body.last_rear_tire_change_km !== undefined
        ? (parseBrNumber(body.last_rear_tire_change_km, true) ?? existing.last_rear_tire_change_km)
        : existing.last_rear_tire_change_km;

    const drivetrainCost =
      body.drivetrain_cost !== undefined
        ? (parseBrNumber(body.drivetrain_cost, true) ?? 0)
        : existing.drivetrain_cost;
    const drivetrainLife =
      body.drivetrain_lifespan_km !== undefined
        ? (parseBrNumber(body.drivetrain_lifespan_km, true) ?? 0)
        : existing.drivetrain_lifespan_km;
    const lastDrivetrainKm =
      body.last_drivetrain_change_km !== undefined
        ? (parseBrNumber(body.last_drivetrain_change_km, true) ?? existing.last_drivetrain_change_km)
        : existing.last_drivetrain_change_km;

    const otherMaintCost =
      body.other_maintenance_cost !== undefined
        ? (parseBrNumber(body.other_maintenance_cost, true) ?? 0)
        : existing.other_maintenance_cost;
    const otherMaintInterval =
      body.other_maintenance_interval_km !== undefined
        ? (parseBrNumber(body.other_maintenance_interval_km, true) ?? 0)
        : existing.other_maintenance_interval_km;

    const alertKmBefore =
      body.maintenance_alert_km_before !== undefined
        ? (parseBrNumber(body.maintenance_alert_km_before, true) ?? 100)
        : existing.maintenance_alert_km_before;

    await db
      .prepare(
        `UPDATE motorcycle_config SET
          model = ?, license_plate = ?, fuel_type = ?, fuel_price_per_liter = ?,
          avg_consumption_kml = ?, avg_daily_km = ?, current_odometer_km = ?,
          work_days_per_week = ?, work_days_json = ?,
          oil_price_per_liter = ?, oil_liters_per_change = ?, oil_labor_cost = ?,
          oil_total_cost = ?, oil_change_interval_km = ?, last_oil_change_km = ?,
          front_tire_cost = ?, front_tire_lifespan_km = ?, last_front_tire_change_km = ?,
          rear_tire_cost = ?, rear_tire_lifespan_km = ?, last_rear_tire_change_km = ?,
          drivetrain_cost = ?, drivetrain_lifespan_km = ?, last_drivetrain_change_km = ?,
          other_maintenance_cost = ?, other_maintenance_interval_km = ?,
          maintenance_alert_km_before = ?, whatsapp_alerts_enabled = ?,
          cost_allocation_criterion = ?, updated_at = datetime('now')
         WHERE id = 1`
      )
      .bind(
        String(body.model ?? existing.model).trim(),
        String(body.license_plate ?? existing.license_plate).trim(),
        String(body.fuel_type ?? existing.fuel_type).trim(),
        fuelPrice,
        avgConsumption,
        avgDailyKm,
        currentOdo,
        workDays,
        body.work_days_json ? JSON.stringify(body.work_days_json) : existing.work_days_json,
        oilPrice,
        oilLiters,
        oilLabor,
        explicitOilTotal ?? 0,
        oilInterval,
        lastOilKm,
        frontTireCost,
        frontTireLife,
        lastFrontTireKm,
        rearTireCost,
        rearTireLife,
        lastRearTireKm,
        drivetrainCost,
        drivetrainLife,
        lastDrivetrainKm,
        otherMaintCost,
        otherMaintInterval,
        alertKmBefore,
        body.whatsapp_alerts_enabled !== undefined ? (body.whatsapp_alerts_enabled ? 1 : 0) : existing.whatsapp_alerts_enabled,
        body.cost_allocation_criterion || existing.cost_allocation_criterion
      )
      .run();

    const alertCheck = await checkAndTriggerMaintenanceWhatsAppAlert(db);
    const updated = await db.prepare('SELECT * FROM motorcycle_config WHERE id = 1').first();
    const metrics = calculateMotorcycleMetrics(updated, {});
    const maintenanceStatus = calculateMaintenanceStatus(updated);

    return jsonResponse({
      ok: true,
      config: updated,
      metrics,
      maintenance_status: maintenanceStatus,
      alert_check: alertCheck
    });
  }

  // Registro diário de quilometragem e abastecimento (Seção 13)
  if (path === '/api/motorcycle/odometer-logs' && method === 'POST') {
    if (currentUser.role !== 'admin') return jsonResponse({ error: 'Acesso negado.' }, 403);
    const nowParts = getBahiaDateTimeParts();
    const logDate = body.log_date || nowParts.isoDate;
    const initialKm = parseBrNumber(body.initial_km, false);
    const finalKm = parseBrNumber(body.final_km, false);
    const explicitDist = parseBrNumber(body.distance_km, true);
    const distanceKm =
      explicitDist !== null && explicitDist > 0
        ? explicitDist
        : Math.max(0, finalKm - initialKm);
    const litersFueled = parseBrNumber(body.liters_fueled, false);
    const fuelCost = roundCurrency(parseBrNumber(body.fuel_cost, false));
    const pricePerLiter = litersFueled > 0 ? roundCurrency(fuelCost / litersFueled) : 0;
    const notes = String(body.notes || '').trim();

    const res = await db
      .prepare(
        `INSERT INTO odometer_logs (
          log_date, initial_km, final_km, distance_km, liters_fueled, fuel_cost, fuel_price_per_liter, notes, created_by_user_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(logDate, initialKm, finalKm, distanceKm, litersFueled, fuelCost, pricePerLiter, notes, currentUser.id)
      .run();

    // Atualiza quilometragem atual da motocicleta se finalKm for maior
    if (finalKm > 0) {
      await db
        .prepare(
          'UPDATE motorcycle_config SET current_odometer_km = MAX(current_odometer_km, ?), updated_at = datetime(\'now\') WHERE id = 1'
        )
        .bind(finalKm)
        .run();
    }

    // Se houve gasto real com combustível, registra como despesa real no financeiro (sem alterar retroativamente outras despesas)
    if (fuelCost > 0) {
      const expRes = await db
        .prepare(
          `INSERT INTO financial_expenses (category, description, amount, expense_date, payment_method, status, reference_type, reference_id, notes)
           VALUES ('COMBUSTIVEL', ?, ?, ?, 'PIX', 'PAGO', 'odometer_logs', ?, ?)`
        )
        .bind(
          `Abastecimento (${formatBrDecimal(litersFueled, 2)} L)`,
          fuelCost,
          logDate,
          res.meta.last_row_id,
          notes
        )
        .run();

      await db
        .prepare(
          `INSERT INTO fuel_logs (log_date, odometer_km, liters, total_cost, price_per_liter, notes, financial_expense_id)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(logDate, finalKm || initialKm, litersFueled, fuelCost, pricePerLiter, notes, expRes.meta.last_row_id)
        .run();
    }

    const alertCheck = await checkAndTriggerMaintenanceWhatsAppAlert(db);
    return jsonResponse({ ok: true, id: res.meta.last_row_id, alert_check: alertCheck }, 201);
  }

  // Registrar Troca de Óleo ou Outra Manutenção (Seção 15)
  if (path === '/api/maintenance/oil-change' && method === 'POST') {
    if (currentUser.role !== 'admin') return jsonResponse({ error: 'Acesso negado.' }, 403);
    const moto = await db.prepare('SELECT * FROM motorcycle_config WHERE id = 1').first();
    const nowParts = getBahiaDateTimeParts();

    const maintenanceDate = body.maintenance_date || nowParts.isoDate;
    const odometerKm = parseBrNumber(body.odometer_km, true) ?? moto.current_odometer_km;
    const oilUnitPrice = parseBrNumber(body.oil_unit_price, true) ?? moto.oil_price_per_liter;
    const oilLiters = parseBrNumber(body.oil_liters, true) ?? moto.oil_liters_per_change;
    const laborCost = parseBrNumber(body.labor_cost, true) ?? moto.oil_labor_cost;
    const totalCost = roundCurrency(oilUnitPrice * oilLiters + laborCost);
    const nextDueKm = odometerKm + (Number(moto.oil_change_interval_km) || 1000);
    const notes = String(body.notes || '').trim();

    let expenseId = null;
    if (totalCost > 0) {
      const expRes = await db
        .prepare(
          `INSERT INTO financial_expenses (category, description, amount, expense_date, payment_method, status, reference_type, notes)
           VALUES ('OLEO', ?, ?, ?, 'PIX', 'PAGO', 'maintenance_logs', ?)`
        )
        .bind(`Troca de óleo aos ${odometerKm} km`, totalCost, maintenanceDate, notes)
        .run();
      expenseId = expRes.meta.last_row_id;
    }

    const maintRes = await db
      .prepare(
        `INSERT INTO maintenance_logs (
          maintenance_type, maintenance_date, odometer_km, next_due_km,
          oil_unit_price, oil_liters, parts_cost, labor_cost, total_cost, notes, financial_expense_id
        ) VALUES ('TROCA_OLEO', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        maintenanceDate,
        odometerKm,
        nextDueKm,
        oilUnitPrice,
        oilLiters,
        roundCurrency(oilUnitPrice * oilLiters),
        laborCost,
        totalCost,
        notes,
        expenseId
      )
      .run();

    await db
      .prepare(
        `UPDATE motorcycle_config SET
          last_oil_change_km = ?,
          current_odometer_km = MAX(current_odometer_km, ?),
          oil_price_per_liter = ?,
          oil_liters_per_change = ?,
          oil_labor_cost = ?,
          oil_total_cost = ?,
          updated_at = datetime('now')
         WHERE id = 1`
      )
      .bind(odometerKm, odometerKm, oilUnitPrice, oilLiters, laborCost, totalCost)
      .run();

    const updatedMoto = await db.prepare('SELECT * FROM motorcycle_config WHERE id = 1').first();
    return jsonResponse(
      {
        ok: true,
        id: maintRes.meta.last_row_id,
        next_oil_change_km: nextDueKm,
        maintenance_status: calculateMaintenanceStatus(updatedMoto)
      },
      201
    );
  }

  if (path === '/api/maintenance/other' && method === 'POST') {
    if (currentUser.role !== 'admin') return jsonResponse({ error: 'Acesso negado.' }, 403);
    const moto = await db.prepare('SELECT * FROM motorcycle_config WHERE id = 1').first();
    const nowParts = getBahiaDateTimeParts();

    const maintType = body.maintenance_type || 'OUTRA';
    const maintenanceDate = body.maintenance_date || nowParts.isoDate;
    const odometerKm = parseBrNumber(body.odometer_km, true) ?? moto.current_odometer_km;
    const partsCost = roundCurrency(parseBrNumber(body.parts_cost, false));
    const laborCost = roundCurrency(parseBrNumber(body.labor_cost, false));
    const totalCost = roundCurrency(
      body.total_cost !== undefined ? parseBrNumber(body.total_cost, false) : partsCost + laborCost
    );
    const notes = String(body.notes || '').trim();

    let category = 'MANUTENCAO';
    let nextDueKm = 0;
    if (maintType === 'PNEU_DIANTEIRO') {
      category = 'PNEUS';
      nextDueKm = odometerKm + (Number(moto.front_tire_lifespan_km) || 18000);
      await db
        .prepare('UPDATE motorcycle_config SET last_front_tire_change_km = ?, current_odometer_km = MAX(current_odometer_km, ?) WHERE id = 1')
        .bind(odometerKm, odometerKm)
        .run();
    } else if (maintType === 'PNEU_TRASEIRO') {
      category = 'PNEUS';
      nextDueKm = odometerKm + (Number(moto.rear_tire_lifespan_km) || 14000);
      await db
        .prepare('UPDATE motorcycle_config SET last_rear_tire_change_km = ?, current_odometer_km = MAX(current_odometer_km, ?) WHERE id = 1')
        .bind(odometerKm, odometerKm)
        .run();
    } else if (maintType === 'KIT_RELACAO') {
      category = 'RELACAO';
      nextDueKm = odometerKm + (Number(moto.drivetrain_lifespan_km) || 20000);
      await db
        .prepare('UPDATE motorcycle_config SET last_drivetrain_change_km = ?, current_odometer_km = MAX(current_odometer_km, ?) WHERE id = 1')
        .bind(odometerKm, odometerKm)
        .run();
    }

    let expenseId = null;
    if (totalCost > 0) {
      const expRes = await db
        .prepare(
          `INSERT INTO financial_expenses (category, description, amount, expense_date, payment_method, status, reference_type, notes)
           VALUES (?, ?, ?, ?, 'PIX', 'PAGO', 'maintenance_logs', ?)`
        )
        .bind(category, `Manutenção (${maintType}) aos ${odometerKm} km`, totalCost, maintenanceDate, notes)
        .run();
      expenseId = expRes.meta.last_row_id;
    }

    const maintRes = await db
      .prepare(
        `INSERT INTO maintenance_logs (
          maintenance_type, maintenance_date, odometer_km, next_due_km, parts_cost, labor_cost, total_cost, notes, financial_expense_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(maintType, maintenanceDate, odometerKm, nextDueKm, partsCost, laborCost, totalCost, notes, expenseId)
      .run();

    const updatedMoto = await db.prepare('SELECT * FROM motorcycle_config WHERE id = 1').first();
    return jsonResponse(
      {
        ok: true,
        id: maintRes.meta.last_row_id,
        maintenance_status: calculateMaintenanceStatus(updatedMoto)
      },
      201
    );
  }

  // ===========================================================================
  // 9. INTEGRAÇÃO COMPLETA COM EVOLUTION API / WHATSAPP (Seções 10 e 11)
  // ===========================================================================
  if (path === '/api/whatsapp/status' && method === 'GET') {
    if (currentUser.role !== 'admin') return jsonResponse({ error: 'Acesso negado.' }, 403);
    const cfg = await db.prepare('SELECT * FROM api_configurations WHERE id = 1').first();

    let live = null;
    if (url.searchParams.get('refresh') === '1') {
      live = await getEvolutionStatus(db);
    }

    const queueRes = await db
      .prepare('SELECT * FROM notification_queue ORDER BY created_at DESC LIMIT 40')
      .all();
    const logsRes = await db
      .prepare('SELECT * FROM notification_logs ORDER BY created_at DESC LIMIT 40')
      .all();
    const summary = await getQueueSummary(db);
    const baseUrl = (String(cfg?.public_base_url || '').trim() || `${url.protocol}//${url.host}`).replace(/\/+$/, '');

    return jsonResponse({
      config: {
        evolution_api_url: cfg?.evolution_api_url || '',
        has_api_key: Boolean(cfg?.evolution_api_key && cfg.evolution_api_key.length > 4),
        masked_api_key: cfg?.evolution_api_key
          ? cfg.evolution_api_key.slice(0, 3) + '••••••••' + cfg.evolution_api_key.slice(-3)
          : '',
        evolution_instance_name: cfg?.evolution_instance_name || 'cr-jornada-entregas',
        admin_whatsapp_number: cfg?.admin_whatsapp_number || '',
        whatsapp_status: live?.status || cfg?.whatsapp_status || 'DESCONECTADO',
        whatsapp_connected_number: live?.connected_number || cfg?.whatsapp_connected_number || '',
        whatsapp_qr_code: cfg?.whatsapp_qr_code || '',
        whatsapp_qr_payload: String(cfg?.whatsapp_qr_payload||'').startsWith('pairing:')?'':cfg?.whatsapp_qr_payload || '',
        whatsapp_pairing_code: !['CONECTADO','NAO_CONFIGURADO'].includes(live?.status||cfg?.whatsapp_status)&&String(cfg?.whatsapp_qr_payload||'').startsWith('pairing:')?String(cfg.whatsapp_qr_payload).slice(8):'',
        whatsapp_qr_updated_at: cfg?.whatsapp_qr_updated_at || '',
        whatsapp_message_template: deliveryTemplate(cfg?.whatsapp_message_template),
        public_base_url: cfg?.public_base_url || '',
        webhook_url: cfg?.whatsapp_webhook_token ? `${baseUrl}/api/webhooks/evolution` : '',
        has_webhook_token: Boolean(cfg?.whatsapp_webhook_token)
      },
      connection: live,
      test_recipients: await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='couriers'").first() ? (await db.prepare("SELECT c.user_id,u.name,c.whatsapp FROM couriers c JOIN users u ON u.id=c.user_id WHERE u.is_active=1 AND c.whatsapp<>'' ORDER BY u.name").all()).results || [] : [],
      available_variables: [
        '{{farmacia}}',
        '{{pedido}}',
        '{{cliente}}',
        '{{endereco}}',
        '{{distancia}}',
        '{{valor_entrega}}',
        '{{valor_mercadoria}}',
        '{{pagamento}}',
        '{{horario}}',
        '{{link_entrega}}'
      ],
      queue_summary: summary,
      queue: queueRes.results || [],
      logs: logsRes.results || []
    });
  }

  if (path === '/api/whatsapp/connection-state' && method === 'GET') {
    if (currentUser.role !== 'admin') return jsonResponse({ error: 'Acesso negado.' }, 403);
    const live = await getEvolutionStatus(db);
    return jsonResponse(live, live.ok ? 200 : 200);
  }

  if (path === '/api/whatsapp/config' && method === 'PUT') {
    if (currentUser.role !== 'admin') return jsonResponse({ error: 'Acesso negado.' }, 403);
    const cfg = await db.prepare('SELECT * FROM api_configurations WHERE id = 1').first();

    const newApiKey =
      body.evolution_api_key !== undefined && !String(body.evolution_api_key).includes('••••')
        ? String(body.evolution_api_key).trim()
        : cfg.evolution_api_key;

    const instanceName = String(body.evolution_instance_name ?? cfg.evolution_instance_name).trim() ||
      'cr-jornada-entregas';
    if (!/^cr-jornada[a-z0-9-_]*$/i.test(instanceName)) {
      return jsonResponse(
        {
          error:
            'O nome da instância deve começar com "cr-jornada" (ex.: cr-jornada-entregas). Isso evita que o sistema acesse instâncias de outros sistemas.'
        },
        400
      );
    }

    // Token do webhook: gerado uma única vez e reutilizado (nunca exibido inteiro na API)
    const webhookToken =
      cfg?.whatsapp_webhook_token || generateSessionToken().replace(/[^a-zA-Z0-9]/g, '').slice(0, 32);

    await db
      .prepare(
        `UPDATE api_configurations SET
          evolution_api_url = ?,
          evolution_api_key = ?,
          evolution_instance_name = ?,
          admin_whatsapp_number = ?,
          whatsapp_message_template = ?,
          public_base_url = ?,
          whatsapp_webhook_token = ?,
          updated_at = datetime('now')
         WHERE id = 1`
      )
      .bind(
        String(body.evolution_api_url ?? cfg.evolution_api_url).trim().replace(/\/+$/, ''),
        newApiKey,
        instanceName,
        String(body.admin_whatsapp_number ?? cfg.admin_whatsapp_number).trim(),
        String(body.whatsapp_message_template ?? cfg.whatsapp_message_template).trim() || DEFAULT_WHATSAPP_TEMPLATE,
        String(body.public_base_url ?? cfg.public_base_url ?? '').trim().replace(/\/+$/, ''),
        webhookToken
      )
      .run();

    await logAudit(db, currentUser, 'UPDATE_WHATSAPP_CONFIG', 'api_configurations', 1, {}, clientIp);
    return jsonResponse({ ok: true, webhook_token_created: !cfg?.whatsapp_webhook_token });
  }

  if ((path === '/api/whatsapp/connect' || path === '/api/whatsapp/reconnect') && method === 'POST') {
    if (currentUser.role !== 'admin') return jsonResponse({ error: 'Acesso negado.' }, 403);
    const res = await connectEvolutionInstance(db,{method:body?.method??'qr',number:body?.number??''});
    await logAudit(db, currentUser, 'WHATSAPP_CONNECT', 'api_configurations', 1, { status: res.status }, clientIp);
    return jsonResponse(res, res.ok ? 200 : res.invalid?400:502);
  }

  if (path === '/api/whatsapp/disconnect' && method === 'POST') {
    if (currentUser.role !== 'admin') return jsonResponse({ error: 'Acesso negado.' }, 403);
    const res = await disconnectEvolutionInstance(db);
    await logAudit(db, currentUser, 'WHATSAPP_DISCONNECT', 'api_configurations', 1, { ok: res.ok }, clientIp);
    return jsonResponse(res, res.ok ? 200 : 502);
  }

  if (path === '/api/whatsapp/restart' && method === 'POST') {
    if (currentUser.role !== 'admin') return jsonResponse({ error: 'Acesso negado.' }, 403);
    const res = await restartEvolutionInstance(db);
    await logAudit(db, currentUser, 'WHATSAPP_RESTART', 'api_configurations', 1, { ok: res.ok }, clientIp);
    return jsonResponse(res, res.ok ? 200 : 502);
  }

  if (path === '/api/whatsapp/test-send' && method === 'POST') {
    if (currentUser.role !== 'admin') return jsonResponse({ error: 'Acesso negado.' }, 403);
    const cfg = await db.prepare('SELECT * FROM api_configurations WHERE id = 1').first();
    let recipient = body.recipient_number || cfg?.admin_whatsapp_number || '';
    if(body.courier_id !== undefined){
      if(!Number.isSafeInteger(body.courier_id)||body.courier_id<=0)return jsonResponse({error:'Selecione um entregador válido.'},400);
      const available=await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='couriers'").first();
      const target=available?await db.prepare("SELECT c.whatsapp FROM couriers c JOIN users u ON u.id=c.user_id WHERE c.user_id=? AND u.is_active=1").bind(body.courier_id).first():null;
      if(!target?.whatsapp)return jsonResponse({error:'Entregador ativo com WhatsApp não encontrado.'},404);
      recipient=target.whatsapp;
    }
    if (!recipient) {
      return jsonResponse({ error: 'Selecione um entregador para enviar o teste.' }, 400);
    }

    const sampleMsg = formatDeliveryWhatsAppMessage({
      template: cfg?.whatsapp_message_template || DEFAULT_WHATSAPP_TEMPLATE,
      pharmacyName: 'Farmácia Exemplo',
      orderCode: '#00125',
      customerName: 'Cliente de Teste',
      addressText: 'Rua das Flores, 123 - Centro',
      distanceKm: 2.4,
      billingMode: 'PER_KM',
      deliveryFee: 7.2,
      merchandiseValue: 89.9,
      paymentMethod: 'PIX',
      createdAtTime: getBahiaDateTimeParts().timeHM,
      deliveryLink: `${url.protocol}//${url.host}/`
    });

    const qRes = await enqueueWhatsAppNotification(db, {
      idempotencyKey: `TEST_MSG_${Date.now()}`,
      notificationType: 'TESTE',
      recipientNumber: recipient,
      messageBody: sampleMsg
    });

    return jsonResponse({
      ok: Boolean(qRes.dispatch?.ok),
      result: qRes,
      preview_message: sampleMsg,
      note: qRes.dispatch?.ok
        ? 'A Evolution API aceitou a mensagem (status SENT). A confirmação de entrega chega pelo webhook.'
        : 'A mensagem ficou na fila persistente e será reenviada automaticamente.'
    });
  }

  if (path === '/api/whatsapp/process-queue' && method === 'POST') {
    if (currentUser.role !== 'admin') return jsonResponse({ error: 'Acesso negado.' }, 403);
    const res = await processNotificationQueue(db, { force: Boolean(body.force) });
    return jsonResponse({ ok: true, ...res });
  }

  const queueRetryMatch = path.match(/^\/api\/whatsapp\/queue\/(\d+)\/retry$/);
  if (queueRetryMatch && method === 'POST') {
    if (currentUser.role !== 'admin') return jsonResponse({ error: 'Acesso negado.' }, 403);
    const res = await retryQueueItem(db, Number(queueRetryMatch[1]));
    await logAudit(db, currentUser, 'WHATSAPP_QUEUE_RETRY', 'notification_queue', queueRetryMatch[1], {}, clientIp);
    return jsonResponse(res, res.ok ? 200 : 502);
  }

  // ===========================================================================
  // 9-B. WEB PUSH (VAPID) — DISPOSITIVOS, TESTE E HISTÓRICO (Seção 12)
  // ===========================================================================
  if (path === '/api/push/config' && method === 'GET') {
    const cfg = await db.prepare('SELECT * FROM api_configurations WHERE id = 1').first();
    const mySubs = await db
      .prepare('SELECT id, device_label, user_agent, created_at, last_success_at FROM push_subscriptions WHERE user_id = ? AND is_active = 1')
      .bind(currentUser.id)
      .all();

    return jsonResponse({
      enabled: Boolean(cfg?.push_enabled),
      public_key: cfg?.vapid_public_key || '',
      has_keys: Boolean(cfg?.vapid_public_key && cfg.vapid_private_key),
      subject: cfg?.vapid_subject || '',
      my_devices: mySubs.results || [],
      is_admin: currentUser.role === 'admin'
    });
  }

  if (path === '/api/push/subscribe' && method === 'POST') {
    const sub = body.subscription || {};
    const endpoint = String(sub.endpoint || '').trim();
    const keys = sub.keys || {};
    if (!endpoint || !keys.p256dh || !keys.auth) {
      return jsonResponse({ error: 'Inscrição de push inválida (endpoint/keys ausentes).' }, 400);
    }

    const existing = await db
      .prepare('SELECT * FROM push_subscriptions WHERE endpoint = ?')
      .bind(endpoint)
      .first();

    if (existing) {
      await db
        .prepare(
          `UPDATE push_subscriptions
           SET user_id = ?, role = ?, pharmacy_id = ?, p256dh = ?, auth = ?, user_agent = ?,
               device_label = ?, is_active = 1, failure_count = 0, last_error = '', updated_at = datetime('now')
           WHERE id = ?`
        )
        .bind(
          currentUser.id,
          currentUser.role,
          currentUser.pharmacy_id || null,
          String(keys.p256dh),
          String(keys.auth),
          String(body.user_agent || existing.user_agent || '').slice(0, 250),
          String(body.device_label || existing.device_label || 'Dispositivo').slice(0, 80),
          existing.id
        )
        .run();
      return jsonResponse({ ok: true, updated: true, subscription_id: existing.id });
    }

    const res = await db
      .prepare(
        `INSERT INTO push_subscriptions (user_id, role, pharmacy_id, endpoint, p256dh, auth, user_agent, device_label)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        currentUser.id,
        currentUser.role,
        currentUser.pharmacy_id || null,
        endpoint,
        String(keys.p256dh),
        String(keys.auth),
        String(body.user_agent || '').slice(0, 250),
        String(body.device_label || 'Dispositivo').slice(0, 80)
      )
      .run();

    return jsonResponse({ ok: true, created: true, subscription_id: res.meta.last_row_id }, 201);
  }

  if (path === '/api/push/unsubscribe' && method === 'POST') {
    const endpoint = String(body.endpoint || '').trim();
    if (!endpoint) return jsonResponse({ error: 'Informe o endpoint da inscrição.' }, 400);

    const sub = await db.prepare('SELECT * FROM push_subscriptions WHERE endpoint = ?').bind(endpoint).first();
    if (!sub) return jsonResponse({ ok: true, not_found: true });
    if (Number(sub.user_id) !== Number(currentUser.id) && currentUser.role !== 'admin') {
      return jsonResponse({ error: 'Acesso negado.' }, 403);
    }

    await db
      .prepare("UPDATE push_subscriptions SET is_active = 0, updated_at = datetime('now') WHERE id = ?")
      .bind(sub.id)
      .run();
    return jsonResponse({ ok: true, disabled: true });
  }

  if (path === '/api/push/test' && method === 'POST') {
    const cfg = await db.prepare('SELECT * FROM api_configurations WHERE id = 1').first();
    if (!cfg?.vapid_public_key || !cfg?.vapid_private_key) {
      return jsonResponse({ error: 'Chaves VAPID não configuradas. Gere as chaves no painel administrativo.' }, 400);
    }
    const res = await sendPushToAudience(db, {
      audience: { userId: currentUser.id },
      notificationType: 'TESTE_PUSH',
      payload: {
        title: '🔔 Teste de notificação CR Jornada',
        body: 'Se você recebeu esta mensagem, o Web Push está funcionando neste dispositivo.',
        url: ({admin:'/admin',courier:'/entregador',pharmacy:'/empresa',private_client:'/cliente'})[currentUser.role]||'/',
        tag: 'push-test',
        urgency: 'high'
      }
    });
    return jsonResponse({
      ok: res.sent > 0,
      ...res,
      note:
        res.skipped ? 'Serviço Push desativado no servidor.'
          : res.total_subscriptions === 0
          ? 'Nenhum dispositivo inscrito para este usuário. Ative as notificações neste dispositivo primeiro.'
          : res.sent > 0 ? 'Envio aceito pelo provedor Push. Confira o aparelho.'
          : 'Falha no envio Push: '+(res.errors||[]).map(e=>(e.status?'HTTP '+e.status+': ':'')+e.error).join('; ').slice(0,450)
    });
  }

  if (path === '/api/push/history' && method === 'GET') {
    if (currentUser.role !== 'admin') return jsonResponse({ error: 'Acesso negado.' }, 403);
    const logs = await db
      .prepare(
        `SELECT l.*, s.device_label, s.role AS device_role
         FROM push_delivery_logs l
         LEFT JOIN push_subscriptions s ON s.id = l.subscription_id
         ORDER BY l.created_at DESC LIMIT 60`
      )
      .all();
    const subs = await db
      .prepare('SELECT id, user_id, role, pharmacy_id, device_label, is_active, failure_count, last_error, last_success_at, created_at FROM push_subscriptions ORDER BY created_at DESC LIMIT 60')
      .all();
    return jsonResponse({ logs: logs.results || [], subscriptions: subs.results || [] });
  }

  if (path === '/api/push/vapid/regenerate' && method === 'POST') {
    if (currentUser.role !== 'admin') return jsonResponse({ error: 'Acesso negado.' }, 403);
    if (body.confirm !== true) {
      return jsonResponse(
        {
          error:
            'Confirmação obrigatória: regenerar as chaves VAPID invalida todas as inscrições atuais (os dispositivos precisarão reativar as notificações). Envie {"confirm": true}.'
        },
        400
      );
    }
    const keys = await generateVapidKeys(String(body.subject || 'mailto:admin@crjornadaentregas.app'));
    await db
      .prepare(
        `UPDATE api_configurations SET vapid_public_key = ?, vapid_private_key = ?, vapid_subject = ?,
          push_enabled = 1, updated_at = datetime('now') WHERE id = 1`
      )
      .bind(keys.public_key, keys.private_key, keys.subject)
      .run();
    await db.prepare('UPDATE push_subscriptions SET is_active = 0, updated_at = datetime(\'now\')').run();
    await logAudit(db, currentUser, 'REGENERATE_VAPID_KEYS', 'api_configurations', 1, {}, clientIp);
    return jsonResponse({ ok: true, public_key: keys.public_key });
  }

  if (path === '/api/push/toggle' && method === 'PUT') {
    if (currentUser.role !== 'admin') return jsonResponse({ error: 'Acesso negado.' }, 403);
    const cfg = await db.prepare('SELECT * FROM api_configurations WHERE id = 1').first();
    if (!cfg?.vapid_public_key || !cfg?.vapid_private_key) {
      if (body.enabled) {
        const keys = await generateVapidKeys('mailto:admin@crjornadaentregas.app');
        await db
          .prepare(
            `UPDATE api_configurations SET vapid_public_key = ?, vapid_private_key = ?, vapid_subject = ?,
              push_enabled = ?, updated_at = datetime('now') WHERE id = 1`
          )
          .bind(keys.public_key, keys.private_key, keys.subject, 1)
          .run();
        return jsonResponse({ ok: true, enabled: true, keys_generated: true, public_key: keys.public_key });
      }
    }
    await db
      .prepare("UPDATE api_configurations SET push_enabled = ?, updated_at = datetime('now') WHERE id = 1")
      .bind(body.enabled ? 1 : 0)
      .run();
    await logAudit(db, currentUser, 'TOGGLE_PUSH', 'api_configurations', 1, { enabled: Boolean(body.enabled) }, clientIp);
    return jsonResponse({ ok: true, enabled: Boolean(body.enabled) });
  }

  // ===========================================================================
  // 10. NOTIFICAÇÕES INTERNAS, PUSH E SOM (Seção 12)
  // ===========================================================================
  if (path === '/api/notifications' && method === 'GET') {
    let sql = 'SELECT * FROM internal_notifications WHERE 1 = 1';
    const params = [];
    if (currentUser.role === 'pharmacy') {
      sql += " AND target_role = 'pharmacy' AND target_pharmacy_id = ?";
      params.push(currentUser.pharmacy_id);
    } else {
      sql += " AND target_role = 'admin'";
    }
    sql += ' ORDER BY created_at DESC LIMIT 30';

    const notifsRes = await db.prepare(sql).bind(...params).all();
    const cfg = await db
      .prepare('SELECT sound_alerts_enabled, push_notifications_enabled FROM api_configurations WHERE id = 1')
      .first();

    const pendingCountRow =
      currentUser.role === 'admin'
        ? await db.prepare("SELECT COUNT(*) as total FROM deliveries WHERE status = 'AGUARDANDO_ATENDIMENTO'").first()
        : await db
            .prepare("SELECT COUNT(*) as total FROM deliveries WHERE pharmacy_id = ? AND status = 'AGUARDANDO_ATENDIMENTO'")
            .bind(currentUser.pharmacy_id)
            .first();

    return jsonResponse({
      notifications: notifsRes.results || [],
      unread_count: (notifsRes.results || []).filter((n) => !n.is_read).length,
      pending_deliveries_count: Number(pendingCountRow?.total) || 0,
      sound_alerts_enabled: Boolean(cfg?.sound_alerts_enabled),
      push_notifications_enabled: Boolean(cfg?.push_notifications_enabled)
    });
  }

  if (path === '/api/notifications/settings' && method === 'PUT') {
    if (currentUser.role !== 'admin') return jsonResponse({ error: 'Acesso negado.' }, 403);
    await db
      .prepare(
        `UPDATE api_configurations SET
          sound_alerts_enabled = COALESCE(?, sound_alerts_enabled),
          push_notifications_enabled = COALESCE(?, push_notifications_enabled),
          updated_at = datetime('now')
         WHERE id = 1`
      )
      .bind(
        body.sound_alerts_enabled !== undefined ? (body.sound_alerts_enabled ? 1 : 0) : null,
        body.push_notifications_enabled !== undefined ? (body.push_notifications_enabled ? 1 : 0) : null
      )
      .run();
    return jsonResponse({ ok: true });
  }

  if (path === '/api/notifications/mark-read' && method === 'POST') {
    if (currentUser.role === 'pharmacy') {
      await db
        .prepare("UPDATE internal_notifications SET is_read = 1 WHERE target_role = 'pharmacy' AND target_pharmacy_id = ?")
        .bind(currentUser.pharmacy_id)
        .run();
    } else {
      await db.prepare("UPDATE internal_notifications SET is_read = 1 WHERE target_role = 'admin'").run();
    }
    return jsonResponse({ ok: true });
  }

  if (path === '/api/notifications/test' && method === 'POST') {
    await db
      .prepare(
        `INSERT INTO internal_notifications (target_role, target_pharmacy_id, type, title, message)
         VALUES (?, ?, 'TESTE', 'Notificação de Teste — CR Jornada Entregas', 'O sistema de alertas sonoros e notificações está funcionando perfeitamente.')`
      )
      .bind(currentUser.role, currentUser.pharmacy_id || null)
      .run();
    return jsonResponse({ ok: true });
  }

  // ===========================================================================
  // 11. RELATÓRIOS COMPLETOS E EXPORTAÇÃO CSV (Seção 21)
  // ===========================================================================
  if (path === '/api/reports' && method === 'GET') {
    if (currentUser.role !== 'admin') return jsonResponse({ error: 'Acesso negado.' }, 403);
    const startDate = url.searchParams.get('startDate') || resolvePeriodRange('mes').startDate;
    const endDate = url.searchParams.get('endDate') || resolvePeriodRange('mes').endDate;
    const pharmacyId = url.searchParams.get('pharmacyId')
      ? Number(url.searchParams.get('pharmacyId'))
      : null;
    const billingModeFilter = url.searchParams.get('billingMode') || '';

    const summary = await buildFinancialAndProfitabilitySummary(db, {
      startDate,
      endDate,
      pharmacyId
    });

    // Calcula tempo médio de atendimento (created_at -> accepted_at) e tempo médio de entrega (created_at -> delivered_at)
    let delivSql = `
      SELECT d.*, p.trade_name as pharmacy_name
      FROM deliveries d
      JOIN pharmacies p ON p.id = d.pharmacy_id
      WHERE substr(d.created_at, 1, 10) >= ? AND substr(d.created_at, 1, 10) <= ?
    `;
    const params = [startDate, endDate];
    if (pharmacyId) {
      delivSql += ' AND d.pharmacy_id = ?';
      params.push(pharmacyId);
    }
    if (billingModeFilter) {
      delivSql += ' AND d.billing_mode = ?';
      params.push(billingModeFilter);
    }
    delivSql += ' ORDER BY d.created_at DESC';

    const delivRes = await db.prepare(delivSql).bind(...params).all();
    const deliveries = delivRes.results || [];

    let attendanceTimes = [];
    let deliveryTimes = [];
    for (const d of deliveries) {
      const cMs = new Date(d.created_at.replace(' ', 'T') + 'Z').getTime();
      if (d.accepted_at) {
        const aMs = new Date(d.accepted_at.replace(' ', 'T') + 'Z').getTime();
        if (aMs >= cMs) attendanceTimes.push((aMs - cMs) / 60000);
      }
      if (d.delivered_at) {
        const dMs = new Date(d.delivered_at.replace(' ', 'T') + 'Z').getTime();
        if (dMs >= cMs) deliveryTimes.push((dMs - cMs) / 60000);
      }
    }

    const avgAttendanceMinutes =
      attendanceTimes.length > 0
        ? Number((attendanceTimes.reduce((a, b) => a + b, 0) / attendanceTimes.length).toFixed(1))
        : 0;
    const avgDeliveryMinutes =
      deliveryTimes.length > 0
        ? Number((deliveryTimes.reduce((a, b) => a + b, 0) / deliveryTimes.length).toFixed(1))
        : 0;

    const maintHistory = await db
      .prepare(
        `SELECT * FROM maintenance_logs
         WHERE maintenance_date >= ? AND maintenance_date <= ?
         ORDER BY maintenance_date DESC`
      )
      .bind(startDate, endDate)
      .all();

    const filteredPharmProfitability = billingModeFilter
      ? summary.pharmacy_profitability.filter((p) => p.billing_mode === billingModeFilter)
      : summary.pharmacy_profitability;

    return jsonResponse({
      filters: { startDate, endDate, pharmacyId, billingModeFilter },
      metrics: {
        total_deliveries: deliveries.length,
        completed_deliveries: deliveries.filter((d) => d.status === 'ENTREGUE').length,
        cancelled_deliveries: deliveries.filter((d) => d.status === 'CANCELADA').length,
        avg_attendance_minutes: avgAttendanceMinutes,
        avg_delivery_minutes: avgDeliveryMinutes,
        billed_distance_km: summary.deliveries_summary.billed_distance_km,
        real_odometer_km: summary.deliveries_summary.real_odometer_km,
        billed_revenue: summary.financial_totals.billed_amount,
        received_amount: summary.financial_totals.received_amount,
        real_expenses: summary.financial_totals.real_expenses,
        pending_amount: summary.financial_totals.pending_amount,
        estimated_profit: summary.financial_totals.estimated_operational_profit,
        effective_result: summary.financial_totals.effective_financial_result,
        cost_per_km: summary.motorcycle_metrics.operational_cost_per_km,
        cost_per_delivery: summary.financial_totals.avg_cost_per_delivery,
        revenue_per_delivery: summary.financial_totals.avg_revenue_per_delivery
      },
      pharmacy_profitability: filteredPharmProfitability,
      deliveries,
      maintenance_history: maintHistory.results || []
    });
  }

  if (path === '/api/reports/export-csv' && method === 'GET') {
    if (currentUser.role !== 'admin') return jsonResponse({ error: 'Acesso negado.' }, 403);
    const startDate = url.searchParams.get('startDate') || resolvePeriodRange('mes').startDate;
    const endDate = url.searchParams.get('endDate') || resolvePeriodRange('mes').endDate;
    const pharmacyId = url.searchParams.get('pharmacyId')
      ? Number(url.searchParams.get('pharmacyId'))
      : null;

    let sql = `
      SELECT d.*, p.trade_name as pharmacy_name
      FROM deliveries d
      JOIN pharmacies p ON p.id = d.pharmacy_id
      WHERE substr(d.created_at, 1, 10) >= ? AND substr(d.created_at, 1, 10) <= ?
    `;
    const params = [startDate, endDate];
    if (pharmacyId) {
      sql += ' AND d.pharmacy_id = ?';
      params.push(pharmacyId);
    }
    sql += ' ORDER BY d.created_at DESC';

    const res = await db.prepare(sql).bind(...params).all();
    const rows = res.results || [];

    const header = [
      'Pedido',
      'Data/Hora',
      'Farmacia',
      'Solicitante',
      'Cliente',
      'Endereco',
      'Modalidade',
      'Distancia Calculada (km)',
      'Distancia Cobrada (km)',
      'Valor Entrega (R$)',
      'Valor Mercadoria (R$)',
      'Forma Pagamento',
      'Status'
    ].join(';');

    const lines = rows.map((r) =>
      [
        r.order_code,
        r.created_at,
        `"${(r.pharmacy_name || '').replace(/"/g, '""')}"`,
        `"${(r.requested_by_name || '').replace(/"/g, '""')}"`,
        `"${(r.customer_name || '').replace(/"/g, '""')}"`,
        `"${`${r.street}, ${r.address_number} - ${r.neighborhood}`.replace(/"/g, '""')}"`,
        r.billing_mode,
        formatBrDecimal(r.calculated_distance_km, 2),
        formatBrDecimal(r.billed_distance_km, 2),
        formatBrDecimal(r.final_delivery_fee, 2),
        formatBrDecimal(r.merchandise_value, 2),
        r.payment_method,
        r.status
      ].join(';')
    );

    const csvContent = '\uFEFF' + [header, ...lines].join('\r\n');
    return new Response(csvContent, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="relatorio-cr-jornada-${startDate}-a-${endDate}.csv"`
      }
    });
  }

  // ===========================================================================
  // 12. BACKUP, AUDITORIA E CONFIGURAÇÕES GERAIS (Seção 23)
  // ===========================================================================
  if (path === '/api/system/audit-logs' && method === 'GET') {
    if (currentUser.role !== 'admin') return jsonResponse({ error: 'Acesso negado.' }, 403);
    const auditRes = await db.prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 60').all();
    const finAuditRes = await db.prepare('SELECT * FROM financial_audit_logs ORDER BY created_at DESC LIMIT 60').all();
    return jsonResponse({
      audit_logs: auditRes.results || [],
      financial_audit_logs: finAuditRes.results || []
    });
  }

  if (path === '/api/system/backup' && method === 'GET') {
    if (currentUser.role !== 'admin') return jsonResponse({ error: 'Acesso negado.' }, 403);
    const pharmacies = (await db.prepare('SELECT * FROM pharmacies').all()).results;
    const contracts = (await db.prepare('SELECT * FROM contracts').all()).results;
    const deliveries = (await db.prepare('SELECT * FROM deliveries').all()).results;
    const closings = (await db.prepare('SELECT * FROM financial_closings').all()).results;
    const payments = (await db.prepare('SELECT * FROM closing_payments').all()).results;
    const revenues = (await db.prepare('SELECT * FROM financial_revenues').all()).results;
    const expenses = (await db.prepare('SELECT * FROM financial_expenses').all()).results;
    const motorcycle = await db.prepare('SELECT * FROM motorcycle_config WHERE id = 1').first();
    const odoLogs = (await db.prepare('SELECT * FROM odometer_logs').all()).results;
    const maintLogs = (await db.prepare('SELECT * FROM maintenance_logs').all()).results;

    await logAudit(db, currentUser, 'EXPORT_BACKUP', 'system', 1, {}, clientIp);

    return jsonResponse({
      system: 'CR Jornada Entregas',
      version: '1.0.0',
      exported_at: new Date().toISOString(),
      data: {
        pharmacies,
        contracts,
        deliveries,
        closings,
        payments,
        revenues,
        expenses,
        motorcycle,
        odometer_logs: odoLogs,
        maintenance_logs: maintLogs
      }
    });
  }

  return jsonResponse({ error: `Rota não encontrada: ${method} ${path}` }, 404);
}
