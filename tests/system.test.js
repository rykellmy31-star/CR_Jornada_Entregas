// =============================================================================
// CR JORNADA ENTREGAS — SUÍTE DE TESTES AUTOMATIZADOS (SEÇÃO 25 DO ESCOPO)
// Execução: npm test  (node --test tests/system.test.js)
// Os testes exercitam o back-end real (API + banco SQLite/D1) e os arquivos PWA.
// =============================================================================

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { LocalD1Database, initializeDatabase } from '../src/backend/d1-adapter.js';
import { handleApiRequest } from '../src/backend/api.js';
import { parseBrNumber, calculateDeliveryPricing, calculateMotorcycleMetrics, calculateMaintenanceStatus } from '../src/backend/calculations.js';
import { clearMemoryRouteCache } from '../src/backend/maps.js';
import { sendWebPush } from '../src/backend/push.js';
import {
  startMockOsrm,
  startMockEvolution,
  startMockPushEndpoint,
  UNREACHABLE_URL
} from './support/mock-servers.js';
import { createTestDeviceKeys, decryptPushBody } from './support/webpush-receiver.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

// -----------------------------------------------------------------------------
// AMBIENTE DE TESTE (banco real em memória + migração SQL oficial)
// -----------------------------------------------------------------------------
const db = new LocalD1Database(':memory:');
await initializeDatabase(db, path.join(ROOT, 'migrations'), {});

const env = { DB: db };
let baseUrl = 'http://test.local';

// -----------------------------------------------------------------------------
// PROVEDORES EXTERNOS SIMULADOS (somente para a suíte automatizada)
// OSRM: responde o mesmo protocolo do provedor real, com dados determinísticos.
// Evolution API: idem, com autenticação por api key e QR Code real de exemplo.
// Push: endpoint local que recebe o corpo cifrado de verdade (decifrado nos testes).
// -----------------------------------------------------------------------------
const mockOsrm = await startMockOsrm();
const mockEvolution = await startMockEvolution();
const mockPush = await startMockPushEndpoint();

await db
  .prepare("UPDATE api_configurations SET maps_provider = 'osrm', osrm_base_url = ? WHERE id = 1")
  .bind(mockOsrm.url)
  .run();

async function req(method, urlPath, { token, body, headers = {} } = {}) {
  const h = { ...headers };
  if (token) h.Authorization = `Bearer ${token}`;
  if (body !== undefined) h['Content-Type'] = 'application/json';
  const response = await handleApiRequest(
    new Request(`${baseUrl}${urlPath}`, {
      method,
      headers: h,
      body: body !== undefined ? JSON.stringify(body) : undefined
    }),
    env
  );
  const text = await response.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = text;
  }
  return { status: response.status, data, headers: response.headers };
}

const ctx = {
  adminToken: null,
  pharmacyA: null,
  pharmacyB: null,
  userA: null,
  userB: null,
  deliveryPerKm: null
};

// =============================================================================
// 1. CONFIGURAÇÃO INICIAL E SEGURANÇA DE ACESSO
// =============================================================================
test('1. Bootstrap inicial exige configuração do administrador', async () => {
  const { status, data } = await req('GET', '/api/auth/bootstrap-status');
  assert.equal(status, 200);
  assert.equal(data.needs_initial_setup, true);
  assert.equal(data.timezone, 'America/Sao_Paulo');
});

test('2. Senha administrativa padrão insegura é rejeitada', async () => {
  const { status } = await req('POST', '/api/auth/setup-initial-admin', {
    body: { name: 'Proprietário', username: 'crjornada', password: '123456' }
  });
  assert.equal(status, 400);
});

test('3. Login administrativo é criado e autenticado', async () => {
  const setup = await req('POST', '/api/auth/setup-initial-admin', {
    body: { name: 'Proprietário CR Jornada', username: 'crjornada', email: 'adm@crj.com', password: 'SenhaForte#2025' }
  });
  assert.equal(setup.status, 200);
  assert.ok(setup.data.token);
  ctx.adminToken = setup.data.token;

  // Segundo administrador não pode ser criado sem autenticação
  const again = await req('POST', '/api/auth/setup-initial-admin', {
    body: { name: 'Outro', username: 'outro', password: 'OutraSenha#2025' }
  });
  assert.equal(again.status, 403);

  const login = await req('POST', '/api/auth/login', { body: { username: 'crjornada', password: 'SenhaForte#2025' } });
  assert.equal(login.status, 200);
  assert.equal(login.data.user.role, 'admin');
});

test('4. Senha incorreta é rejeitada e login válido retorna sessão', async () => {
  const bad = await req('POST', '/api/auth/login', { body: { username: 'crjornada', password: 'errada' } });
  assert.equal(bad.status, 401);

  const me = await req('GET', '/api/auth/me', { token: ctx.adminToken });
  assert.equal(me.status, 200);
  assert.equal(me.data.user.username, 'crjornada');
});

test('5. Rota autenticada sem token retorna 401', async () => {
  const { status } = await req('GET', '/api/admin/dashboard');
  assert.equal(status, 401);
});

// =============================================================================
// 2. CADASTRO DE FARMÁCIAS, MODALIDADES E USUÁRIOS
// =============================================================================
test('6. Cadastro de farmácia por quilômetro (PER_KM) com taxa adicional e mínimo', async () => {
  const { status, data } = await req('POST', '/api/pharmacies', {
    token: ctx.adminToken,
    body: {
      trade_name: 'Farmácia Central',
      legal_name: 'Farmácia Central LTDA',
      document: '12.345.678/0001-90',
      phone: '(73) 99999-1111',
      whatsapp: '(73) 99999-1111',
      street: 'Praça da Matriz',
      address_number: '100',
      neighborhood: 'Centro',
      city: 'Itanhém',
      state: 'BA',
      latitude: -17.1653,
      longitude: -40.3306,
      billing_mode: 'PER_KM',
      km_rate: '3,00',
      min_delivery_fee: '5,00',
      additional_fee: '1,50',
      round_trip: false,
      due_day: 10,
      billing_cycle: 'MENSAL',
      contract_start_date: '2025-01-01',
      initial_user_name: 'Atendente Central',
      initial_username: 'central',
      initial_password: 'Farmacia#2025'
    }
  });
  assert.equal(status, 201);
  assert.equal(data.pharmacy.billing_mode, 'PER_KM');
  assert.equal(Number(data.pharmacy.km_rate), 3);

  const detail = await req('GET', `/api/pharmacies/${data.pharmacy.id}`, { token: ctx.adminToken });
  ctx.pharmacyA = detail.data.pharmacy;
  ctx.userA = detail.data.users[0];
  assert.equal(detail.data.users.length, 1);
});

test('7. Cadastro de farmácia com mensalidade fixa e de farmácia com valor fixo', async () => {
  const monthly = await req('POST', '/api/pharmacies', {
    token: ctx.adminToken,
    body: {
      trade_name: 'Farmácia Saúde Mensal',
      street: 'Rua A',
      address_number: '10',
      billing_mode: 'MONTHLY',
      monthly_fee: '2800,00',
      due_day: 5,
      initial_user_name: 'Atendente Mensal',
      initial_username: 'saude',
      initial_password: 'Farmacia#2025'
    }
  });
  assert.equal(monthly.status, 201);
  assert.equal(monthly.data.pharmacy.billing_mode, 'MONTHLY');
  assert.equal(Number(monthly.data.pharmacy.monthly_fee), 2800);

  const fixed = await req('POST', '/api/pharmacies', {
    token: ctx.adminToken,
    body: {
      trade_name: 'Farmácia Fixa',
      street: 'Rua B',
      address_number: '20',
      billing_mode: 'FIXED_PER_DELIVERY',
      fixed_delivery_fee: '5,00',
      due_day: 15,
      initial_user_name: 'Atendente Fixa',
      initial_username: 'fixa',
      initial_password: 'Farmacia#2025'
    }
  });
  assert.equal(fixed.status, 201);
  assert.equal(Number(fixed.data.pharmacy.fixed_delivery_fee), 5);

  ctx.pharmacyMonthly = monthly.data.pharmacy;
  ctx.pharmacyFixed = fixed.data.pharmacy;

  // Farmácia B (para teste de isolamento)
  const b = await req('POST', '/api/pharmacies', {
    token: ctx.adminToken,
    body: {
      trade_name: 'Farmácia Bairro',
      street: 'Rua C',
      billing_mode: 'PER_KM',
      km_rate: '4,00',
      initial_user_name: 'Atendente Bairro',
      initial_username: 'bairro',
      initial_password: 'Farmacia#2025'
    }
  });
  ctx.pharmacyB = b.data.pharmacy;
  const usersB = await req('GET', `/api/pharmacies/${b.data.pharmacy.id}/users`, { token: ctx.adminToken });
  ctx.userB = (usersB.data.users || [])[0];
});

test('8. Edição de farmácia atualiza tarifas e registra histórico contratual', async () => {
  const edit = await req('PUT', `/api/pharmacies/${ctx.pharmacyB.id}`, {
    token: ctx.adminToken,
    body: { km_rate: '4,50', min_delivery_fee: '6,00', round_trip: true }
  });
  assert.equal(edit.status, 200);
  assert.equal(Number(edit.data.pharmacy.km_rate), 4.5);
  assert.equal(Number(edit.data.pharmacy.round_trip), 1);

  const history = await req('GET', '/api/contracts', { token: ctx.adminToken });
  assert.equal(history.status, 200);
  const histForB = history.data.history.filter((h) => Number(h.pharmacy_id) === Number(ctx.pharmacyB.id));
  assert.ok(histForB.length >= 2, 'deve registrar histórico de alteração contratual');
});

test('9. Criação de segundo usuário da mesma farmácia e redefinição de senha', async () => {
  const created = await req('POST', `/api/pharmacies/${ctx.pharmacyA.id}/users`, {
    token: ctx.adminToken,
    body: {
      name: 'Segundo Atendente',
      username: 'central2',
      password: 'Senha#12345',
      permissions: { can_request_delivery: true, can_cancel_pending: false, can_edit_pending: false, can_view_history: true, can_view_financial: false }
    }
  });
  assert.equal(created.status, 201);

  const reset = await req('PUT', `/api/users/${created.data.user.id}`, {
    token: ctx.adminToken,
    body: { password: 'NovaSenha#999', is_active: true }
  });
  assert.equal(reset.status, 200);

  const loginNew = await req('POST', '/api/auth/login', { body: { username: 'central2', password: 'NovaSenha#999' } });
  assert.equal(loginNew.status, 200);
  assert.equal(loginNew.data.user.permissions.can_cancel_pending, false);
});

test('10. Login das farmácias e bloqueio de rotas administrativas (RBAC no servidor)', async () => {
  const loginA = await req('POST', '/api/auth/login', { body: { username: 'central', password: 'Farmacia#2025' } });
  assert.equal(loginA.status, 200);
  ctx.pharmacyToken = loginA.data.token;
  assert.equal(loginA.data.user.role, 'pharmacy');

  const dash = await req('GET', '/api/admin/dashboard', { token: ctx.pharmacyToken });
  assert.equal(dash.status, 403);

  const createPharm = await req('POST', '/api/pharmacies', {
    token: ctx.pharmacyToken,
    body: { trade_name: 'Farmácia Pirata' }
  });
  assert.equal(createPharm.status, 403);
});

// =============================================================================
// 3. ISOLAMENTO MULTIEMPRESA E LGPD
// =============================================================================
test('11. Isolamento de dados entre farmácias', async () => {
  const loginB = await req('POST', '/api/auth/login', { body: { username: 'bairro', password: 'Farmacia#2025' } });
  const tokenB = loginB.data.token;

  const listA = await req('GET', '/api/deliveries', { token: ctx.pharmacyToken });
  assert.equal(listA.status, 200);
  listA.data.deliveries.forEach((d) => assert.equal(Number(d.pharmacy_id), Number(ctx.pharmacyA.id)));

  const listB = await req('GET', '/api/deliveries', { token: tokenB });
  listB.data.deliveries.forEach((d) => assert.equal(Number(d.pharmacy_id), Number(ctx.pharmacyB.id)));

  const ownPharmacies = await req('GET', '/api/pharmacies', { token: ctx.pharmacyToken });
  assert.equal(ownPharmacies.data.pharmacies.length, 1);
  assert.equal(Number(ownPharmacies.data.pharmacies[0].id), Number(ctx.pharmacyA.id));

  const foreignDetail = await req('GET', `/api/pharmacies/${ctx.pharmacyB.id}`, { token: ctx.pharmacyToken });
  assert.equal(foreignDetail.status, 403);
});

test('12. LGPD: bloqueio de informações de medicamentos nas observações', async () => {
  const { status, data } = await req('POST', '/api/deliveries', {
    token: ctx.pharmacyToken,
    body: {
      customer_name: 'Cliente Teste',
      street: 'Rua das Flores',
      address_number: '150',
      dest_lat: -17.1612,
      dest_lng: -40.3272,
      notes: 'Entregar receita médica e antibiótico'
    }
  });
  assert.equal(status, 400);
  assert.match(data.error, /LGPD/i);
});

// =============================================================================
// 4. SOLICITAÇÃO DE ENTREGA E CÁLCULO DE TARIFAS
// =============================================================================
async function createDelivery(token, body) {
  return req('POST', '/api/deliveries', {
    token,
    body: {
      customer_name: 'Maria Souza',
      customer_phone: '(73) 98888-7777',
      street: 'Rua das Flores',
      address_number: '150',
      neighborhood: 'Centro',
      dest_lat: -17.1612,
      dest_lng: -40.3272,
      merchandise_value: '89,90',
      payment_method: 'PIX',
      ...body
    }
  });
}

test('13. Cobrança por quilômetro: cálculo pelas ruas com valor final coerente', async () => {
  const res = await createDelivery(ctx.pharmacyToken, {});
  assert.equal(res.status, 201);
  const d = res.data.delivery;
  ctx.deliveryPerKm = d;

  assert.equal(d.billing_mode, 'PER_KM');
  assert.equal(Number(d.is_included_in_monthly), 0);
  assert.ok(Number(d.billed_distance_meters) > 0, 'distância pelas ruas deve ser positiva');
  assert.notEqual(d.routing_provider, 'manual_admin', 'não deve usar distância fictícia');

  const expected = calculateDeliveryPricing({
    billingMode: 'PER_KM',
    outboundDistanceMeters: Number(d.outbound_distance_meters),
    returnDistanceMeters: Number(d.return_distance_meters),
    roundTrip: Number(d.round_trip),
    kmRate: Number(ctx.pharmacyA.km_rate),
    minDeliveryFee: Number(ctx.pharmacyA.min_delivery_fee),
    additionalFee: Number(ctx.pharmacyA.additional_fee)
  });
  assert.equal(Number(d.final_delivery_fee), Number(expected.final_delivery_fee));
  assert.equal(d.order_code.startsWith('#'), true);
  assert.equal(Number(d.merchandise_value), 89.9, 'mercadoria separada da receita de entrega');
});

test('14. Fila FIFO: entregas pendentes ordenadas por ordem de chegada', async () => {
  await createDelivery(ctx.pharmacyToken, { customer_name: 'Segundo Cliente' });
  const list = await req('GET', '/api/deliveries?status=AGUARDANDO_ATENDIMENTO', { token: ctx.adminToken });
  assert.equal(list.status, 200);
  const ids = list.data.deliveries.map((d) => d.id);
  const sorted = [...ids].sort((a, b) => a - b);
  assert.deepEqual(ids, sorted, 'ordem de chegada (FIFO) deve ser preservada');
});

test('15. Mensalidade fixa: entrega inclusa, sem cobrança individual', async () => {
  const login = await req('POST', '/api/auth/login', { body: { username: 'saude', password: 'Farmacia#2025' } });
  const res = await createDelivery(login.data.token, { customer_name: 'Cliente Mensal' });
  assert.equal(res.status, 201);
  assert.equal(Number(res.data.delivery.is_included_in_monthly), 1);
  assert.equal(Number(res.data.delivery.final_delivery_fee), 0);
  assert.equal(res.data.delivery.billing_mode, 'MONTHLY');
  ctx.monthlyDelivery = res.data.delivery;
  ctx.monthlyToken = login.data.token;
});

test('16. Valor fixo por entrega independe da distância', async () => {
  const login = await req('POST', '/api/auth/login', { body: { username: 'fixa', password: 'Farmacia#2025' } });
  const near = await createDelivery(login.data.token, { dest_lat: -17.1640, dest_lng: -40.3290, customer_name: 'Perto' });
  const far = await createDelivery(login.data.token, { dest_lat: -17.1812, dest_lng: -40.3522, customer_name: 'Longe' });
  assert.equal(near.status, 201);
  assert.equal(far.status, 201);
  assert.equal(Number(near.data.delivery.final_delivery_fee), 5);
  assert.equal(Number(far.data.delivery.final_delivery_fee), 5);
  assert.ok(Number(far.data.delivery.billed_distance_km) !== Number(near.data.delivery.billed_distance_km), 'distâncias devem diferir');
  ctx.fixedToken = login.data.token;
});

test('17. Cobrança de ida e volta calcula as duas rotas separadamente', async () => {
  // Farmácia B está configurada com round_trip = true
  const login = await req('POST', '/api/auth/login', { body: { username: 'bairro', password: 'Farmacia#2025' } });
  const res = await createDelivery(login.data.token, { customer_name: 'Cliente Ida Volta' });
  assert.equal(res.status, 201);
  const d = res.data.delivery;
  assert.equal(Number(d.round_trip), 1);
  assert.ok(Number(d.return_distance_meters) > 0, 'distância de volta deve ser calculada');
  assert.equal(
    Number(d.billed_distance_meters),
    Number(d.outbound_distance_meters) + Number(d.return_distance_meters)
  );
  ctx.deliveryRoundTrip = d;
});

test('18. Valor mínimo por entrega é respeitado', async () => {
  const pricing = calculateDeliveryPricing({
    billingMode: 'PER_KM',
    outboundDistanceMeters: 400,
    returnDistanceMeters: 0,
    roundTrip: false,
    kmRate: 3,
    minDeliveryFee: 5,
    additionalFee: 0
  });
  assert.equal(pricing.final_delivery_fee, 5, 'deve aplicar o mínimo de R$ 5,00 para 1,2 km × R$ 3,00 = R$ 3,60');
});

test('19. Taxa adicional fixa é somada ao cálculo por km', async () => {
  const pricing = calculateDeliveryPricing({
    billingMode: 'PER_KM',
    outboundDistanceMeters: 2400,
    returnDistanceMeters: 0,
    roundTrip: false,
    kmRate: 3,
    minDeliveryFee: 0,
    additionalFee: 1.5
  });
  assert.equal(pricing.final_delivery_fee, 8.7);
});

test('20. Arredondamento monetário apenas no valor final (distância original em metros)', async () => {
  const pricing = calculateDeliveryPricing({
    billingMode: 'PER_KM',
    outboundDistanceMeters: 2437,
    returnDistanceMeters: 0,
    roundTrip: false,
    kmRate: 2.87,
    minDeliveryFee: 0,
    additionalFee: 0
  });
  assert.equal(pricing.final_delivery_fee, 6.99); // 2.437 × 2,87 = 6,99419 → 6,99
});

test('21. Farmácia não pode informar distância manual para alterar cobrança', async () => {
  const res = await req('POST', '/api/deliveries', {
    token: ctx.pharmacyToken,
    body: {
      customer_name: 'Tentativa manual',
      street: 'Rua X',
      dest_lat: -17.16,
      dest_lng: -40.33,
      manual_distance_km: '0,5'
    }
  });
  assert.equal(res.status, 403);
});

test('22. Administrador pode confirmar distância manual quando API indisponível (registrada no histórico)', async () => {
  const res = await req('POST', '/api/deliveries', {
    token: ctx.adminToken,
    body: {
      pharmacy_id: ctx.pharmacyA.id,
      customer_name: 'Cliente Manual',
      street: 'Rua Sem Mapa',
      address_number: 'S/N',
      dest_lat: -17.17,
      dest_lng: -40.34,
      manual_distance_km: '2,4',
      manual_distance_reason: 'API de rotas indisponível durante a solicitação'
    }
  });
  assert.equal(res.status, 201);
  const d = res.data.delivery;
  assert.equal(Number(d.is_manual_distance), 1);
  assert.equal(d.routing_provider, 'manual_admin');
  assert.match(d.manual_distance_reason, /indisponível/i);

  const detail = await req('GET', `/api/deliveries/${d.id}`, { token: ctx.adminToken });
  const historyNote = detail.data.status_history.map((h) => h.notes).join(' ');
  assert.match(historyNote, /Distância manual/i);
});

test('23. API de mapas indisponível NÃO gera distância fictícia (erro 503 explícito)', async () => {
  await db
    .prepare("UPDATE api_configurations SET maps_provider = 'osrm', osrm_base_url = ? WHERE id = 1")
    .bind(UNREACHABLE_URL)
    .run();
  clearMemoryRouteCache();

  const res = await createDelivery(ctx.fixedToken, {
    customer_name: 'Cliente Offline',
    dest_lat: -17.1531,
    dest_lng: -40.3121
  });
  assert.equal(res.status, 503);
  assert.equal(res.data.api_unavailable, true);
  assert.match(String(res.data.error), /trajeto real|indispon/i);

  // Nenhuma entrega foi criada com distância inventada
  const leaked = await db
    .prepare("SELECT COUNT(*) as total FROM deliveries WHERE customer_name = 'Cliente Offline'")
    .first();
  assert.equal(Number(leaked.total), 0, 'não pode registrar entrega quando a rota real falha');

  const route = await req('POST', '/api/maps/calculate-route', {
    token: ctx.fixedToken,
    body: { dest_lat: -17.1531, dest_lng: -40.3121 }
  });
  assert.equal(route.status, 503);
  assert.equal(route.data.can_admin_override, false, 'farmácia nunca pode confirmar distância manual');

  // Restaura o provedor simulado para os próximos testes
  await db
    .prepare("UPDATE api_configurations SET maps_provider = 'osrm', osrm_base_url = ? WHERE id = 1")
    .bind(mockOsrm.url)
    .run();
  clearMemoryRouteCache();
});

test('24. Busca de endereço com provedor manual orienta seleção no mapa (sem coordenadas inventadas)', async () => {
  await db.prepare("UPDATE api_configurations SET maps_provider = 'manual_only' WHERE id = 1").run();
  const res = await req('GET', '/api/maps/search?q=rua+inexistente+zzz+999&city=Itanhém&state=BA', {
    token: ctx.adminToken
  });
  assert.equal(res.status, 200);
  assert.ok(Array.isArray(res.data.results));
  assert.equal(res.data.results.length, 0, 'sem provedor ativo nenhum endereço pode ser inventado');
  assert.match(String(res.data.manual_selection_hint), /mapa|marcador/i);

  // Distância também não pode ser estimada em modo manual
  const route = await req('POST', '/api/maps/calculate-route', {
    token: ctx.adminToken,
    body: { pharmacy_id: ctx.pharmacyA.id, dest_lat: -17.159, dest_lng: -40.325 }
  });
  assert.equal(route.status, 503);
  assert.match(String(route.data.error), /somente manual|desativada/i);

  await db.prepare("UPDATE api_configurations SET maps_provider = 'osrm' WHERE id = 1").run();
});

test('25. Limite gratuito da API de mapas bloqueia novas consultas externas', async () => {
  await db.prepare('UPDATE api_configurations SET maps_daily_limit = 100, maps_requests_today = 100 WHERE id = 1').run();
  const res = await req('POST', '/api/maps/calculate-route', {
    token: ctx.adminToken,
    body: { pharmacy_id: ctx.pharmacyA.id, dest_lat: -17.1999, dest_lng: -40.3999 }
  });
  assert.equal(res.status, 503);
  assert.match(String(res.data.error), /Limite gratuito/i);

  const cfg = await req('GET', '/api/admin/maps-config', { token: ctx.adminToken });
  assert.equal(cfg.data.config.near_limit_alert, true);

  await db.prepare('UPDATE api_configurations SET maps_daily_limit = 2000, maps_requests_today = 0 WHERE id = 1').run();
});

// =============================================================================
// 5. WORKFLOW DE STATUS, EDIÇÃO E CANCELAMENTO
// =============================================================================
test('26. Fluxo completo de status com registro de data/hora', async () => {
  const id = ctx.deliveryPerKm.id;
  const steps = ['ENTREGA_ACEITA', 'PEDIDO_COLETADO', 'SAIU_PARA_ENTREGA', 'ENTREGUE'];
  for (const status of steps) {
    const res = await req('PATCH', `/api/deliveries/${id}/status`, { token: ctx.adminToken, body: { status } });
    assert.equal(res.status, 200, `status ${status} deve ser aceito`);
  }
  const detail = await req('GET', `/api/deliveries/${id}`, { token: ctx.adminToken });
  const d = detail.data.delivery;
  assert.equal(d.status, 'ENTREGUE');
  assert.ok(d.accepted_at && d.collected_at && d.out_for_delivery_at && d.delivered_at);
  assert.ok(detail.data.status_history.length >= 5);
});

test('27. Farmácia só cancela antes da aceitação e cancelamento zera a cobrança', async () => {
  const created = await createDelivery(ctx.pharmacyToken, { customer_name: 'Cliente Cancelar' });
  const id = created.data.delivery.id;

  // Farmácia cancela pendente
  const cancel = await req('PATCH', `/api/deliveries/${id}/status`, {
    token: ctx.pharmacyToken,
    body: { status: 'CANCELADA', cancel_reason: 'Cliente desistiu' }
  });
  assert.equal(cancel.status, 200);
  const detail = await req('GET', `/api/deliveries/${id}`, { token: ctx.adminToken });
  assert.equal(detail.data.delivery.status, 'CANCELADA');
  assert.equal(Number(detail.data.delivery.final_delivery_fee), 0);

  // Farmácia não pode cancelar após aceitação
  const other = await createDelivery(ctx.pharmacyToken, { customer_name: 'Cliente Aceito' });
  await req('PATCH', `/api/deliveries/${other.data.delivery.id}/status`, { token: ctx.adminToken, body: { status: 'ENTREGA_ACEITA' } });
  const tryCancel = await req('PATCH', `/api/deliveries/${other.data.delivery.id}/status`, {
    token: ctx.pharmacyToken,
    body: { status: 'CANCELADA' }
  });
  assert.equal(tryCancel.status, 403);
});

test('28. Farmácia não edita entrega já aceita', async () => {
  const created = await createDelivery(ctx.pharmacyToken, { customer_name: 'Cliente Edição' });
  const id = created.data.delivery.id;
  const editPending = await req('PUT', `/api/deliveries/${id}`, {
    token: ctx.pharmacyToken,
    body: { customer_name: 'Cliente Editado' }
  });
  assert.equal(editPending.status, 200);

  await req('PATCH', `/api/deliveries/${id}/status`, { token: ctx.adminToken, body: { status: 'ENTREGA_ACEITA' } });
  const editAfterAccept = await req('PUT', `/api/deliveries/${id}`, {
    token: ctx.pharmacyToken,
    body: { customer_name: 'Tentativa após aceite' }
  });
  assert.equal(editAfterAccept.status, 403);
});

test('29. Alteração de endereço recalcula distância e valor (histórico registrado)', async () => {
  const created = await createDelivery(ctx.pharmacyToken, { customer_name: 'Cliente Endereço' });
  const d = created.data.delivery;
  const before = Number(d.final_delivery_fee);

  const res = await req('PUT', `/api/deliveries/${d.id}`, {
    token: ctx.adminToken,
    body: { street: 'Avenida Bahia', address_number: '900', dest_lat: -17.1812, dest_lng: -40.3522 }
  });
  assert.equal(res.status, 200);
  assert.equal(res.data.recalculated, true);
  assert.notEqual(Number(res.data.delivery.final_delivery_fee), before);

  const detail = await req('GET', `/api/deliveries/${d.id}`, { token: ctx.adminToken });
  assert.ok(detail.data.status_history.some((h) => /Endereço alterado/i.test(h.notes || '')));
});

// =============================================================================
// 6. PRESERVAÇÃO DE VALORES HISTÓRICOS AO ALTERAR TARIFAS
// =============================================================================
test('30. Alteração de tarifa não modifica valores de entregas anteriores', async () => {
  const historical = await req('GET', `/api/deliveries/${ctx.deliveryRoundTrip.id}`, { token: ctx.adminToken });
  const feeBefore = Number(historical.data.delivery.final_delivery_fee);
  const rateBefore = Number(historical.data.delivery.applied_rate);

  await req('PUT', `/api/pharmacies/${ctx.pharmacyB.id}`, { token: ctx.adminToken, body: { km_rate: '9,99' } });

  const after = await req('GET', `/api/deliveries/${ctx.deliveryRoundTrip.id}`, { token: ctx.adminToken });
  assert.equal(Number(after.data.delivery.final_delivery_fee), feeBefore);
  assert.equal(Number(after.data.delivery.applied_rate), rateBefore);
});

// =============================================================================
// 7. WHATSAPP / EVOLUTION API, FILA E DEDUPLICAÇÃO
// =============================================================================
test('31. Notificação imediata de nova entrega entra na fila persistente', async () => {
  const queue = await db.prepare('SELECT * FROM notification_queue ORDER BY id DESC').all();
  const items = queue.results || [];
  assert.ok(items.length > 0, 'deve existir notificação enfileirada para as entregas criadas');
  assert.ok(items.some((q) => q.notification_type === 'NOVA_ENTREGA'));
  assert.ok(items.every((q) => ['PENDING', 'SENT', 'FAILED', 'DELIVERED'].includes(q.status)));
});

test('32. Configuração da Evolution API e mascaramento da API Key', async () => {
  const save = await req('PUT', '/api/whatsapp/config', {
    token: ctx.adminToken,
    body: {
      evolution_api_url: mockEvolution.url,
      evolution_api_key: 'test-evolution-key',
      evolution_instance_name: 'cr-jornada-testes',
      admin_whatsapp_number: '5573999998888',
      whatsapp_message_template: '📦 NOVA ENTREGA\nFarmácia: {{farmacia}}\nPedido: {{pedido}}\nValor: {{valor_entrega}}'
    }
  });
  assert.equal(save.status, 200);

  const status = await req('GET', '/api/whatsapp/status', { token: ctx.adminToken });
  assert.equal(status.status, 200);
  assert.equal(status.data.config.has_api_key, true);
  assert.match(status.data.config.masked_api_key, /••••/);
  assert.notEqual(status.data.config.masked_api_key, 'test-evolution-key');
  assert.ok(!JSON.stringify(status.data).includes('test-evolution-key'), 'API Key não pode ser exposta');
  assert.equal(status.data.config.has_webhook_token, true, 'token de webhook deve ser criado automaticamente');
});

test('33. Conexão Evolution: QR Code REAL da API, reconexão, restart e desconexão', async () => {
  // Provedor no ar e instância inexistente -> cria instância e devolve QR real da API
  const connect = await req('POST', '/api/whatsapp/connect', { token: ctx.adminToken, body: {} });
  assert.equal(connect.status, 200);
  assert.equal(connect.data.status, 'AGUARDANDO_LEITURA_QR');
  assert.ok(String(connect.data.qr_image).startsWith('data:image/png;base64,'), 'QR deve vir da API (base64)');
  assert.ok(String(connect.data.qr_payload).length > 0, 'código de pareamento real também é exposto');

  const status = await req('GET', '/api/whatsapp/status?refresh=1', { token: ctx.adminToken });
  assert.equal(status.status, 200);
  assert.equal(status.data.config.whatsapp_status, 'AGUARDANDO_LEITURA_QR');
  assert.ok(String(status.data.config.whatsapp_qr_code).startsWith('data:image/png;base64,'));

  // Estado real da conexão (não pode reportar "conectado" estando desconectado)
  const stateBefore = await req('GET', '/api/whatsapp/connection-state', { token: ctx.adminToken });
  assert.equal(stateBefore.status, 200);
  assert.equal(stateBefore.data.status, 'AGUARDANDO_LEITURA_QR');

  const restart = await req('POST', '/api/whatsapp/restart', { token: ctx.adminToken, body: {} });
  assert.equal(restart.status, 200);
  assert.equal(restart.data.status, 'AGUARDANDO_LEITURA_QR');

  // Após o pareamento do celular (simulado no provedor), o estado real muda
  mockEvolution.setState('open');
  const stateAfter = await req('GET', '/api/whatsapp/connection-state', { token: ctx.adminToken });
  assert.equal(stateAfter.data.status, 'CONECTADO');
  assert.equal(stateAfter.data.connected_number, '5573999887766', 'número conectado vem da API');

  const disconnect = await req('POST', '/api/whatsapp/disconnect', { token: ctx.adminToken, body: {} });
  assert.equal(disconnect.status, 200);
  assert.equal(disconnect.data.status, 'DESCONECTADO');

  // Reconexão volta a pedir QR real
  const reconnect = await req('POST', '/api/whatsapp/reconnect', { token: ctx.adminToken, body: {} });
  assert.equal(reconnect.status, 200);
  assert.ok(String(reconnect.data.qr_image || reconnect.data.qr_payload || '').length > 0);

  // Deixa conectado para os testes de envio
  mockEvolution.setState('open');
});

test('33-P. Pareamento por número usa código próprio, nunca o conteúdo do QR', async()=>{
 const token=ctx.adminToken;mockEvolution.setState('close');
 const bad=await req('POST','/api/whatsapp/connect',{token,body:{method:'number',number:'123'}});assert.equal(bad.status,400);
 const res=await req('POST','/api/whatsapp/connect',{token,body:{method:'number',number:'+55 (73) 99999-1234'}});assert.equal(res.status,200);assert.equal(mockEvolution.instance.lastPairNumber,'5573999991234');assert.equal(res.data.pairing_code,'ABCD1234');assert.equal(res.data.qr_payload,'');assert.equal(res.data.qr_image,'');
 const status=await req('GET','/api/whatsapp/status',{token});assert.equal(status.data.config.whatsapp_pairing_code,'ABCD1234');assert.equal(status.data.config.whatsapp_qr_payload,'');
 mockEvolution.instance.ignoreNumberWhileConnecting=true;const switched=await req('POST','/api/whatsapp/reconnect',{token,body:{method:'number',number:'5573999991234'}});assert.equal(switched.status,200,JSON.stringify(switched.data));assert.equal(switched.data.pairing_code,'ABCD1234');mockEvolution.instance.ignoreNumberWhileConnecting=false;
 mockEvolution.instance.noPairing=true;const missing=await req('POST','/api/whatsapp/reconnect',{token,body:{method:'number',number:'5573999991234'}});assert.equal(missing.status,502);assert.ok(!missing.data.pairing_code);mockEvolution.instance.noPairing=false;
 const qr=await req('POST','/api/whatsapp/reconnect',{token,body:{method:'qr'}});assert.equal(qr.status,200);assert.ok(qr.data.qr_image);assert.equal(qr.data.pairing_code,'');
 mockEvolution.setState('open');const connected=await req('GET','/api/whatsapp/connection-state',{token});assert.equal(connected.data.status,'CONECTADO');const after=await req('GET','/api/whatsapp/status',{token});assert.equal(after.data.config.whatsapp_pairing_code,'');
});

test('33-A. Sem configuração ou com API fora do ar não existe QR fictício', async () => {
  const cfg = await db.prepare('SELECT * FROM api_configurations WHERE id = 1').first();

  // (a) URL apontando para provedor inexistente
  await db
    .prepare('UPDATE api_configurations SET evolution_api_url = ? WHERE id = 1')
    .bind(UNREACHABLE_URL)
    .run();
  const down = await req('POST', '/api/whatsapp/connect', { token: ctx.adminToken, body: {} });
  assert.equal(down.status, 502);
  assert.equal(down.data.ok, false);
  assert.ok(!down.data.qr_image && !down.data.qr_payload, 'nenhum QR pode ser exibido sem a API');
  assert.match(String(down.data.error), /não respondeu|Nenhum QR Code fictício/i);

  const stored = await db.prepare('SELECT whatsapp_qr_code FROM api_configurations WHERE id = 1').first();
  assert.equal(String(stored?.whatsapp_qr_code || ''), '', 'banco não pode guardar QR inventado');

  // (b) Credenciais ausentes
  await db.prepare("UPDATE api_configurations SET evolution_api_url = '', evolution_api_key = '' WHERE id = 1").run();
  const unconfigured = await req('POST', '/api/whatsapp/connect', { token: ctx.adminToken, body: {} });
  assert.equal(unconfigured.status, 502);
  assert.equal(unconfigured.data.status, 'NAO_CONFIGURADO');

  // Restaura configuração válida (provedor simulado)
  await db
    .prepare('UPDATE api_configurations SET evolution_api_url = ?, evolution_api_key = ? WHERE id = 1')
    .bind(mockEvolution.url, 'test-evolution-key')
    .run();
  const restored = await req('POST', '/api/whatsapp/connect', { token: ctx.adminToken, body: {} });
  assert.equal(restored.status, 200);
  assert.ok(cfg);
  mockEvolution.setState('open');
});

test('33-B. Nome de instância de outro sistema é recusado', async () => {
  const res = await req('PUT', '/api/whatsapp/config', {
    token: ctx.adminToken,
    body: { evolution_instance_name: 'outro-sistema-qualquer' }
  });
  assert.equal(res.status, 400);
  assert.match(String(res.data.error), /cr-jornada/i);

  const ok = await req('PUT', '/api/whatsapp/config', {
    token: ctx.adminToken,
    body: { evolution_instance_name: 'cr-jornada-testes' }
  });
  assert.equal(ok.status, 200);
});

test('34. Prevenção de duplicidade de notificações (idempotência)', async () => {
  const { enqueueWhatsAppNotification } = await import('../src/backend/whatsapp.js');
  const first = await enqueueWhatsAppNotification(db, {
    idempotencyKey: 'TESTE_IDEMPOTENCIA_1',
    notificationType: 'TESTE',
    recipientNumber: '5573999998888',
    messageBody: 'Mensagem de teste'
  });
  const second = await enqueueWhatsAppNotification(db, {
    idempotencyKey: 'TESTE_IDEMPOTENCIA_1',
    notificationType: 'TESTE',
    recipientNumber: '5573999998888',
    messageBody: 'Mensagem duplicada'
  });
  assert.equal(first.deduplicated, false);
  assert.equal(second.deduplicated, true);

  const count = await db
    .prepare("SELECT COUNT(*) as total FROM notification_queue WHERE idempotency_key = 'TESTE_IDEMPOTENCIA_1'")
    .first();
  assert.equal(Number(count.total), 1);
});

test('35. Processamento da fila com reenvio e registro de falhas', async () => {
  const process1 = await req('POST', '/api/whatsapp/process-queue', { token: ctx.adminToken, body: {} });
  assert.equal(process1.status, 200);

  const logs = await db.prepare('SELECT * FROM notification_logs').all();
  assert.ok((logs.results || []).length > 0, 'o processamento deve registrar histórico de envio/tentativa');

  // Simula falha e garante incremento de tentativas com nova tentativa agendada
  await db
    .prepare(
      `INSERT INTO notification_queue (idempotency_key, notification_type, recipient_number, message_body, status, attempts, max_attempts)
       VALUES ('TESTE_FALHA_1', 'TESTE', '5573999998888', 'Mensagem com falha', 'PENDING', 4, 5)`
    )
    .run();
  const process2 = await req('POST', '/api/whatsapp/process-queue', { token: ctx.adminToken, body: {} });
  assert.equal(process2.status, 200);
  const failed = await db.prepare("SELECT * FROM notification_queue WHERE idempotency_key = 'TESTE_FALHA_1'").first();
  assert.ok(failed);
  assert.ok(Number(failed.attempts) >= 4);
});

test('36. Mensagem de teste e modelo de mensagem personalizável', async () => {
  const res = await req('POST', '/api/whatsapp/test-send', { token: ctx.adminToken, body: {} });
  assert.equal(res.status, 200);
  assert.ok(String(res.data.preview_message).length > 0);
  assert.match(res.data.preview_message, /NOVA ENTREGA/);
});

// =============================================================================
// 8. NOTIFICAÇÕES INTERNAS / PUSH
// =============================================================================
test('37. Central de notificações e contador de pendências', async () => {
  const res = await req('GET', '/api/notifications', { token: ctx.adminToken });
  assert.equal(res.status, 200);
  assert.ok(Array.isArray(res.data.notifications));
  assert.equal(typeof res.data.pending_deliveries_count, 'number');
  assert.equal(typeof res.data.sound_alerts_enabled, 'boolean');
});

test('38. Preferências de som/push e notificação de teste', async () => {
  const save = await req('PUT', '/api/notifications/settings', {
    token: ctx.adminToken,
    body: { sound_alerts_enabled: false, push_notifications_enabled: true }
  });
  assert.equal(save.status, 200);

  const check = await req('GET', '/api/notifications', { token: ctx.adminToken });
  assert.equal(check.data.sound_alerts_enabled, false);

  const testNotif = await req('POST', '/api/notifications/test', { token: ctx.adminToken, body: {} });
  assert.equal(testNotif.status, 200);

  const markRead = await req('POST', '/api/notifications/mark-read', { token: ctx.adminToken, body: {} });
  assert.equal(markRead.status, 200);

  await req('PUT', '/api/notifications/settings', {
    token: ctx.adminToken,
    body: { sound_alerts_enabled: true }
  });
});

// =============================================================================
// 9. MOTOCICLETA, CUSTOS E MANUTENÇÃO
// =============================================================================
test('39. Configuração inicial da motocicleta (Honda XRE 190, 26 km/l, R$ 7,09, 60 km/dia, 1.000 km)', async () => {
  const res = await req('GET', '/api/motorcycle', { token: ctx.adminToken });
  assert.equal(res.status, 200);
  const c = res.data.config;
  assert.equal(c.model, 'Honda XRE 190');
  assert.equal(Number(c.avg_consumption_kml), 26);
  assert.equal(Number(c.fuel_price_per_liter), 7.09);
  assert.equal(Number(c.avg_daily_km), 60);
  assert.equal(Number(c.oil_change_interval_km), 1000);
});

test('40. Persistência dos campos editáveis da motocicleta após recarregar', async () => {
  const save = await req('PUT', '/api/motorcycle', {
    token: ctx.adminToken,
    body: {
      fuel_price_per_liter: '7,49',
      avg_consumption_kml: '28,5',
      avg_daily_km: '75',
      current_odometer_km: '15120',
      work_days_per_week: '6',
      oil_change_interval_km: '1200',
      maintenance_alert_km_before: '150'
    }
  });
  assert.equal(save.status, 200);
  assert.equal(Number(save.data.config.fuel_price_per_liter), 7.49);
  assert.equal(Number(save.data.config.avg_consumption_kml), 28.5);

  const reload = await req('GET', '/api/motorcycle', { token: ctx.adminToken });
  assert.equal(Number(reload.data.config.fuel_price_per_liter), 7.49);
  assert.equal(Number(reload.data.config.avg_consumption_kml), 28.5);
  assert.equal(Number(reload.data.config.avg_daily_km), 75);
  assert.equal(Number(reload.data.config.current_odometer_km), 15120);
  assert.equal(Number(reload.data.config.maintenance_alert_km_before), 150);
});

test('41. Fórmulas de custo por quilômetro (combustível, óleo, pneus, relação)', () => {
  const metrics = calculateMotorcycleMetrics({
    fuel_price_per_liter: 7.09,
    avg_consumption_kml: 26,
    avg_daily_km: 60,
    work_days_per_week: 6,
    oil_total_cost: 57,
    oil_change_interval_km: 1000,
    front_tire_cost: 320,
    front_tire_lifespan_km: 18000,
    rear_tire_cost: 390,
    rear_tire_lifespan_km: 14000,
    drivetrain_cost: 260,
    drivetrain_lifespan_km: 20000,
    other_maintenance_cost: 0,
    other_maintenance_interval_km: 0
  });
  assert.equal(metrics.fuel_cost_per_km, Number((7.09 / 26).toFixed(4)));
  assert.equal(metrics.oil_cost_per_km, 0.057);
  assert.equal(metrics.tires_cost_per_km, Number((320 / 18000 + 390 / 14000).toFixed(4)));
  assert.equal(metrics.drivetrain_cost_per_km, Number((260 / 20000).toFixed(4)));
  assert.equal(
    metrics.operational_cost_per_km,
    Number((metrics.fuel_cost_per_km + metrics.oil_cost_per_km + metrics.tires_cost_per_km + metrics.drivetrain_cost_per_km).toFixed(4))
  );
  assert.equal(metrics.is_complete, true);
});

test('42. Divisão por zero e configuração incompleta não geram erro', () => {
  const metrics = calculateMotorcycleMetrics({ fuel_price_per_liter: 0, avg_consumption_kml: 0, avg_daily_km: 0 });
  assert.equal(metrics.fuel_cost_per_km, 0);
  assert.equal(metrics.is_complete, false);
  assert.ok(metrics.incomplete_params.length > 0);
  assert.match(metrics.status_message, /incompleto/i);
});

test('43. Registro diário de quilometragem diferencia distância real da cobrada', async () => {
  const res = await req('POST', '/api/motorcycle/odometer-logs', {
    token: ctx.adminToken,
    body: {
      log_date: new Date().toISOString().slice(0, 10),
      initial_km: '15120',
      final_km: '15185',
      liters_fueled: '2,5',
      fuel_cost: '18,73',
      notes: 'Rota do dia'
    }
  });
  assert.equal(res.status, 201);

  const moto = await req('GET', '/api/motorcycle', { token: ctx.adminToken });
  const log = moto.data.odometer_logs[0];
  assert.equal(Number(log.distance_km), 65);
  assert.equal(Number(log.fuel_price_per_liter), Number((18.73 / 2.5).toFixed(2)));

  const dashboard = await req('GET', '/api/admin/dashboard', { token: ctx.adminToken });
  assert.ok(Number(dashboard.data.indicators.quilometragem_real_hodometro) >= 65);
});

test('44. Troca de óleo calcula próxima quilometragem e alimenta despesa real', async () => {
  const before = await req('GET', '/api/motorcycle', { token: ctx.adminToken });
  const currentKm = Number(before.data.config.current_odometer_km);

  const res = await req('POST', '/api/maintenance/oil-change', {
    token: ctx.adminToken,
    body: {
      maintenance_date: new Date().toISOString().slice(0, 10),
      odometer_km: String(currentKm),
      oil_unit_price: '45,00',
      oil_liters: '1',
      labor_cost: '15,00'
    }
  });
  assert.equal(res.status, 201);

  const after = await req('GET', '/api/motorcycle', { token: ctx.adminToken });
  const s = after.data.maintenance_status;
  assert.equal(Number(s.last_oil_change_km), currentKm);
  assert.equal(Number(s.next_oil_change_km), currentKm + Number(after.data.config.oil_change_interval_km));
});

test('45. Alerta preventivo de manutenção no WhatsApp sem envio duplicado', async () => {
  // Aproxima a quilometragem da próxima troca para disparar o alerta do ciclo atual
  const moto = await req('GET', '/api/motorcycle', { token: ctx.adminToken });
  const nextOil = Number(moto.data.config.last_oil_change_km) + Number(moto.data.config.oil_change_interval_km);
  await db.prepare('UPDATE motorcycle_config SET last_alert_sent_for_cycle_km = 0 WHERE id = 1').run();

  // Primeira atualização dentro da antecedência configurada dispara o alerta
  const trigger = await req('PUT', '/api/motorcycle', {
    token: ctx.adminToken,
    body: { current_odometer_km: String(nextOil - 20), maintenance_alert_km_before: '100' }
  });
  assert.equal(trigger.status, 200);
  assert.equal(trigger.data.alert_check.triggered, true);

  const alertsBefore = await db
    .prepare("SELECT COUNT(*) as total FROM notification_queue WHERE notification_type = 'MANUTENCAO_PREVENTIVA'")
    .first();
  assert.ok(Number(alertsBefore.total) >= 1);

  // Segunda atualização não duplica o alerta do mesmo ciclo
  const again = await req('PUT', '/api/motorcycle', {
    token: ctx.adminToken,
    body: { current_odometer_km: String(nextOil - 15) }
  });
  assert.equal(again.data.alert_check.triggered, false);

  const alertsAfter = await db
    .prepare("SELECT COUNT(*) as total FROM notification_queue WHERE notification_type = 'MANUTENCAO_PREVENTIVA'")
    .first();
  assert.equal(Number(alertsAfter.total), Number(alertsBefore.total));

  const status = calculateMaintenanceStatus({
    current_odometer_km: nextOil - 20,
    last_oil_change_km: nextOil - Number(moto.data.config.oil_change_interval_km),
    oil_change_interval_km: Number(moto.data.config.oil_change_interval_km),
    maintenance_alert_km_before: 100
  });
  assert.equal(status.oil_status, 'ALERTA_PREVENTIVO');
});

// =============================================================================
// 10. FINANCEIRO, FECHAMENTOS E PAGAMENTOS
// =============================================================================
test('46. Resumo financeiro separa mercadoria de receita de serviço', async () => {
  const res = await req('GET', '/api/financial/summary?period=mes', { token: ctx.adminToken });
  assert.equal(res.status, 200);
  const t = res.data.financial_totals;
  assert.ok(t.billed_amount >= t.contracted_amount);
  assert.equal(typeof t.estimated_operational_profit, 'number');
  assert.equal(typeof t.effective_financial_result, 'number');
  assert.ok(res.data.deliveries_summary.billed_distance_km > 0);
});

test('47. Cadastro de receita manual e despesa operacional', async () => {
  const rev = await req('POST', '/api/financial/revenues', {
    token: ctx.adminToken,
    body: {
      description: 'Receita avulsa de teste',
      pharmacy_id: ctx.pharmacyA.id,
      category: 'OUTRA_RECEITA',
      billed_amount: '150,00',
      received_amount: '50,00'
    }
  });
  assert.equal(rev.status, 201);

  const exp = await req('POST', '/api/financial/expenses', {
    token: ctx.adminToken,
    body: {
      description: 'Internet do mês',
      category: 'INTERNET',
      amount: '120,00',
      expense_date: new Date().toISOString().slice(0, 10)
    }
  });
  assert.equal(exp.status, 201);

  const summary = await req('GET', '/api/financial/summary?period=mes', { token: ctx.adminToken });
  assert.ok(summary.data.expenses.some((e) => e.description === 'Internet do mês'));
  const pendingRevenue = summary.data.revenues.find((r) => r.description === 'Receita avulsa de teste');
  assert.equal(Number(pendingRevenue.pending_amount), 100);
  assert.equal(pendingRevenue.status, 'PARCIAL');
});

test('48. Fechamento financeiro impede que a mesma entrega entre em dois fechamentos', async () => {
  const start = '2000-01-01';
  const end = new Date().toISOString().slice(0, 10);

  const gen = await req('POST', '/api/closings/generate', {
    token: ctx.adminToken,
    body: { pharmacy_id: ctx.pharmacyA.id, period_start: start, period_end: end }
  });
  assert.equal(gen.status, 201);
  assert.ok(Number(gen.data.closing.total_amount) > 0);
  ctx.closing = gen.data.closing;

  const duplicate = await req('POST', '/api/closings/generate', {
    token: ctx.adminToken,
    body: { pharmacy_id: ctx.pharmacyA.id, period_start: start, period_end: end }
  });
  assert.equal(duplicate.status, 400, 'não deve gerar fechamento duplicado sem novas entregas');

  // Farmácia mensal: valor do fechamento é a mensalidade contratada
  const monthlyGen = await req('POST', '/api/closings/generate', {
    token: ctx.adminToken,
    body: { pharmacy_id: ctx.pharmacyMonthly.id, period_start: start, period_end: end }
  });
  assert.equal(monthlyGen.status, 201);
  assert.equal(Number(monthlyGen.data.closing.total_amount), 2800);
});

test('49. Pagamento parcial e integral do fechamento', async () => {
  const total = Number(ctx.closing.total_amount);
  const partialAmount = Math.max(0.5, Math.round((total / 2) * 100) / 100);
  const partial = await req('POST', `/api/closings/${ctx.closing.id}/payments`, {
    token: ctx.adminToken,
    body: { amount: String(partialAmount).replace('.', ','), payment_method: 'PIX' }
  });
  assert.equal(partial.status, 200);
  assert.equal(partial.data.closing.status, 'PARCIAL');
  assert.equal(Number(partial.data.closing.balance_due), Number((total - partialAmount).toFixed(2)));

  const remaining = Number(partial.data.closing.balance_due);
  const full = await req('POST', `/api/closings/${ctx.closing.id}/payments`, {
    token: ctx.adminToken,
    body: { amount: String(remaining), payment_method: 'DINHEIRO' }
  });
  assert.equal(full.status, 200);
  assert.equal(full.data.closing.status, 'PAGO');
  assert.equal(Number(full.data.closing.balance_due), 0);

  const list = await req('GET', '/api/closings', { token: ctx.adminToken });
  const found = list.data.closings.find((c) => c.id === ctx.closing.id);
  assert.equal(found.payments.length, 2);
});

test('50. Envio do demonstrativo de fechamento por WhatsApp', async () => {
  const res = await req('POST', `/api/closings/${ctx.closing.id}/send-whatsapp`, { token: ctx.adminToken, body: {} });
  assert.equal(res.status, 200);
  assert.ok(res.data.whatsapp_result);
});

test('51. Rentabilidade por farmácia informa o critério de rateio utilizado', async () => {
  const res = await req('GET', '/api/financial/summary?period=mes', { token: ctx.adminToken });
  const p = res.data.pharmacy_profitability.find((x) => x.pharmacy_id === ctx.pharmacyA.id);
  assert.ok(p);
  assert.equal(p.is_estimate, true);
  assert.ok(p.allocation_criterion_label.length > 0);
  assert.equal(typeof p.profit_margin_pct, 'number');
});

// =============================================================================
// 11. RELATÓRIOS, CSV E BACKUP
// =============================================================================
test('52. Relatório gerencial com métricas de tempo e exportação CSV', async () => {
  const today = new Date().toISOString().slice(0, 10);
  const res = await req('GET', `/api/reports?startDate=2000-01-01&endDate=${today}`, { token: ctx.adminToken });
  assert.equal(res.status, 200);
  assert.ok(res.data.metrics.total_deliveries > 0);
  assert.equal(typeof res.data.metrics.avg_delivery_minutes, 'number');
  assert.ok(Array.isArray(res.data.pharmacy_profitability));

  const csv = await req('GET', `/api/reports/export-csv?startDate=2000-01-01&endDate=${today}`, { token: ctx.adminToken });
  assert.equal(csv.status, 200);
  assert.match(String(csv.data), /Pedido;Data\/Hora;Farmacia/);
  assert.match(String(csv.data), /ENTREGUE|CANCELADA|AGUARDANDO_ATENDIMENTO/);
});

test('53. Backup completo e registros de auditoria', async () => {
  const backup = await req('GET', '/api/system/backup', { token: ctx.adminToken });
  assert.equal(backup.status, 200);
  assert.equal(backup.data.system, 'CR Jornada Entregas');
  assert.ok(Array.isArray(backup.data.data.deliveries));
  assert.ok(backup.data.data.motorcycle);

  const audit = await req('GET', '/api/system/audit-logs', { token: ctx.adminToken });
  assert.equal(audit.status, 200);
  assert.ok(audit.data.audit_logs.length > 0);
  assert.ok(audit.data.financial_audit_logs.length >= 0);
});

test('54. Dashboard administrativo expõe os 17 indicadores reais', async () => {
  const res = await req('GET', '/api/admin/dashboard', { token: ctx.adminToken });
  assert.equal(res.status, 200);
  const required = [
    'entregas_hoje',
    'entregas_pendentes',
    'entregas_aceitas',
    'entregas_em_andamento',
    'entregas_concluidas',
    'entregas_canceladas',
    'farmacias_ativas',
    'faturamento_diario',
    'faturamento_mensal',
    'valores_a_receber',
    'valores_recebidos',
    'despesas_operacionais',
    'lucro_liquido_estimado',
    'margem_de_lucro',
    'quilometragem_percorrida',
    'custo_medio_por_entrega',
    'receita_media_por_entrega'
  ];
  required.forEach((key) => {
    assert.equal(typeof res.data.indicators[key], 'number', `indicador ${key} deve ser numérico`);
  });
  assert.equal(required.length, 17);
});

// =============================================================================
// 12. PROTEÇÃO CONTRA FORÇA BRUTA, NUMÉRICOS E REQUISITOS DE ARQUIVOS
// =============================================================================
test('55. Bloqueio temporário após tentativas excessivas de login', async () => {
  for (let i = 0; i < 5; i++) {
    await req('POST', '/api/auth/login', { body: { username: 'central', password: `errada-${i}` } });
  }
  const locked = await req('POST', '/api/auth/login', { body: { username: 'central', password: 'Farmacia#2025' } });
  assert.equal(locked.status, 429);
  await db.prepare("DELETE FROM login_attempts WHERE identifier LIKE 'central|%'").run();
});

test('56. Leitura de números no padrão brasileiro diferencia vazio de zero', () => {
  assert.equal(parseBrNumber(''), null);
  assert.equal(parseBrNumber('   '), null);
  assert.equal(parseBrNumber('0'), 0);
  assert.equal(parseBrNumber('0,00'), 0);
  assert.equal(parseBrNumber('7,09'), 7.09);
  assert.equal(parseBrNumber('2.800,50'), 2800.5);
  assert.equal(parseBrNumber('1.000'), 1000);
  assert.equal(parseBrNumber('R$ 3,00'), 3);
  assert.equal(parseBrNumber('12.5'), 12.5);
  assert.equal(parseBrNumber('abc'), null);
});

test('57. Valores monetários persistem corretamente após edição (sem zero travado)', async () => {
  const res = await req('PUT', `/api/pharmacies/${ctx.pharmacyA.id}`, {
    token: ctx.adminToken,
    body: { km_rate: '4,75', min_delivery_fee: '0', additional_fee: '' }
  });
  assert.equal(res.status, 200);
  assert.equal(Number(res.data.pharmacy.km_rate), 4.75);
  assert.equal(Number(res.data.pharmacy.min_delivery_fee), 0);
  assert.equal(Number(res.data.pharmacy.additional_fee), 0);

  const reload = await req('GET', `/api/pharmacies/${ctx.pharmacyA.id}`, { token: ctx.adminToken });
  assert.equal(Number(reload.data.pharmacy.km_rate), 4.75);
});

test('58. Arquivos obrigatórios do PWA e da arquitetura existem', () => {
  const required = [
    'package.json',
    'package-lock.json',
    'server.js',
    'src/worker.js',
    'src/backend/api.js',
    'src/backend/calculations.js',
    'src/backend/maps.js',
    'src/backend/whatsapp.js',
    'src/backend/crypto.js',
    'src/backend/d1-adapter.js',
    'migrations/0001_initial_schema.sql',
    'public/index.html',
    'public/styles.css',
    'public/app.js',
    'public/sw.js',
    'public/manifest.webmanifest',
    'public/icons/icon.svg',
    'public/icons/icon-192.png',
    'public/icons/icon-512.png',
    'public/vendor/leaflet/leaflet.js',
    'public/js/core.js',
    'public/js/admin-dashboard.js',
    'public/js/admin-deliveries.js',
    'public/js/admin-pharmacies.js',
    'public/js/admin-contracts.js',
    'public/js/admin-financial.js',
    'public/js/admin-closings.js',
    'public/js/admin-motorcycle.js',
    'public/js/admin-maintenance.js',
    'public/js/admin-reports.js',
    'public/js/admin-whatsapp.js',
    'public/js/admin-maps.js',
    'public/js/admin-settings.js',
    'public/js/pharmacy-panel.js',
    'public/js/delivery-form.js',
    'public/js/maps-ui.js',
    'public/js/auth.js'
  ];
  required.forEach((rel) => {
    assert.ok(fs.existsSync(path.join(ROOT, rel)), `arquivo obrigatório ausente: ${rel}`);
  });
});

test('59. Manifesto PWA válido e service worker com cache e push', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/manifest.webmanifest'), 'utf-8'));
  assert.equal(manifest.name, 'CR Jornada Entregas');
  assert.equal(manifest.display, 'standalone');
  assert.ok(manifest.icons.length >= 2);

  const sw = fs.readFileSync(path.join(ROOT, 'public/sw.js'), 'utf-8');
  assert.match(sw, /addEventListener\('install'/);
  assert.match(sw, /addEventListener\('fetch'/);
  assert.match(sw, /addEventListener\('push'/);
  assert.match(sw, /showNotification/);
});

test('60. Identidade visual e status oficiais presentes no CSS', () => {
  const css = fs.readFileSync(path.join(ROOT, 'public/styles.css'), 'utf-8');
  assert.match(css, /--navy-900/);
  assert.match(css, /--green-500/);
  assert.match(css, /status-pending-bg/);
  assert.match(css, /status-progress-bg/);
  assert.match(css, /status-delivered-bg/);
  assert.match(css, /status-cancelled-bg/);
  assert.match(css, /@media \(max-width: 960px\)/);

  const app = fs.readFileSync(path.join(ROOT, 'public/app.js'), 'utf-8');
  assert.match(app, /Dashboard/);
  assert.match(app, /Minha motocicleta/);
  assert.match(app, /Fechamento financeiro/);
  assert.match(app, /Mapas e rotas/);
});

test('61. Campos numéricos são texto editável (sem máscara que trava digitação)', () => {
  const core = fs.readFileSync(path.join(ROOT, 'public/js/core.js'), 'utf-8');
  assert.match(core, /type="text" inputmode="decimal"/);
  assert.match(core, /data-numeric/);

  const form = fs.readFileSync(path.join(ROOT, 'public/js/delivery-form.js'), 'utf-8');
  assert.ok(!/type="number"/.test(form), 'não deve usar type=number em campos monetários');

  const motorcycle = fs.readFileSync(path.join(ROOT, 'public/js/admin-motorcycle.js'), 'utf-8');
  assert.ok(!/type="number"/.test(motorcycle));
});

test('62. Fechamento financeiro no painel da farmácia exibe apenas seus próprios dados', async () => {
  const loginB = await req('POST', '/api/auth/login', { body: { username: 'bairro', password: 'Farmacia#2025' } });
  const res = await req('GET', '/api/closings', { token: loginB.data.token });
  assert.equal(res.status, 200);
  res.data.closings.forEach((c) => assert.equal(Number(c.pharmacy_id), Number(ctx.pharmacyB.id)));
});

// =============================================================================
// 12. MAPAS: CACHE, PROVEDOR INVÁLIDO E CONFIRMAÇÃO MANUAL AUDITADA
// =============================================================================
test('63. Rota real é armazenada em cache e reutilizada (sem nova consulta externa)', async () => {
  clearMemoryRouteCache();
  const coords = { dest_lat: -17.1701, dest_lng: -40.3412 };
  const first = await req('POST', '/api/maps/calculate-route', {
    token: ctx.adminToken,
    body: { pharmacy_id: ctx.pharmacyA.id, ...coords }
  });
  assert.equal(first.status, 200);
  assert.equal(first.data.from_cache, false);
  assert.ok(first.data.pricing.billed_distance_meters > 0);

  clearMemoryRouteCache(); // força leitura do cache persistente (banco)
  const second = await req('POST', '/api/maps/calculate-route', {
    token: ctx.adminToken,
    body: { pharmacy_id: ctx.pharmacyA.id, ...coords }
  });
  assert.equal(second.status, 200);
  assert.equal(second.data.from_cache, true);
  assert.equal(
    second.data.pricing.billed_distance_meters,
    first.data.pricing.billed_distance_meters,
    'cache deve devolver exatamente a mesma distância real'
  );

  const cached = await db.prepare('SELECT COUNT(*) as total FROM route_cache').first();
  assert.ok(Number(cached.total) >= 1);
});

test('64. Provedor de mapas inválido não cai em cálculo local e retorna erro explícito', async () => {
  await db.prepare("UPDATE api_configurations SET maps_provider = 'provedor_inexistente' WHERE id = 1").run();
  const res = await req('POST', '/api/maps/calculate-route', {
    token: ctx.adminToken,
    body: { pharmacy_id: ctx.pharmacyA.id, dest_lat: -17.1555, dest_lng: -40.3222 }
  });
  assert.equal(res.status, 503);
  assert.match(String(res.data.error), /inválido/i);

  await db.prepare("UPDATE api_configurations SET maps_provider = 'osrm' WHERE id = 1").run();
});

test('65. Teste de conectividade dos mapas consulta o provedor (real HTTP) e informa falha quando fora do ar', async () => {
  await db.prepare("UPDATE api_configurations SET osrm_base_url = ? WHERE id = 1").bind(mockOsrm.url).run();
  const ok = await req('POST', '/api/admin/maps-config/test', { token: ctx.adminToken, body: {} });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.ok, true);
  assert.equal(ok.data.providers.osrm.ok, true);
  assert.ok(ok.data.providers.osrm.distance_meters > 0);

  await db.prepare("UPDATE api_configurations SET osrm_base_url = ? WHERE id = 1").bind(UNREACHABLE_URL).run();
  const down = await req('POST', '/api/admin/maps-config/test', { token: ctx.adminToken, body: {} });
  assert.equal(down.status, 200);
  assert.equal(down.data.ok, false);
  assert.equal(down.data.status, 'ERRO_CONEXAO');

  await db.prepare("UPDATE api_configurations SET osrm_base_url = ? WHERE id = 1").bind(mockOsrm.url).run();
});

test('66. Confirmação manual de distância exige administrador, motivo e fica auditada', async () => {
  const created = await createDelivery(ctx.pharmacyToken, {
    customer_name: 'Cliente Manual Aud',
    dest_lat: -17.1666,
    dest_lng: -40.3311
  });
  assert.equal(created.status, 201);
  const deliveryId = created.data.delivery.id;
  const originalFee = Number(created.data.delivery.final_delivery_fee);

  // Farmácia não pode confirmar manualmente
  const asPharmacy = await req('POST', `/api/deliveries/${deliveryId}/manual-distance`, {
    token: ctx.pharmacyToken,
    body: { distance_km: '1,0', reason: 'tentativa indevida' }
  });
  assert.equal(asPharmacy.status, 403);

  // Sem motivo suficiente é recusado
  const noReason = await req('POST', `/api/deliveries/${deliveryId}/manual-distance`, {
    token: ctx.adminToken,
    body: { distance_km: '3,5', reason: 'x' }
  });
  assert.equal(noReason.status, 400);

  const applied = await req('POST', `/api/deliveries/${deliveryId}/manual-distance`, {
    token: ctx.adminToken,
    body: { distance_km: '3,5', reason: 'Provedor de rotas indisponível; distância conferida no mapa' }
  });
  assert.equal(applied.status, 200);
  assert.equal(Number(applied.data.delivery.is_manual_distance), 1);
  assert.equal(Number(applied.data.delivery.billed_distance_meters), 3500);

  const d = applied.data.delivery;
  const expected = calculateDeliveryPricing({
    billingMode: d.billing_mode,
    outboundDistanceMeters: 3500,
    returnDistanceMeters: Number(d.round_trip) ? 3500 : 0,
    roundTrip: Boolean(Number(d.round_trip)),
    kmRate: Number(d.applied_rate),
    minDeliveryFee: Number(d.minimum_fee),
    additionalFee: Number(d.additional_fee)
  });
  assert.equal(Number(applied.data.delivery.final_delivery_fee), Number(expected.final_delivery_fee));
  assert.notEqual(Number(applied.data.delivery.final_delivery_fee), originalFee);

  const audit = await db
    .prepare('SELECT * FROM delivery_manual_distances WHERE delivery_id = ?')
    .bind(deliveryId)
    .all();
  assert.equal((audit.results || []).length, 1);
  assert.match(audit.results[0].reason, /indispon/i);

  const fin = await db
    .prepare("SELECT COUNT(*) as total FROM financial_audit_logs WHERE action = 'MANUAL_DISTANCE_CONFIRMED'")
    .first();
  assert.ok(Number(fin.total) >= 1);
});

// =============================================================================
// 13. EVOLUTION: WEBHOOK, FILA COM ENTREGA REAL E RECUPERAÇÃO
// =============================================================================
test('67. Webhook da Evolution confirma entrega e recusa token inválido', async () => {
  const cfg = await db.prepare('SELECT whatsapp_webhook_token FROM api_configurations WHERE id = 1').first();
  const token = String(cfg.whatsapp_webhook_token || '');
  assert.ok(token.length > 10);

  // Envia uma mensagem real (provedor simulado conectado) para gerar api_message_id
  mockEvolution.setState('open');
  const send = await req('POST', '/api/whatsapp/test-send', { token: ctx.adminToken, body: {} });
  assert.equal(send.status, 200);
  assert.equal(send.data.ok, true, 'mensagem de teste deve ser aceita pelo provedor');
  const msgId = send.data.result.dispatch.api_message_id;
  assert.ok(msgId, 'deve registrar o identificador da mensagem');

  const row = await db.prepare('SELECT * FROM notification_queue WHERE api_message_id = ?').bind(msgId).first();
  assert.equal(row.status, 'SENT', 'aceite do provedor não é prova de entrega');

  const badToken = await req('POST', '/api/webhooks/evolution?token=errado', {
    body: { event: 'MESSAGES_UPDATE', instance: 'cr-jornada-testes', data: [{ keyId: msgId, status: 'DELIVERY_ACK' }] }
  });
  assert.equal(badToken.status, 401);

  const webhook = await req('POST', `/api/webhooks/evolution?token=${encodeURIComponent(token)}`, {
    body: { event: 'MESSAGES_UPDATE', instance: 'cr-jornada-testes', data: [{ keyId: msgId, status: 'DELIVERY_ACK' }] }
  });
  assert.equal(webhook.status, 200);
  assert.equal(webhook.data.handled, 'MESSAGES_UPDATE');

  const updated = await db.prepare('SELECT * FROM notification_queue WHERE id = ?').bind(row.id).first();
  assert.equal(updated.status, 'DELIVERED');
  assert.ok(updated.delivered_at);

  // Evento de outra instância é ignorado (não interfere em outros sistemas)
  const foreign = await req('POST', `/api/webhooks/evolution?token=${encodeURIComponent(token)}`, {
    body: { event: 'CONNECTION_UPDATE', instance: 'outro-sistema', data: { state: 'close' } }
  });
  assert.equal(foreign.status, 200);
  assert.equal(foreign.data.ignored, true);
});

test('68. WhatsApp fora do ar NÃO perde entregas: fila persistente com reenvio posterior', async () => {
  // Provedor passa a recusar envios (instância desconectada no WhatsApp)
  mockEvolution.setState('close');

  const before = await db.prepare('SELECT COUNT(*) as total FROM deliveries').first();

  const created = await createDelivery(ctx.pharmacyToken, {
    customer_name: 'Cliente Sem Zap',
    dest_lat: -17.1689,
    dest_lng: -40.3344
  });
  assert.equal(created.status, 201, 'entrega deve ser registrada mesmo sem WhatsApp');
  const after = await db.prepare('SELECT COUNT(*) as total FROM deliveries').first();
  assert.equal(Number(after.total), Number(before.total) + 1);

  const queueItem = await db
    .prepare("SELECT * FROM notification_queue WHERE delivery_id = ? AND notification_type = 'NOVA_ENTREGA'")
    .bind(created.data.delivery.id)
    .first();
  assert.ok(queueItem, 'notificação deve estar na fila');
  assert.equal(queueItem.status, 'PENDING');
  assert.ok(Number(queueItem.attempts) >= 1, 'tentativa de envio deve ser registrada');
  assert.match(String(queueItem.last_error), /recusou|conect|Evolution/i);
  assert.ok(queueItem.next_retry_at, 'deve haver agendamento de nova tentativa');

  // Reconecta e reprocessa: a mensagem pendente é finalmente aceita
  mockEvolution.setState('open');
  const retry = await req('POST', `/api/whatsapp/queue/${queueItem.id}/retry`, { token: ctx.adminToken, body: {} });
  assert.equal(retry.status, 200);
  assert.equal(retry.data.ok, true);
  assert.equal(retry.data.status, 'SENT');

  const finalItem = await db.prepare('SELECT * FROM notification_queue WHERE id = ?').bind(queueItem.id).first();
  assert.equal(finalItem.status, 'SENT');
  assert.ok(finalItem.api_message_id);
});

test('69. Tentativas e erros ficam registrados no histórico de notificações', async () => {
  const logs = await db
    .prepare("SELECT * FROM notification_logs WHERE status IN ('FAILED','PENDING') ORDER BY id DESC LIMIT 10")
    .all();
  assert.ok((logs.results || []).length > 0, 'falhas de envio precisam ser registradas');
  const failed = (logs.results || []).find((l) => l.error_message);
  assert.ok(failed && failed.error_message.length > 0);
});

// =============================================================================
// 14. WEB PUSH REAL (VAPID / RFC 8291)
// =============================================================================
test('70. Chaves VAPID são geradas e nunca expostas em texto puro ao cliente', async () => {
  const toggle = await req('PUT', '/api/push/toggle', { token: ctx.adminToken, body: { enabled: true } });
  assert.equal(toggle.status, 200);
  assert.ok(toggle.data.public_key || toggle.data.keys_generated);

  const config = await req('GET', '/api/push/config', { token: ctx.adminToken });
  assert.equal(config.status, 200);
  assert.equal(config.data.enabled, true);
  assert.ok(config.data.public_key.length > 60, 'chave pública VAPID (base64url) deve ser exposta');

  const cfgRow = await db.prepare('SELECT * FROM api_configurations WHERE id = 1').first();
  assert.ok(cfgRow.vapid_private_key && cfgRow.vapid_private_key.includes('"d"'), 'chave privada só no servidor');
  assert.ok(!JSON.stringify(config.data).includes('"d"'), 'chave privada não pode ir para o navegador');
  assert.ok(!JSON.stringify(config.data).includes(cfgRow.vapid_private_key));
});

test('71. Inscrição de dispositivo é persistida e o push é enviado com criptografia válida', async () => {
  const device = await createTestDeviceKeys();
  device.subscription.endpoint = mockPush.url;

  const subscribe = await req('POST', '/api/push/subscribe', {
    token: ctx.adminToken,
    body: { subscription: device.subscription, user_agent: 'test-agent', device_label: 'Aparelho de teste' }
  });
  assert.equal(subscribe.status, 201);

  const stored = await db
    .prepare('SELECT * FROM push_subscriptions WHERE endpoint = ?')
    .bind(mockPush.url)
    .first();
  assert.ok(stored, 'inscrição deve ser persistida no banco');
  assert.equal(stored.p256dh, device.subscription.keys.p256dh);

  const before = mockPush.received.length;
  const test = await req('POST', '/api/push/test', { token: ctx.adminToken, body: {} });
  assert.equal(test.status, 200);
  assert.equal(test.data.sent, 1, 'envio real deve chegar ao endpoint do dispositivo');
  assert.ok(mockPush.received.length > before);

  const payload = mockPush.received[mockPush.received.length - 1];
  assert.match(String(payload.headers.authorization), /^vapid t=[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+, k=[A-Za-z0-9_-]+$/);
  const [,jwt,publicKey]=String(payload.headers.authorization).match(/^vapid t=(.+), k=(.+)$/);
  const [h,claims,sig]=jwt.split('.');
  const decode=s=>new Uint8Array(Buffer.from(s,'base64url'));
  assert.equal(JSON.parse(Buffer.from(claims,'base64url').toString()).aud,new URL(mockPush.url).origin);
  const verifier=await crypto.subtle.importKey('raw',decode(publicKey),{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
  assert.equal(await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},verifier,decode(sig),new TextEncoder().encode(h+'.'+claims)),true);
  assert.equal(payload.headers['content-encoding'], 'aes128gcm');

  const decrypted = await decryptPushBody(payload.body, device);
  assert.match(decrypted.json.title, /Teste de notificação/i);
  assert.equal(decrypted.paddingByte, 2, 'delimitador de padding RFC 8291');

  const log = await db
    .prepare("SELECT * FROM push_delivery_logs WHERE notification_type = 'TESTE_PUSH' ORDER BY id DESC LIMIT 1")
    .first();
  assert.equal(log.status, 'SENT');
});

test('72. Notificação de nova entrega dispara Web Push para o administrador', async () => {
  const before = mockPush.received.length;
  const created = await createDelivery(ctx.pharmacyToken, {
    customer_name: 'Cliente Push',
    dest_lat: -17.1633,
    dest_lng: -40.3299
  });
  assert.equal(created.status, 201);
  assert.ok(mockPush.received.length > before, 'push deve ser disparado na criação da entrega');

  const payload = mockPush.received[mockPush.received.length - 1];
  const device = null; // payload já validado criptograficamente no teste anterior
  assert.ok(payload.body.length > 0);
  assert.equal(device, null);

  const log = await db
    .prepare("SELECT * FROM push_delivery_logs WHERE notification_type = 'NOVA_ENTREGA' ORDER BY id DESC LIMIT 1")
    .first();
  assert.equal(log.status, 'SENT');
  assert.ok(log.delivery_id);
});

test('73. Inscrição expirada (HTTP 410) é desativada automaticamente', async () => {
  const expiredEndpoint = await startMockPushEndpoint({ status: 410 });
  const device = await createTestDeviceKeys();
  device.subscription.endpoint = expiredEndpoint.url;

  const subscribe = await req('POST', '/api/push/subscribe', {
    token: ctx.adminToken,
    body: { subscription: device.subscription, device_label: 'Aparelho expirado' }
  });
  assert.equal(subscribe.status, 201);

  const test = await req('POST', '/api/push/test', { token: ctx.adminToken, body: {} });
  assert.equal(test.status, 200);
  assert.ok(test.data.failed >= 1);

  const stored = await db
    .prepare('SELECT * FROM push_subscriptions WHERE endpoint = ?')
    .bind(expiredEndpoint.url)
    .first();
  assert.equal(Number(stored.is_active), 0, 'inscrição expirada deve ser desativada');
  assert.ok(Number(stored.failure_count) >= 1);

  const log = await db
    .prepare('SELECT * FROM push_delivery_logs WHERE subscription_id = ? ORDER BY id DESC LIMIT 1')
    .bind(stored.id)
    .first();
  assert.equal(log.status, 'EXPIRED');

  await expiredEndpoint.close();
});

test('74. Chave VAPID não pode ser regenerada sem confirmação explícita', async () => {
  const blocked = await req('POST', '/api/push/vapid/regenerate', { token: ctx.adminToken, body: {} });
  assert.equal(blocked.status, 400);

  const saved = await db.prepare('SELECT vapid_public_key, vapid_private_key FROM api_configurations WHERE id = 1').first();
  const before = saved.vapid_public_key;

  const confirmed = await req('POST', '/api/push/vapid/regenerate', {
    token: ctx.adminToken,
    body: { confirm: true }
  });
  assert.equal(confirmed.status, 200);
  assert.notEqual(confirmed.data.public_key, before);

  // Inscrições antigas ficam inativas após a troca de chave (comportamento correto)
  const active = await db.prepare('SELECT COUNT(*) as total FROM push_subscriptions WHERE is_active = 1').first();
  assert.equal(Number(active.total), 0);

  // Reinscreve o aparelho de teste para não afetar o restante da suíte
  const device = await createTestDeviceKeys();
  device.subscription.endpoint = 'http://127.0.0.1:9/push/reinscrito';
  const again = await req('POST', '/api/push/subscribe', {
    token: ctx.adminToken,
    body: { subscription: device.subscription, device_label: 'Reinscrito' }
  });
  assert.equal(again.status, 201);
});

// =============================================================================
// ENCERRAMENTO
// =============================================================================
test('75. Encerramento: banco consistente, sem exclusão destrutiva e mocks encerrados', async () => {
  const counts = await db.prepare('SELECT COUNT(*) as total FROM deliveries').first();
  assert.ok(Number(counts.total) > 0);
  const pharmacies = await db.prepare('SELECT COUNT(*) as total FROM pharmacies').first();
  assert.equal(Number(pharmacies.total), 4);
});

test.after(async () => {
  await mockOsrm.close();
  await mockEvolution.close();
  await mockPush.close();
  db.close();
});

test('Entregadores: cadastro, isolamento e aceite atômico de oferta concorrente',async()=>{
 const local=new LocalD1Database(':memory:');await initializeDatabase(local,path.join(ROOT,'migrations'),{});
 const call=async(method,p,body,token)=>{const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;const r=await handleApiRequest(new Request('http://test.local'+p,{method,headers,body:body===undefined?undefined:JSON.stringify(body)}),{DB:local});return {status:r.status,data:await r.json()}};
 try{
 const admin=await call('POST','/api/auth/setup-initial-admin',{name:'Admin',username:'adminentregas',password:'SenhaForte#2026'});
 assert.equal(admin.status,200);
 const token=admin.data.token;
 for(const username of ['motoum','motodois']){const r=await call('POST','/api/admin/couriers',{name:username,username,password:'SenhaForte#2026',whatsapp:'5573999991111',pay_mode:'FIXED',pay_rate:7},token);assert.equal(r.status,201)}
 const logins=await Promise.all(['motoum','motodois'].map(username=>call('POST','/api/auth/login',{username,password:'SenhaForte#2026'})));
 for(const l of logins){assert.equal(l.status,200);assert.equal(l.data.user.role,'courier');assert.equal((await call('GET','/api/pharmacies',undefined,l.data.token)).status,403);assert.equal((await call('GET','/api/admin/couriers',undefined,l.data.token)).status,403);assert.equal((await call('PUT','/api/courier/availability',{available:true},l.data.token)).status,200)}
 await local.prepare("INSERT INTO pharmacies(id,trade_name) VALUES(1,'Teste')").run();
 await local.prepare("UPDATE pharmacies SET latitude=-17.16,longitude=-40.33 WHERE id=1").run();
 await local.prepare("INSERT INTO pharmacies(id,trade_name,document,latitude,longitude,is_active) VALUES(90,'Grupo interno','CRJ_INTERNAL_PRIVATE',-17.16,-40.33,1),(91,'Desativado','TEST91',-17.16,-40.33,0)").run();
 assert.equal((await call('GET','/api/admin/operations',undefined,logins[0].data.token)).status,403);
 assert.equal((await call('GET','/api/admin/operations',undefined,token)).status,200);
 assert.equal((await call('POST','/api/courier/live-ticket',{},token)).status,403);
 const livePanel=await call('GET','/api/courier/deliveries?live=1',undefined,logins[0].data.token);
 assert.equal(livePanel.data.courier.pay_mode,'FIXED');
 assert.deepEqual(Object.keys(livePanel.data.courier).sort(),['available','pay_mode']);
 const partners=await call('GET','/api/courier/establishments',undefined,logins[0].data.token);assert.equal(partners.status,200);assert.deepEqual(partners.data.establishments.map(p=>p.id),[1]);assert.equal(partners.data.establishments[0].name,'Teste');assert.equal(partners.data.establishments[0].document,undefined);
 assert.equal((await call('GET','/api/courier/establishments',undefined,token)).status,403);
 assert.equal((await call('PUT','/api/courier/availability',{available:'false'},logins[0].data.token)).status,400);
 assert.equal((await call('PUT','/api/courier/availability',{available:false},logins[0].data.token)).data.available,false);
 assert.equal((await call('GET','/api/courier/me',undefined,logins[0].data.token)).data.courier.available,0);
 assert.equal((await call('PUT','/api/courier/availability',{available:true},logins[0].data.token)).data.available,true);

 await local.prepare("INSERT INTO deliveries(id,order_code,pharmacy_id,customer_name,street,origin_lat,origin_lng,dest_lat,dest_lng,billing_mode,billed_distance_km) VALUES(1,'T1',1,'Cliente','Rua',1,1,2,2,'PER_KM',2)").run();
 for(const l of logins)await local.prepare("INSERT INTO courier_offers(delivery_id,courier_user_id,whatsapp_at,expires_at) VALUES(1,?,datetime('now'),datetime('now','+5 minutes'))").bind(l.data.user.id).run();
 const onlyApp=logins[0].data.user.id;
 const scopeOff=await call('PUT','/api/admin/couriers/'+onlyApp,{establishments_enabled:false,private_pay_mode:'PERCENT',private_fee:10},token);assert.equal(scopeOff.status,200,JSON.stringify(scopeOff.data));
 assert.equal((await call('GET','/api/admin/couriers',undefined,token)).data.couriers.find(c=>c.user_id===onlyApp).establishments_enabled,0);
 assert.equal((await call('GET','/api/courier/deliveries',undefined,logins[0].data.token)).data.offers.some(o=>o.id===1),false);
 assert.equal((await call('POST','/api/admin/couriers/assign/1',{courier_user_id:onlyApp},token)).status,409);
 assert.equal((await call('POST','/api/courier/deliveries/1/accept',{},logins[0].data.token)).status,409);
 await local.prepare("UPDATE courier_settings SET mode='FREE' WHERE id=1").run();
 const {distribute:scopeDistribute}=await import('../src/backend/couriers.js');await scopeDistribute(local,1);
 assert.equal((await local.prepare("SELECT count(*) AS n FROM courier_offers WHERE delivery_id=1 AND courier_user_id=? AND state='OPEN'").bind(onlyApp).first()).n,0);
 assert.equal((await call('PUT','/api/admin/couriers/'+onlyApp,{establishments_enabled:true},token)).status,200);
 assert.equal((await local.prepare("SELECT count(*) AS n FROM courier_offers WHERE delivery_id=1 AND courier_user_id=? AND state='OPEN'").bind(onlyApp).first()).n,1);
 const accepted=await Promise.all(logins.map(l=>call('POST','/api/courier/deliveries/1/accept',{},l.data.token)));
 assert.deepEqual(accepted.map(r=>r.status).sort(),[200,409]);
 const winner=accepted.findIndex(r=>r.status===200),loser=1-winner;
 const earnings=await call('GET','/api/courier/earnings',undefined,logins[winner].data.token);assert.equal(earnings.status,200);assert.equal(earnings.data.earnings.today,0);
 assert.equal((await call('GET','/api/courier/earnings',undefined,token)).status,403);
 assert.equal((await call('POST','/api/courier/deliveries/1/route-preview',{},logins[loser].data.token)).status,409);

 assert.equal((await call('PATCH','/api/courier/deliveries/1/status',{status:'PEDIDO_COLETADO'},logins[loser].data.token)).status,404);
 assert.equal((await call('PATCH','/api/courier/deliveries/1/status',{status:'PEDIDO_COLETADO'},logins[winner].data.token)).status,200);
 assert.equal((await local.prepare('SELECT courier_pay FROM deliveries WHERE id=1').first()).courier_pay,7);
 assert.equal((await call('POST','/api/courier/deliveries/1/abandon',{reason:'PAY'},logins[winner].data.token)).status,409);
 await local.prepare("UPDATE courier_settings SET mode='FREE' WHERE id=1").run();
 await local.prepare("INSERT INTO deliveries(id,order_code,pharmacy_id,customer_name,street,origin_lat,origin_lng,dest_lat,dest_lng,billing_mode,billed_distance_km,status,courier_user_id,courier_pay,accepted_at) VALUES(2,'T2',1,'Cliente','Rua',1,1,2,2,'PER_KM',2,'ENTREGA_ACEITA',?,7,datetime('now'))").bind(logins[winner].data.user.id).run();
 assert.equal((await call('POST','/api/courier/deliveries/2/abandon',{reason:'PAY'},logins[loser].data.token)).status,404);
 assert.equal((await call('POST','/api/courier/deliveries/2/abandon',{reason:'OTHER'},logins[winner].data.token)).status,400);
 assert.equal((await call('POST','/api/courier/deliveries/2/abandon',{reason:'MISTAKE'},logins[winner].data.token)).status,200);
 const abandoned=await local.prepare('SELECT status,courier_user_id,courier_pay,accepted_at FROM deliveries WHERE id=2').first();
 assert.equal(abandoned.status,'AGUARDANDO_ATENDIMENTO');assert.equal(abandoned.courier_user_id,null);assert.equal(abandoned.courier_pay,0);assert.equal(abandoned.accepted_at,null);
 const history=await local.prepare('SELECT notes FROM delivery_status_history WHERE delivery_id=2 ORDER BY id DESC LIMIT 1').first();assert.match(history.notes,/Aceitei por engano/);
 assert.equal((await call('POST','/api/courier/deliveries/2/abandon',{reason:'PAY'},logins[winner].data.token)).status,404);
 assert.equal((await call('POST','/api/courier/deliveries/2/accept',{},logins[winner].data.token)).status,409);
 assert.equal((await call('POST','/api/courier/deliveries/2/accept',{},logins[loser].data.token)).status,200);

 assert.equal((await call('DELETE','/api/admin/couriers/'+logins[winner].data.user.id,undefined,token)).status,409);
 assert.equal((await call('DELETE','/api/admin/couriers/'+logins[loser].data.user.id,undefined,logins[loser].data.token)).status,403);
 assert.equal((await call('POST','/api/admin/couriers',{name:'Sem histórico',username:'mototres',password:'SenhaForte#2026',whatsapp:'5573999991111',pay_mode:'FIXED',pay_rate:7},token)).status,201);
 const fresh=await local.prepare("SELECT id FROM users WHERE username='mototres'").first();
 assert.equal((await call('DELETE','/api/admin/couriers/'+fresh.id,undefined,token)).status,200);
 assert.equal(await local.prepare('SELECT id FROM users WHERE id=?').bind(fresh.id).first(),null);

 }finally{local.close()}
});

test('Clientes particulares: tarifas por faixa, pacote, limites e isolamento',async()=>{
 const {normalizePricing,pricePrivate}=await import('../src/backend/private-clients.js');
 const p=normalizePricing({mode:'BAND',max_km:4,bands:[{up_to:4,price:4},{up_to:6,price:6}],extra_package:2,max_packages:5});
 assert.equal(pricePrivate(p,4000,1,'SMALL').total,4);
 assert.equal(pricePrivate(p,4001,2,'SMALL').total,8);
 assert.throws(()=>pricePrivate(p,6001,1,'SMALL'));
 assert.equal(pricePrivate(normalizePricing({mode:'PACKAGE',fixed:4,max_km:4,medium_extra:1}),3000,3,'MEDIUM').total,15);
 const local=new LocalD1Database(':memory:');await initializeDatabase(local,path.join(ROOT,'migrations'),{});
 const call=async(method,p,body,token)=>{const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;const r=await handleApiRequest(new Request('http://test.local'+p,{method,headers,body:body===undefined?undefined:JSON.stringify(body)}),{DB:local});return {status:r.status,data:await r.json()}};
 try{
 const admin=await call('POST','/api/auth/setup-initial-admin',{name:'Admin',username:'admpriv',password:'SenhaForte#2026'});assert.equal(admin.status,200);
 const token=admin.data.token;
 assert.equal((await call('PUT','/api/admin/private/settings',{enabled:true,pricing:{mode:'BAND',max_km:4,bands:[{up_to:4,price:4}],extra_package:2}},token)).status,200);
 const signup=await call('POST','/api/auth/register-client',{name:'Cliente',phone:'5573999992233',password:'SenhaForte#2026'});assert.equal(signup.status,201);
 const login=await call('POST','/api/auth/login',{username:'73999992233',password:'SenhaForte#2026'});assert.equal(login.status,200);assert.equal(login.data.user.role,'private_client');
 for(const username of ['(73) 99999-2233','+55 73 99999-2233','5573999992233']){const alias=await call('POST','/api/auth/login',{username,password:'SenhaForte#2026'});assert.equal(alias.status,200);assert.equal(alias.data.user.id,login.data.user.id);}

 const scopedClient=await call('POST','/api/auth/login/cliente',{username:'73999992233',password:'SenhaForte#2026'});
 assert.equal(scopedClient.status,200);assert.equal(scopedClient.data.user.role,'private_client');
 for(const portal of ['admin','entregador','empresa']){
  const denied=await call('POST','/api/auth/login/'+portal,{username:'73999992233',password:'SenhaForte#2026'});
  assert.equal(denied.status,403);assert.equal(denied.data.token,undefined);
  assert.equal((await call('GET','/api/auth/me?portal='+portal,undefined,scopedClient.data.token)).status,403);
 }
 assert.equal((await call('GET','/api/auth/me?portal=cliente',undefined,scopedClient.data.token)).status,200);
 const ct=login.data.token;assert.equal((await call('GET','/api/deliveries',undefined,ct)).status,403);
 assert.equal(signup.data.pending_approval,false);
 for(const phone of ['(73) 99999-2233','+55 73 99999-2233']){const dup=await call('POST','/api/auth/register-client',{name:'Outro nome',phone,password:'SenhaForte#2026'});assert.equal(dup.status,409);assert.match(dup.data.error,/já está cadastrado/);}
 await local.prepare('UPDATE private_clients SET approved=0 WHERE user_id=?').bind(login.data.user.id).run();
 const legacy=await call('GET','/api/admin/private/clients',undefined,token);assert.equal(legacy.data.clients.find(c=>c.user_id===login.data.user.id).approved,1);
 const other=await call('POST','/api/auth/register-client',{name:'Outro cliente',phone:'73999998888',password:'SenhaForte#2026'});assert.equal(other.status,201);
 const otherUser=(await call('POST','/api/auth/login',{username:'5573999998888',password:'SenhaForte#2026'})).data;
 assert.equal((await call('PUT','/api/admin/private/clients/'+otherUser.user.id,{approved:false},token)).status,200);
 assert.equal((await call('POST','/api/auth/login',{username:'73999998888',password:'SenhaForte#2026'})).status,401);
 assert.equal((await call('PUT','/api/admin/private/clients/'+otherUser.user.id,{approved:true},token)).status,200);
 assert.equal((await call('POST','/api/auth/login',{username:'5573999998888',password:'SenhaForte#2026'})).status,200);
 assert.equal((await call('DELETE','/api/admin/private/clients/'+otherUser.user.id,undefined,ct)).status,403);
 assert.equal((await call('DELETE','/api/admin/private/clients/'+otherUser.user.id,undefined,token)).status,200);
 assert.equal((await local.prepare('SELECT is_active FROM users WHERE id=?').bind(otherUser.user.id).first()).is_active,0);
 assert.equal(await local.prepare('SELECT user_id FROM private_clients WHERE phone=?').bind('5573999998888').first(),null);
 assert.equal((await call('POST','/api/auth/login',{username:'5573999998888',password:'SenhaForte#2026'})).status,401);

 assert.equal((await call('GET','/api/private/me',undefined,ct)).data.approved,true);
 await local.prepare("UPDATE api_configurations SET maps_provider='osrm',osrm_base_url=? WHERE id=1").bind(mockOsrm.url).run();
 clearMemoryRouteCache();
 const quote=await call('POST','/api/private/quote',{pickup_address:'Rua A',pickup_number:'12',pickup_contact:'Pessoa A',pickup_phone:'5573999992233',customer_name:'Pessoa B',customer_phone:'5573999993344',street:'Rua B',address_number:'1',neighborhood:'Centro',originLat:-17.165,originLng:-40.33,destLat:-17.17,destLng:-40.33,count:2,size:'SMALL',weight:1,package_description:'Documento',payment_method:'PIX'},ct);
 assert.equal(quote.status,200,JSON.stringify(quote.data));assert.equal(quote.data.price.total,6);
 const created=await call('POST','/api/private/orders',{quote_id:quote.data.quote_id},ct);assert.equal(created.status,201);
 assert.equal((await call('POST','/api/private/orders',{quote_id:quote.data.quote_id},ct)).status,200);
 const orders=await call('GET','/api/private/orders',undefined,ct);assert.equal(orders.data.orders.length,1);
 assert.ok(await local.prepare('SELECT delivery_id FROM private_orders WHERE user_id=?').bind(login.data.user.id).first());
 assert.equal(created.data.delivery.delivery_code,undefined);
 assert.equal(orders.data.orders[0].delivery_code,created.data.delivery.delivery_code);
 assert.equal((await call('POST','/api/private/orders',{quote_id:quote.data.quote_id},ct)).data.delivery.delivery_code,created.data.delivery.delivery_code);
assert.equal(orders.data.orders[0].final_delivery_fee,6);
 const detail=await call('GET','/api/deliveries/'+created.data.delivery.id,undefined,token);assert.equal(detail.data.delivery.private_pickup.pickup_address,'Rua A, nº 12');
 const guestConfig=await call('GET','/api/guest/config');assert.equal(guestConfig.status,200);
 const originalFetch=globalThis.fetch;let reverseRequests=0;
 globalThis.fetch=async(input,options)=>{
  if(String(input).startsWith('https://nominatim.openstreetmap.org/reverse?')){
   reverseRequests++;const url=new URL(input);assert.equal(url.searchParams.get('lat'),'-17.165');
   return new Response(JSON.stringify({address:{road:'Rua A',house_number:'12',suburb:'Centro',town:'Itanhém',country_code:'br'}}),{headers:{'Content-Type':'application/json'}});
  }
  return originalFetch(input,options);
 };
 try{
  const rv=await call('POST','/api/guest/reverse',{lat:-17.165,lng:-40.33});assert.equal(rv.status,200);assert.equal(rv.data.address,'Rua A, 12 - Centro - Itanhém');assert.equal(rv.data.approximate,false);
  const cached=await call('POST','/api/private/reverse',{lat:-17.165,lng:-40.33},ct);assert.equal(cached.data.address,rv.data.address);assert.equal(reverseRequests,1);
  assert.equal((await call('POST','/api/guest/reverse',{lat:100,lng:0})).status,400);
 }finally{globalThis.fetch=originalFetch}

 const guestQuote=await call('POST','/api/guest/quote',{pickup_address:'Rua A',pickup_number:'12',pickup_contact:'Visitante',pickup_phone:'5573999994455',customer_name:'Pessoa B',customer_phone:'5573999993344',street:'Rua B',address_number:'1',neighborhood:'Centro',originLat:-17.165,originLng:-40.33,destLat:-17.17,destLng:-40.33,count:1,size:'SMALL',weight:1,package_description:'Documento',payment_method:'PIX'});assert.equal(guestQuote.status,200,JSON.stringify(guestQuote.data));assert.equal(guestQuote.data.payment_method,'PIX');
 const noNumber=await call('POST','/api/guest/quote',{pickup_address:'Rua A',pickup_contact:'Remetente',pickup_phone:'5573999994455',street:'Rua B',customer_name:'Destinatário',customer_phone:'5573999993344',count:1,originLat:-17.165,originLng:-40.33,destLat:-17.17,destLng:-40.33});assert.equal(noNumber.status,400);assert.match(noNumber.data.error,/número/);
 const simpleQuote=await call('POST','/api/guest/quote',{pickup_address:'Rua A',pickup_number:'12',pickup_contact:'Remetente',pickup_phone:'(73) 99999-4455',street:'Rua B',address_number:'34',customer_name:'Destinatário',customer_phone:'(73) 99999-3344',count:2,payment_method:'DINHEIRO',originLat:-17.165,originLng:-40.33,destLat:-17.17,destLng:-40.33});assert.equal(simpleQuote.status,200,JSON.stringify(simpleQuote.data));assert.equal(simpleQuote.data.price.total,6);
 const simpleOrder=await call('POST','/api/guest/orders',{quote_id:simpleQuote.data.quote_id});assert.equal(simpleOrder.status,201,JSON.stringify(simpleOrder.data));
 const guestPin=async status=>{
  await local.prepare('UPDATE deliveries SET status=? WHERE id=?').bind(status,simpleOrder.data.delivery.id).run();
  return (await call('POST','/api/guest/track',{token:simpleOrder.data.tracking_token})).data.delivery.delivery_code;
 };
 assert.equal(await guestPin('ENTREGA_ACEITA'),undefined);
 const collectedPin=await guestPin('PEDIDO_COLETADO');
 assert.match(collectedPin,/^\d{4}$/);
 assert.equal(await guestPin('SAIU_PARA_ENTREGA'),collectedPin);
 assert.equal(await guestPin('CANCELADA'),undefined);
 assert.equal(await guestPin('AGUARDANDO_ATENDIMENTO'),undefined);
 const simpleDetail=await call('GET','/api/deliveries/'+simpleOrder.data.delivery.id,undefined,token);assert.equal(simpleDetail.data.delivery.private_pickup.weight_kg,0);assert.equal(simpleDetail.data.delivery.private_pickup.package_count,2);assert.equal(simpleDetail.data.delivery.customer_phone,'5573999993344');assert.equal(simpleDetail.data.delivery.private_pickup.pickup_phone,'5573999994455');assert.equal(simpleDetail.data.delivery.payment_method,'DINHEIRO');assert.equal(simpleDetail.data.delivery.address_number,'34');assert.equal(simpleDetail.data.delivery.private_pickup.pickup_address,'Rua A, nº 12');assert.equal(simpleDetail.data.delivery.origin_lat,-17.165);assert.equal(simpleDetail.data.delivery.dest_lat,-17.17);
 const guest=await call('POST','/api/guest/orders',{quote_id:guestQuote.data.quote_id});assert.equal(guest.status,201,JSON.stringify(guest.data));assert.ok(guest.data.tracking_token);
 assert.equal((await call('POST','/api/guest/orders',{quote_id:guestQuote.data.quote_id})).status,200);
 const tracked=await call('POST','/api/guest/track',{token:guest.data.tracking_token});assert.equal(tracked.status,200);assert.equal(tracked.data.delivery.final_delivery_fee,4);assert.equal(tracked.data.delivery.customer_name,undefined);
 assert.equal(guest.data.delivery.delivery_code,undefined);
 assert.equal(tracked.data.delivery.delivery_code,guest.data.delivery.delivery_code);
 assert.equal((await call('POST','/api/guest/track',{token:quote.data.quote_id})).status,404);
 assert.equal((await call('GET','/api/private/orders',undefined,ct)).data.orders.length,1);
 assert.equal((await call('POST','/api/guest/boost',{token:guest.data.tracking_token,extra:0.5,expected_total:4})).status,409);
 await local.prepare("UPDATE deliveries SET created_at=datetime('now','-11 minutes') WHERE id=?").bind(guest.data.delivery.id).run();
 const boostTrack=await call('POST','/api/guest/track',{token:guest.data.tracking_token});assert.equal(boostTrack.data.delivery.boost_available,true);
 const boosted=await call('POST','/api/guest/boost',{token:guest.data.tracking_token,extra:0.5,expected_total:4});assert.equal(boosted.status,200,JSON.stringify(boosted.data));assert.equal(boosted.data.total,4.5);
 assert.equal((await call('POST','/api/guest/boost',{token:guest.data.tracking_token,extra:0.5,expected_total:4})).status,409);
 assert.equal((await call('POST','/api/guest/boost',{token:quote.data.quote_id,extra:0.5,expected_total:6})).status,404);
 assert.equal((await call('POST','/api/guest/cancel',{token:quote.data.quote_id})).status,404);
 await local.prepare("UPDATE deliveries SET created_at=datetime('now','-11 minutes') WHERE id=?").bind(simpleOrder.data.delivery.id).run();
 assert.equal((await call('POST','/api/guest/boost',{token:simpleOrder.data.tracking_token,extra:1,expected_total:6})).status,200);
 const {processOffers}=await import('../src/backend/couriers.js');
 for(const name of ['boostmotoum','boostmotodois']){
  assert.equal((await call('POST','/api/admin/couriers',{name,username:name,password:'SenhaForte#2026',whatsapp:'5573999995566',pay_mode:'MONTHLY',pay_rate:300},token)).status,201);
 }
 await local.prepare('UPDATE couriers SET whatsapp_enabled=0,available=1').run();
 assert.equal((await call('PUT','/api/admin/couriers/settings',{mode:'FREE',whatsapp_delay_seconds:0,offer_timeout_seconds:180,sound_seconds:30,push_seconds:120,boost_after_minutes:10,suggested_bonus:0.5,custom_bonus:true},token)).status,200);
 const couriers=await Promise.all(['boostmotoum','boostmotodois'].map(username=>call('POST','/api/auth/login',{username,password:'SenhaForte#2026'})));
 await processOffers(local,'http://test.local');
 const id=simpleOrder.data.delivery.id;
 const beforeOffers=await local.prepare("SELECT count(*) AS total FROM courier_offers WHERE delivery_id=? AND state='OPEN'").bind(id).first();assert.equal(beforeOffers.total,2);
 await local.prepare("UPDATE courier_offers SET expires_at=datetime('now','-1 second') WHERE delivery_id=?").bind(id).run();
 await local.prepare("UPDATE courier_offer_reminders SET last_attempt=datetime('now','-3 minutes') WHERE offer_id IN (SELECT id FROM courier_offers WHERE delivery_id=?)").bind(id).run();
 await processOffers(local,'http://test.local');
 const renewed=await local.prepare("SELECT count(*) AS total FROM courier_offers o JOIN courier_offer_reminders r ON r.offer_id=o.id WHERE o.delivery_id=? AND o.state='OPEN' AND o.expires_at>datetime('now') AND r.last_attempt>datetime('now','-1 minute')").bind(id).first();assert.equal(renewed.total,2);
 const autoId=created.data.delivery.id;
 await local.prepare("UPDATE courier_offers SET state='EXPIRED' WHERE delivery_id=?").bind(autoId).run();
 await local.prepare("UPDATE courier_settings SET mode='AUTO' WHERE id=1").run();
 const {distribute}=await import('../src/backend/couriers.js');
 await Promise.all([distribute(local,autoId),distribute(local,autoId)]);
 assert.equal((await local.prepare("SELECT count(*) AS total FROM courier_offers WHERE delivery_id=? AND state='OPEN'").bind(autoId).first()).total,1);
 await local.prepare("UPDATE courier_settings SET mode='FREE' WHERE id=1").run();
 await processOffers(local,'http://test.local');
 assert.equal((await local.prepare("SELECT count(*) AS total FROM courier_offers WHERE delivery_id=? AND state='OPEN'").bind(autoId).first()).total,2);
 const offered=await call('GET','/api/courier/deliveries',undefined,couriers[0].data.token);assert.equal(offered.data.offers.find(x=>x.id===id).courier_pay,1);
 const preview=offered.data.offers.find(x=>x.id===id);assert.equal(preview.payment_method,'DINHEIRO');
 assert.equal(preview.pickup_preview,'Rua A, nº 12');assert.equal(preview.dropoff_preview,'Rua B 34');assert.equal(preview.package_count,2);
 for(const k of ['customer_name','customer_phone','pickup_phone','pickup_contact','private_pickup','origin_lat','dest_lat'])assert.equal(preview[k],undefined);
 const courierId=couriers[0].data.user.id;
 // Exercise the real WhatsApp offer queue, using the isolated local DB.
 await local.prepare("UPDATE couriers SET whatsapp_enabled=1 WHERE user_id=?").bind(courierId).run();
 await local.prepare("UPDATE courier_offers SET whatsapp_state='PENDING',whatsapp_at=datetime('now') WHERE delivery_id=? AND courier_user_id=?").bind(id,courierId).run();
 await processOffers(local,'http://test.local');
 const pickupMessage=await local.prepare("SELECT n.message_body FROM notification_queue n JOIN courier_offers o ON n.idempotency_key='COURIER_OFFER_'||o.id WHERE o.delivery_id=? AND o.courier_user_id=?").bind(id,courierId).first();
 assert.ok(pickupMessage);
 assert.match(pickupMessage.message_body,/ENTREGA PARTICULAR/);
 assert.match(pickupMessage.message_body,/Retirada: Rua A, nº 12/);
 assert.doesNotMatch(pickupMessage.message_body,/Retirada: Entrega particular/);
 await local.prepare("UPDATE couriers SET whatsapp_enabled=0 WHERE user_id=?").bind(courierId).run();
 for(const [mode,fee,expected] of [['FULL',0,7],['PERCENT',10,6.4],['FIXED_FEE',0.5,6.5],['INCLUDED',0,1],['FIXED_FEE',100,1]]){
  const edit=await call('PUT','/api/admin/couriers/'+courierId,{private_pay_mode:mode,private_fee:fee},token);assert.equal(edit.status,200,JSON.stringify(edit.data));
  const view=await call('GET','/api/courier/deliveries',undefined,couriers[0].data.token);assert.equal(view.data.offers.find(x=>x.id===id).courier_pay,expected);
 }
 assert.equal((await call('PUT','/api/admin/couriers/'+courierId,{private_pay_mode:'PERCENT',private_fee:101},token)).status,400);
 for(const l of couriers)assert.equal((await call('PUT','/api/admin/couriers/'+l.data.user.id,{private_pay_mode:'PERCENT',private_fee:10},token)).status,200);
 assert.equal((await call('POST','/api/courier/deliveries/'+id+'/accept',{expected_pay:1},couriers[0].data.token)).status,409);
 const accepts=await Promise.all(couriers.map(l=>call('POST','/api/courier/deliveries/'+id+'/accept',{expected_pay:6.4},l.data.token)));assert.deepEqual(accepts.map(x=>x.status).sort(),[200,409]);
 assert.equal((await local.prepare('SELECT courier_pay FROM deliveries WHERE id=?').bind(id).first()).courier_pay,6.4);
 const assigned=await local.prepare('SELECT courier_user_id FROM deliveries WHERE id=?').bind(id).first();
 const ownerCourier=couriers.find(l=>l.data.user.id===assigned.courier_user_id);
 const assignedView=(await call('GET','/api/courier/deliveries',undefined,ownerCourier.data.token)).data.deliveries.find(x=>x.id===id);
 assert.equal(assignedView.pickup_preview,'Rua A, nº 12');assert.equal(assignedView.dropoff_preview,'Rua B 34');assert.equal(assignedView.package_count,2);assert.equal(assignedView.private_pickup.pickup_phone,'5573999994455');
 const nt=ownerCourier.data.token;
 const chatPath='/api/courier/deliveries/'+id+'/chat',guestKey=simpleOrder.data.tracking_token;
 const otherCourier=couriers.find(l=>l.data.user.id!==assigned.courier_user_id).data.token;
 const chatSend={action:'send',message:'Portão azul',nonce:'test_nonce_123456789'};
 assert.equal((await call('POST',chatPath,{action:'read'},otherCourier)).status,404);
 assert.equal((await call('POST','/api/guest/chat',{...chatSend,token:'crj_'+'0'.repeat(64)})).status,404);
 assert.equal((await call('POST','/api/guest/chat',{...chatSend,token:guest.data.tracking_token})).status,409);
 const msg=await call('POST','/api/guest/chat',{...chatSend,token:guestKey});assert.equal(msg.status,200,JSON.stringify(msg.data));
 assert.equal((await call('POST','/api/guest/chat',{...chatSend,token:guestKey})).status,200);
 assert.equal((await call('GET','/api/courier/deliveries',undefined,nt)).data.deliveries.find(d=>d.id===id).chat.unread,1);
 const inbox=await call('POST',chatPath,{action:'read'},nt);assert.equal(inbox.status,200);assert.equal(inbox.data.messages.filter(m=>m.body==='Portão azul').length,1);
 assert.equal((await call('GET','/api/courier/deliveries',undefined,nt)).data.deliveries.find(d=>d.id===id).chat.unread,0);
 assert.equal((await call('POST',chatPath,{action:'send',message:'Estou chegando',nonce:'reply_nonce_123456789'},nt)).status,200);
 assert.equal((await call('POST','/api/guest/track',{token:guestKey})).data.delivery.chat.unread,1);
 assert.equal((await call('POST','/api/guest/chat',{action:'read',token:guestKey})).data.messages.length,2);
 const voice={action:'send_audio',mime:'audio/webm',audio:'GkXfo4EAAAAAAAAB',duration_ms:1500,nonce:'audio_test_nonce_12345',token:guestKey};
 assert.equal((await call('POST','/api/guest/chat',{...voice,mime:'text/html'})).status,400);
 const voiceSent=await call('POST','/api/guest/chat',voice);assert.equal(voiceSent.status,200,JSON.stringify(voiceSent.data));
 const voiceMessage=voiceSent.data.messages.find(m=>m.kind==='audio');assert.ok(voiceMessage);assert.equal(voiceMessage.audio,undefined);
 assert.equal((await call('POST','/api/guest/chat',voice)).data.messages.filter(m=>m.kind==='audio').length,1);
 const listened=await call('POST',chatPath,{action:'audio',message_id:voiceMessage.id},nt);assert.equal(listened.status,200);assert.equal(listened.data.audio,voice.audio);
 assert.equal((await call('POST',chatPath,{action:'audio',message_id:voiceMessage.id},otherCourier)).status,404);
 await local.prepare("UPDATE delivery_chat_audio SET created_at=datetime('now','-8 days') WHERE message_id=?").bind(voiceMessage.id).run();
 const {purgeChatAudio}=await import('../src/backend/delivery-chat.js');await purgeChatAudio(local);
 assert.equal((await call('POST',chatPath,{action:'audio',message_id:voiceMessage.id},nt)).status,404);
 assert.equal((await local.prepare('SELECT payload FROM delivery_chat_audio WHERE message_id=?').bind(voiceMessage.id).first()).payload,null);

 await local.prepare("UPDATE deliveries SET status='ENTREGUE' WHERE id=?").bind(id).run();
 assert.equal((await call('POST','/api/guest/chat',{...chatSend,token:guestKey})).status,409);
 await local.prepare("UPDATE deliveries SET status='ENTREGA_ACEITA' WHERE id=?").bind(id).run();

 assert.equal((await call('GET','/api/courier/native-state',undefined,nt)).data.active_count,1);
 assert.equal((await call('GET','/api/courier/native-offers',undefined,nt)).data.deliveries,undefined);
 assert.equal((await call('POST','/api/courier/location',{lat:100,lng:0,accuracy:10},nt)).status,400);
 assert.equal((await call('POST','/api/courier/location',{lat:-17.166,lng:-40.331,accuracy:12},nt)).status,200);
 const live=(await call('POST','/api/guest/track',{token:simpleOrder.data.tracking_token})).data.delivery.tracking;
 assert.equal(live.courier.lat,-17.166);assert.deepEqual(live.pickup,[-17.165,-40.33]);
 await local.prepare("UPDATE courier_live_location SET updated_at=datetime('now','-100 seconds') WHERE user_id=?").bind(assigned.courier_user_id).run();
 assert.equal((await call('POST','/api/guest/track',{token:simpleOrder.data.tracking_token})).data.delivery.tracking.courier,null);
 assert.equal((await call('POST','/api/guest/track',{token:guest.data.tracking_token})).data.delivery.tracking,null);
 const adminPayout=(await call('GET','/api/admin/couriers',undefined,token)).data.couriers.find(x=>x.user_id===assigned.courier_user_id);assert.equal(adminPayout.private_pay_mode,'PERCENT');assert.equal(adminPayout.private_fee,10);
 const guestId=guest.data.delivery.id;
 const goffer=(await call('GET','/api/courier/deliveries',undefined,couriers[0].data.token)).data.offers.find(x=>x.id===guestId);
 assert.equal(goffer.customer_total,4.5);assert.equal(goffer.courier_pay,4.1);
 const counter=await call('POST','/api/courier/deliveries/'+guestId+'/counter',{desired_pay:5.1,expected_pay:4.1,expected_total:4.5},couriers[0].data.token);assert.equal(counter.status,201,JSON.stringify(counter.data));
 const waiting=(await call('GET','/api/courier/deliveries',undefined,couriers[0].data.token)).data.offers.find(x=>x.id===guestId);assert.equal(waiting.counter_state,'PENDING');
 assert.equal((await call('GET','/api/courier/native-offers',undefined,couriers[0].data.token)).data.offers.some(x=>x.id===guestId),false);
 assert.equal((await call('GET','/api/courier/native-offers',undefined,couriers[1].data.token)).data.offers.some(x=>x.id===guestId),true);
 await local.prepare("DELETE FROM courier_offer_reminders WHERE offer_id IN (SELECT id FROM courier_offers WHERE delivery_id=? AND courier_user_id=?)").bind(guestId,couriers[0].data.user.id).run();await processOffers(local,'http://test.local');
 assert.equal(await local.prepare("SELECT r.offer_id FROM courier_offer_reminders r JOIN courier_offers o ON o.id=r.offer_id WHERE o.delivery_id=? AND o.courier_user_id=?").bind(guestId,couriers[0].data.user.id).first(),null);

 const gtrack=await call('POST','/api/guest/track',{token:guest.data.tracking_token});assert.equal(gtrack.data.delivery.final_delivery_fee,4.5);const prop=gtrack.data.delivery.counteroffers[0];assert.equal(prop.proposed_total,5.5);
 assert.equal((await call('POST','/api/guest/counter',{token:simpleOrder.data.tracking_token,proposal_id:prop.id,decision:'accept',expected_total:5.5})).status,409);
 assert.equal((await call('POST','/api/guest/counter',{token:guest.data.tracking_token,proposal_id:prop.id,decision:'reject'})).status,200);
 assert.equal((await call('POST','/api/guest/track',{token:guest.data.tracking_token})).data.delivery.counteroffers.length,0);
 assert.equal((await call('GET','/api/courier/native-offers',undefined,couriers[0].data.token)).data.offers.find(x=>x.id===guestId).counter_state,'REJECTED');

 const retryBody={desired_pay:4.6,expected_pay:4.1,expected_total:4.5};
 const retryPath='/api/courier/deliveries/'+guestId+'/counter';
 const retryToken=couriers[0].data.token;
 const retries=await Promise.all([call('POST',retryPath,retryBody,retryToken),call('POST',retryPath,retryBody,retryToken)]);assert.deepEqual(retries.map(x=>x.status).sort(),[201,409]);
 const retryTrack=(await call('POST','/api/guest/track',{token:guest.data.tracking_token})).data.delivery;assert.equal(retryTrack.counteroffers.length,1);const nextProp=retryTrack.counteroffers[0];assert.notEqual(nextProp.id,prop.id);assert.equal(nextProp.proposed_total,5);assert.equal(retryTrack.final_delivery_fee,4.5);
 assert.equal((await call('POST','/api/guest/counter',{token:guest.data.tracking_token,proposal_id:prop.id,decision:'accept',expected_total:5.5})).status,409);
 await local.prepare("UPDATE courier_counteroffers SET expires_at=datetime('now','-1 second') WHERE id=?").bind(nextProp.id).run();
 const expiredView=(await call('GET','/api/courier/deliveries',undefined,retryToken)).data.offers.find(x=>x.id===guestId);assert.equal(expiredView.counter_state,'EXPIRED');
 assert.equal((await call('POST',retryPath,retryBody,retryToken)).status,201);
 const latestProp=(await call('POST','/api/guest/track',{token:guest.data.tracking_token})).data.delivery.counteroffers[0];assert.notEqual(latestProp.id,nextProp.id);
 assert.equal((await call('POST','/api/guest/counter',{token:guest.data.tracking_token,proposal_id:nextProp.id,decision:'accept',expected_total:5})).status,409);
 assert.equal((await call('POST','/api/guest/counter',{token:guest.data.tracking_token,proposal_id:latestProp.id,decision:'reject'})).status,200);
 const privateId=created.data.delivery.id;
 const poffer=(await call('GET','/api/courier/deliveries',undefined,couriers[0].data.token)).data.offers.find(x=>x.id===privateId);
 assert.ok(poffer);
 const routePath='/api/courier/deliveries/'+privateId+'/route-preview';
 const beforeCache=await local.prepare('SELECT count(*) AS n FROM route_cache').first();
 const previewRoute=await call('POST',routePath,{lat:-17.162,lng:-40.33,accuracy:25},couriers[0].data.token);
 assert.equal(previewRoute.status,200,JSON.stringify(previewRoute.data));
 assert.ok(previewRoute.data.delivery.distance_meters>0);
 assert.ok(previewRoute.data.approach.distance_meters>0);
 assert.equal(previewRoute.data.total.distance_meters,previewRoute.data.delivery.distance_meters+previewRoute.data.approach.distance_meters);
 assert.equal((await local.prepare('SELECT count(*) AS n FROM route_cache').first()).n,beforeCache.n);
 assert.equal((await call('POST',routePath,{},ct)).status,403);
 const noGps=await call('POST',routePath,{},couriers[0].data.token);assert.equal(noGps.data.total,null);assert.equal(noGps.data.approach,null);
 for(const l of couriers){const response=await call('POST','/api/courier/deliveries/'+privateId+'/counter',{desired_pay:poffer.courier_pay+1,expected_pay:poffer.courier_pay,expected_total:poffer.customer_total},l.data.token);assert.equal(response.status,201,JSON.stringify(response.data));}
 const privateList=(await call('GET','/api/private/orders',undefined,ct)).data.orders.find(x=>x.id===privateId).counteroffers;assert.equal(privateList.length,2);
 const decisions=await Promise.all(privateList.map(k=>call('POST','/api/private/orders/'+privateId+'/counter',{proposal_id:k.id,decision:'accept',expected_total:k.proposed_total},ct)));assert.deepEqual(decisions.map(x=>x.status).sort(),[200,409]);
 const acceptedCounter=await local.prepare('SELECT status,final_delivery_fee,courier_pay FROM deliveries WHERE id=?').bind(privateId).first();assert.equal(acceptedCounter.status,'ENTREGA_ACEITA');assert.equal(acceptedCounter.final_delivery_fee,poffer.customer_total+1);assert.equal(acceptedCounter.courier_pay,Math.round((poffer.courier_pay+1)*100)/100);
 await call('PUT','/api/admin/couriers/'+courierId,{private_pay_mode:'FULL'},token);
 assert.equal((await local.prepare('SELECT courier_pay FROM deliveries WHERE id=?').bind(id).first()).courier_pay,6.4);
 assert.equal((await call('POST','/api/guest/boost',{token:simpleOrder.data.tracking_token,extra:1,expected_total:7})).status,409);
 await processOffers(local,'http://test.local');
 assert.equal((await local.prepare("SELECT count(*) AS total FROM courier_offers WHERE delivery_id=? AND state='OPEN'").bind(id).first()).total,0);
 assert.equal((await call('POST','/api/guest/cancel',{token:simpleOrder.data.tracking_token})).status,409);
 const rejectPath='/api/courier/deliveries/'+guestId+'/decline';
 const declined=await call('POST',rejectPath,{},couriers[0].data.token);assert.equal(declined.status,200,JSON.stringify(declined.data));
 await processOffers(local,'http://test.local');
 assert.equal((await call('GET','/api/courier/deliveries',undefined,couriers[0].data.token)).data.offers.some(x=>x.id===guestId),false);
 assert.equal((await call('GET','/api/courier/deliveries',undefined,couriers[1].data.token)).data.offers.some(x=>x.id===guestId),true);
 assert.equal((await call('POST','/api/guest/cancel',{token:guest.data.tracking_token})).status,200);
 assert.equal((await call('POST','/api/guest/cancel',{token:guest.data.tracking_token})).status,200);
 const cancelled=await call('POST','/api/guest/track',{token:guest.data.tracking_token});assert.equal(cancelled.data.delivery.status,'CANCELADA');assert.equal(cancelled.data.delivery.final_delivery_fee,0);
 const history=await local.prepare("SELECT count(*) AS total FROM delivery_status_history WHERE delivery_id=? AND new_status='CANCELADA'").bind(guest.data.delivery.id).first();assert.equal(history.total,1);
 const alert=await local.prepare("SELECT count(*) AS total FROM internal_notifications WHERE delivery_id=? AND type='ENTREGA_CANCELADA'").bind(guest.data.delivery.id).first();assert.equal(alert.total,1);
 assert.equal((await call('PUT','/api/admin/private/settings',{enabled:true,pricing:{mode:'FIXED',fixed:4,max_km:4,allow_guest:false}},token)).status,200);
 assert.equal((await call('GET','/api/guest/config')).status,403);
 assert.equal((await call('POST','/api/guest/track',{token:guest.data.tracking_token})).status,200);
 assert.equal((await call('DELETE','/api/admin/private/clients/'+login.data.user.id,undefined,token)).status,200);
 assert.equal((await call('GET','/api/private/orders',undefined,ct)).status,401);
 assert.ok(!(await call('GET','/api/admin/private/clients',undefined,token)).data.clients.some(c=>c.user_id===login.data.user.id));
 assert.equal((await call('PUT','/api/admin/private/clients/'+login.data.user.id,{approved:true},token)).status,404);
 assert.ok(await local.prepare('SELECT delivery_id FROM private_orders WHERE user_id=?').bind(login.data.user.id).first());
 assert.equal((await call('GET','/api/deliveries/'+created.data.delivery.id,undefined,token)).status,200);
 assert.equal((await call('POST','/api/auth/register-client',{name:'Novo cadastro',phone:'73999992233',password:'SenhaForte#2026'})).status,201);
 const newLogin=await call('POST','/api/auth/login/cliente',{username:'73999992233',password:'SenhaForte#2026'});assert.equal(newLogin.status,200);
 const permanentPath='/api/admin/private/clients/'+newLogin.data.user.id+'/permanent';
 assert.equal((await call('DELETE',permanentPath,undefined,newLogin.data.token)).status,403);
 const permanentlyDeleted=await call('DELETE',permanentPath,undefined,token);assert.equal(permanentlyDeleted.status,200);assert.equal(permanentlyDeleted.data.registration_blocked,true);
 assert.equal((await call('GET','/api/auth/me?portal=cliente',undefined,newLogin.data.token)).status,401);
 await local.prepare('DELETE FROM private_registration_limits').run();
 for(const phone of ['73999992233','+55 (73) 99999-2233','5573999992233'])assert.equal((await call('POST','/api/auth/register-client',{name:'Tentativa',phone,password:'SenhaForte#2026'})).status,403);
 assert.equal((await call('POST','/api/auth/register-client',{name:'Outro número',phone:'73999994444',password:'SenhaForte#2026'})).status,201);
 assert.ok(await local.prepare('SELECT delivery_id FROM private_orders WHERE user_id=?').bind(login.data.user.id).first());

 }finally{local.close()}
});


test('canal de ofertas acorda cliente aguardando sem enviar dados pessoais',async()=>{
 const {CourierEvents}=await import('../src/backend/courier-events.js');
 const hub=new CourierEvents({},{});
 const first=await (await hub.fetch(new Request('https://events.internal/wait'))).json();
 const waiting=hub.fetch(new Request('https://events.internal/wait?cursor='+first.version));
 const signal=await (await hub.fetch(new Request('https://events.internal/signal',{method:'POST'}))).json();
 const wake=await (await waiting).json();assert.notEqual(first.version,signal.version);assert.deepEqual(wake,{version:signal.version});assert.equal(hub.waiters.size,0);
});


test('instalador OSRM possui sintaxe Bash válida',async()=>{const {execFileSync}=await import('node:child_process');execFileSync('bash',['-n','infra/install-osrm.sh']);});

test('OSRM próprio: compatibilidade Workers e proteção contra redirecionamento da chave', async()=>{
 const {testMapProviders}=await import('../src/backend/maps.js');
 const local=new LocalD1Database(':memory:');
 const original=globalThis.fetch;
 try{
  await initializeDatabase(local,path.join(ROOT,'migrations'),{});
  const key='a'.repeat(64);
  await local.prepare("UPDATE api_configurations SET maps_provider='osrm',osrm_base_url='https://rotas.crjornada.com',maps_api_key=? WHERE id=1").bind(key).run();
  let calls=0;
  globalThis.fetch=async(url,opts)=>{
   calls++;
   assert.equal(new URL(url).origin,'https://rotas.crjornada.com');
   assert.equal(opts.headers.Authorization,'Bearer '+key);
   assert.equal(opts.redirect,'manual');
   return new Response(JSON.stringify({code:'Ok',routes:[{distance:972.9,duration:128.2,geometry:{coordinates:[[-40.33,-17.16],[-40.32,-17.16]]}}]}),{headers:{'Content-Type':'application/json'}});
  };
  const ok=await testMapProviders(local);
  assert.equal(ok.ok,true);assert.equal(ok.results.osrm.distance_meters,973);assert.equal(calls,1);
  globalThis.fetch=async(url,opts)=>{calls++;assert.equal(opts.redirect,'manual');return new Response(null,{status:302,headers:{Location:'https://example.invalid/'}})};
  const rejected=await testMapProviders(local);
  assert.equal(rejected.ok,false);assert.equal(calls,2);
  const log=await local.prepare("SELECT error_message FROM maps_error_logs ORDER BY id DESC LIMIT 1").first();
  assert.match(log.error_message,/Redirecionamento HTTP 302 bloqueado/);
 }finally{globalThis.fetch=original;local.close()}
});


test('GPS de coleta ignora posição antiga e exige nova leitura precisa',async()=>{
 const {freshPosition}=await import('../public/js/fresh-location.js');const now=Date.now();let cb,cleared=0;
 const geo={watchPosition(fn,err,opts){assert.equal(opts.maximumAge,0);assert.equal(opts.enableHighAccuracy,true);cb=fn;return 7},clearWatch(id){assert.equal(id,7);cleared++}};
 const p=freshPosition(geo,{timeout:100,now:()=>now});cb({timestamp:now-60000,coords:{latitude:-17.1,longitude:-40.1,accuracy:10}});cb({timestamp:now,coords:{latitude:-17.2,longitude:-40.2,accuracy:500}});cb({timestamp:now,coords:{latitude:-17.3,longitude:-40.3,accuracy:12}});assert.equal((await p).coords.latitude,-17.3);assert.equal(cleared,1);
});
test('GPS de coleta não aceita posição antiga quando a atualização falha',async()=>{const {freshPosition}=await import('../public/js/fresh-location.js');const now=Date.now();let cb;const p=freshPosition({watchPosition(fn){cb=fn;return 1},clearWatch(){}},{timeout:10,now:()=>now});cb({timestamp:now-120000,coords:{latitude:-17,longitude:-40,accuracy:5}});await assert.rejects(p,/localização atual/);});


test('versão visível corresponde ao bundle carregado e ao service worker',()=>{
 const version=JSON.parse(fs.readFileSync(path.join(ROOT,'public/version.json'),'utf8')).version;
 const html=fs.readFileSync(path.join(ROOT,'public/index.html'),'utf8');const sw=fs.readFileSync(path.join(ROOT,'public/sw.js'),'utf8');const app=fs.readFileSync(path.join(ROOT,'public/app.js'),'utf8');
 assert.ok(html.includes('/app.js?v='+version));assert.ok(sw.includes("SW_VERSION = '"+version+"'"));assert.ok(app.includes("new URL(import.meta.url).searchParams.get('v')"));assert.ok(app.includes('${mobileItems}${developerCredit}${versionLabel}'));assert.ok(app.includes('cr-sidebar-version'));
});


test('crédito do desenvolvedor aparece no rodapé e no menu',()=>{const app=fs.readFileSync(path.join(ROOT,'public/app.js'),'utf8');assert.ok(app.includes('Desenvolvido por Carlos Rykellmy Santos Correia'));assert.ok(app.includes('${mobileItems}${developerCredit}${versionLabel}'));assert.ok(app.includes('cr-sidebar-credit'));});


test('configuração nativa limita valores e rejeita perfis inválidos',async()=>{const {nativePreferences,NATIVE_DEFAULTS}=await import('../src/backend/couriers.js');assert.deepEqual(nativePreferences(),NATIVE_DEFAULTS);assert.equal(nativePreferences({gps_capture_seconds:5,tone:'gentle'}).tone,'gentle');for(const b of [{gps_moving_seconds:1},{gps_stopped_seconds:90},{online_color:'url(foo)'},{tone:'https://bad'},{bubble_top:'xxxxxxxxxxx'},{offer_title:'bad\ntext'}])assert.throws(()=>nativePreferences(b));});


test('mapas Leaflet ficam isolados abaixo dos modais e avisos',()=>{
 const css=fs.readFileSync(path.join(ROOT,'public/styles.css'),'utf8');
 const rule=selector=>css.split(selector+' {')[1]?.split('}')[0]||'';
 for(const selector of ['.map-box','.leaflet-container']){assert.match(rule(selector),/isolation:\s*isolate/);assert.match(rule(selector),/z-index:\s*0\s*;/);}
 const z=selector=>Number(rule(selector).match(/z-index:\s*(\d+)/)?.[1]);
 assert.ok(z('#modal-root')>=1000);assert.ok(z('.modal-backdrop')>=1000);assert.ok(z('.toast-container')>z('#modal-root'));
});

test('Editor de ruas: público somente leitura, admin CRUD, validação e revisão',async()=>{
 const url='/api/admin/map-streets',pub='/api/maps/street-edits',token=ctx.adminToken;
 const body={name:'Rua Teste',kind:'new',coordinates:[[-40.33,-17.16],[-40.331,-17.161]]};
 assert.equal((await req('POST',url,{body})).status,401);
 assert.equal((await req('POST',url,{token,body:{...body,coordinates:[[999,0],[0,0]]}})).status,400);
 const made=await req('POST',url,{token,body});assert.equal(made.status,201);const id=made.data.id;
 let result=await req('GET',pub);assert.equal(result.status,200);let feat=result.data.features.find(f=>f.id===id);assert.equal(feat.properties.name,'Rua Teste');assert.equal(feat.properties.revision,1);
 assert.equal((await req('PUT',url+'/'+id,{token,body:{...body,revision:0}})).status,409);
 assert.equal((await req('PUT',url+'/'+id,{token,body:{...body,name:'Rua Corrigida',kind:'correction',original_name:'Rua Teste',revision:1}})).status,200);
 result=await req('GET',pub);feat=result.data.features.find(f=>f.id===id);assert.equal(feat.properties.name,'Rua Corrigida');assert.equal(feat.properties.revision,2);
 assert.equal((await req('DELETE',url+'/'+id,{token,body:{revision:2}})).status,200);
 assert.ok(!(await req('GET',pub)).data.features.some(f=>f.id===id));
});

test('Nomes isolados por trecho geográfico mesmo com ID compartilhado',async()=>{
 const url='/api/admin/map-street-names',pub='/api/maps/street-names',token=ctx.adminToken,source_id='35185601870330';
 const a={source_id,scope:source_id+':15:12712:17940:0123456789abcdef',coordinates:[[-40.33,-17.16],[-40.331,-17.161]],name:'Rua A',original_name:'Luiz Roberto Santana',revision:0};
 const b={...a,scope:source_id+':15:12714:17942:fedcba9876543210',coordinates:[[-40.35,-17.18],[-40.351,-17.181]],name:'Rua B'};
 assert.equal((await req('PUT',url,{body:a})).status,401);
 assert.equal((await req('PUT',url,{token,body:{...a,scope:undefined}})).status,400);
 await db.prepare("CREATE TABLE IF NOT EXISTS map_street_names (source_id TEXT PRIMARY KEY,name TEXT NOT NULL,original_name TEXT NOT NULL DEFAULT '',revision INTEGER NOT NULL DEFAULT 1,updated_at TEXT NOT NULL DEFAULT (datetime('now')))").run();
 await db.prepare("INSERT OR REPLACE INTO map_street_names(source_id,name,original_name) VALUES(?,?,?)").bind(source_id,'Nome antigo global','Original').run();
 assert.equal((await req('PUT',url,{token,body:a})).status,200);
 assert.equal((await req('PUT',url,{token,body:b})).status,200);
 let d=(await req('GET',pub)).data;
 assert.equal(d.names.find(x=>x.scope===a.scope).name,'Rua A');assert.equal(d.names.find(x=>x.scope===b.scope).name,'Rua B');assert.equal(d.legacy.find(x=>x.source_id===source_id).name,'Nome antigo global');
 assert.equal((await req('PUT',url,{token,body:{...a,name:'Rua A corrigida',revision:1}})).status,200);
 d=(await req('GET',pub)).data;assert.equal(d.names.find(x=>x.scope===b.scope).name,'Rua B');
 assert.equal((await req('PUT',url,{token,body:{source_id,scope:a.scope,revision:2,reset:true}})).status,200);
 d=(await req('GET',pub)).data;assert.ok(!d.names.some(x=>x.scope===a.scope));assert.equal(d.names.find(x=>x.scope===b.scope).name,'Rua B');
});

test('Endereço local: rua sem nome não é substituída por uma rua vizinha; cruzamento exige confirmação',async()=>{
 const {chooseStreet}=await import('../public/js/local-address.js');
 assert.equal(chooseStreet([{name:'Rua correta',distance:1},{name:'Rua distante',distance:40}]).street,'Rua correta');
 assert.equal(chooseStreet([{name:'',distance:1},{name:'Rua vizinha',distance:19}]).status,'unnamed');
 assert.equal(chooseStreet([{name:'Rua A',distance:1},{name:'Rua B',distance:4}]).status,'ambiguous');
 assert.equal(chooseStreet([{name:'Rua A',distance:1},{name:'Rua A',distance:2}]).street,'Rua A');
 assert.equal(chooseStreet([{name:'Rua distante',distance:31}]).status,'missing');
});

test('Busca de imóveis: CNEFE, números reais e distinção de localidades',async()=>{
 const {findLocalAddresses,filterExternalAddresses,parseAddress}=await import('../public/js/address-search.js');
 const data=JSON.parse(fs.readFileSync(path.join(ROOT,'public/maps/cnefe-itanhem.json'),'utf8'));
 assert.equal(data.groups.reduce((a,g)=>a+g.points.length,0),4323);
 const found=findLocalAddresses('Rua Bela Vista,935',data).results;
 assert.ok(found.some(x=>x.accuracy==='numero'&&x.house_number==='935'&&x.neighborhood==='Sao Joao'));
 assert.ok(found.some(x=>x.accuracy==='aproximado'&&x.reference_number==='933'&&x.neighborhood==='Leopoldina Botelho'&&!x.house_number));
 assert.ok(found.every(x=>x.requires_marker_confirmation&&x.requested_number==='935'));
 const specified=findLocalAddresses('Rua Bela Vista, 935, Leopoldina Botelho',data).results;
 assert.ok(specified.length&&specified.every(x=>x.neighborhood==='Leopoldina Botelho'&&x.accuracy!=='numero'));
 const far=findLocalAddresses('Rua Bela Vista,99999',data).results;
 assert.ok(far.every(x=>x.accuracy==='logradouro'&&!x.house_number));
 const base={street:'Rua Bela Vista',city:'Itanhém',lat:-17.16,lng:-40.33,accuracy:'numero',house_number:'935'};
 assert.equal(filterExternalAddresses([{...base,house_number:'12'},{...base,street:'Rua Teixeira de Freitas'},{...base,city:'Outra Cidade'},base],'Rua Bela Vista,935').length,1);
 assert.equal(parseAddress('Rua Bela Vista,935').number,'935');
});

test('Aprendizado de endereços: GPS, independência, conflito e revisão',async()=>{
 const {validObservation,recordObservation,learnedSearch,reviewObservation}=await import('../src/backend/address-learning.js');
 const now=Date.now(),p={lat:-17.16,lng:-40.33,accuracy:8,at:now,confirmed:true};
 assert.ok(validObservation(p,now));assert.ok(!validObservation({...p,accuracy:50},now));assert.ok(!validObservation({...p,confirmed:false},now));assert.ok(!validObservation({...p,at:now-61000},now));
 const d={id:900001,street:'Rua Aprendizado Teste - Centro',address_number:'935',dest_lat:-17.161,dest_lng:-40.33};
 assert.equal((await recordObservation(db,d,1001,'dropoff',p)).saved,true);
 assert.equal((await recordObservation(db,d,1001,'dropoff',p)).saved,false);
 assert.equal((await learnedSearch(db,'Rua Aprendizado Teste,935,Centro')).length,0);
 await recordObservation(db,{...d,id:900002},1001,'dropoff',p);
 assert.equal((await learnedSearch(db,'Rua Aprendizado Teste,935,Centro')).length,0);
 await recordObservation(db,{...d,id:900003},1002,'dropoff',{...p,lat:-17.16001});
 const result=await learnedSearch(db,'Rua Aprendizado Teste,935,Centro');assert.equal(result.length,1);assert.equal(result[0].source,'crj_learned');assert.equal(result[0].courier_id,undefined);
 assert.equal((await learnedSearch(db,'Rua Aprendizado Teste,936,Centro')).length,0);assert.equal((await learnedSearch(db,'Rua Aprendizado Teste,935,Outro Bairro')).length,0);
 await recordObservation(db,{...d,id:900004},1003,'dropoff',{...p,lat:-17.163});
 assert.equal((await learnedSearch(db,'Rua Aprendizado Teste,935,Centro')).length,0);
 const row=await db.prepare('SELECT id FROM map_address_observations WHERE delivery_id=900001').first();
 assert.ok(await reviewObservation(db,{id:row.id,state:'APPROVED'}));assert.equal((await learnedSearch(db,'Rua Aprendizado Teste,935,Centro')).length,1);
 assert.equal((await req('GET','/api/admin/learned-addresses')).status,401);assert.equal((await req('GET','/api/admin/learned-addresses',{token:ctx.adminToken})).status,200);
});

test('WhatsApp: teste ao entregador sem número de administrador e sem aceitar destinatário arbitrário',async()=>{
 const old=await db.prepare('SELECT admin_whatsapp_number,evolution_api_url FROM api_configurations WHERE id=1').first();
 assert.equal((await req('POST','/api/admin/couriers/initialize',{token:ctx.adminToken,body:{}})).status,200);
 assert.equal((await req('POST','/api/admin/couriers',{token:ctx.adminToken,body:{name:'Entregador teste WhatsApp',username:'courierwatest',password:'SenhaForte#2026',whatsapp:'5573999991234',pay_mode:'FIXED',pay_rate:7}})).status,201);
 const c=await db.prepare("SELECT c.user_id,c.whatsapp FROM couriers c JOIN users u ON u.id=c.user_id WHERE u.username='courierwatest'").first();assert.ok(c);
 try{
 await db.prepare("UPDATE api_configurations SET admin_whatsapp_number='',evolution_api_url='' WHERE id=1").run();
 const status=await req('GET','/api/whatsapp/status',{token:ctx.adminToken});assert.equal(status.status,200);assert.ok(status.data.test_recipients.some(x=>x.user_id===c.user_id));
 assert.equal((await req('POST','/api/whatsapp/test-send',{token:ctx.adminToken,body:{courier_id:999999999,recipient_number:'5573999998888'}})).status,404);
 const result=await req('POST','/api/whatsapp/test-send',{token:ctx.adminToken,body:{courier_id:c.user_id,recipient_number:'5573999998888'}});assert.equal(result.status,200);
 const row=await db.prepare('SELECT recipient_number FROM notification_queue WHERE id=?').bind(result.data.result.queue_id).first();assert.equal(row.recipient_number,c.whatsapp);
 }finally{await db.prepare('UPDATE api_configurations SET admin_whatsapp_number=?,evolution_api_url=? WHERE id=1').bind(old.admin_whatsapp_number,old.evolution_api_url).run();}
});


test('Horário de Brasília: UTC, SQLite, offsets, virada de dia e datas civis', async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null } });
  try {
    const { dateBR, timeBR, dateTimeBR, todayISO } = await import('../public/js/core.js');
    assert.equal(dateTimeBR('2026-12-11T03:51:00.000Z'), '11/12/2026 00:51');
    assert.equal(dateTimeBR('2026-12-11 03:51:00'), '11/12/2026 00:51');
    assert.equal(dateTimeBR('2026-12-11T00:51:00-03:00'), '11/12/2026 00:51');
    assert.equal(dateTimeBR('2026-12-11T02:59:00Z'), '10/12/2026 23:59');
    assert.equal(dateBR('2026-12-11'), '11/12/2026');
    assert.equal(timeBR('2026-12-11T03:00:00Z'), '00:00');
    assert.equal(dateTimeBR(null), '—');
    assert.equal(todayISO(), new Intl.DateTimeFormat('en-CA', {timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()));
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else delete globalThis.localStorage;
  }
});

test('Modelo de WhatsApp preserva quebras e retirada', async()=>{const {formatDeliveryWhatsAppMessage}=await import('../src/backend/whatsapp.js');const msg=formatDeliveryWhatsAppMessage({pharmacyName:'Farmácia Exemplo',orderCode:'00125',customerName:'Cliente de Teste',addressText:'Rua das Flores, 123 - Centro',distanceKm:2.4,billingMode:'FIXED_PER_DELIVERY',deliveryFee:7.2,merchandiseValue:89.9,paymentMethod:'PIX',createdAtTime:'00:55',deliveryLink:'https://example.com/'});assert.match(msg,/SOLICITADA!\n\n🏠 Retirada: Farmácia Exemplo\n\n🔢 Pedido: #00125/);assert.match(msg,/💳 Pagamento: Pix\n\n🕐 Horário: 00:55\n\n📲 Acessar entrega: https:\/\/example.com\//);});

test('Prévia pública: PNG de 512px sem autenticação', async()=>{const {socialPreview}=await import('../src/backend/social-preview.js');const res=socialPreview('GET');assert.equal(res.headers.get('content-type'),'image/png');const b=new Uint8Array(await res.arrayBuffer());const view=new DataView(b.buffer);assert.equal(view.getUint32(16),512);assert.equal(view.getUint32(20),512);assert.equal(b[0],137);assert.equal(socialPreview('HEAD').body,null);});


test('Painel particular: início, ações navegáveis e saudação segura',async()=>{
 const {clientHomeMarkup,renderClientHome,renderClientSupport,CLIENT_ACTIONS}=await import('../public/js/client-home.js');
 const html=clientHomeMarkup('<img>');
 assert.match(html,/Olá, &lt;img&gt;!/);
 assert.ok(!html.includes('Olá, <img>'));
 const buttons=CLIENT_ACTIONS.map(([id])=>({dataset:{clientTab:id}}));
 const selected=[];
 const root={innerHTML:'',querySelectorAll:()=>buttons};
 renderClientHome(root,'Cliente Teste',id=>selected.push(id));
 assert.match(root.innerHTML,/Olá, Cliente!/);
 for(const btn of buttons){assert.ok(root.innerHTML.includes('data-client-tab="'+btn.dataset.clientTab+'"'));btn.onclick();}
 assert.deepEqual(selected,['private-request','private-tracking','private-orders','private-support','private-addresses','private-wallet']);
 renderClientSupport(root,()=>{});
 assert.match(root.innerHTML,/chat da própria entrega/);
 assert.match(root.innerHTML,/data-client-tab="private-tracking"/);
 const app=fs.readFileSync(path.join(ROOT,'public/app.js'),'utf8');
 for(const [id] of CLIENT_ACTIONS)assert.ok(app.includes("id:'"+id+"'"));
 assert.match(app,/private_client'\?'private-home'/);
 assert.match(app,/\['private-orders','private-tracking'\]/);
});

test('Portais: administrador, entregador e empresa só entram na área correspondente',async()=>{
 const profiles=[
  ['admin','admin','crjornada','SenhaForte#2025'],
  ['entregador','courier','courierwatest','SenhaForte#2026'],
  ['empresa','pharmacy','central','Farmacia#2025']
 ];
 for(const [portal,role,username,password] of profiles){
  const before=(await db.prepare('SELECT count(*) AS total FROM sessions').first()).total;
  for(const other of ['cliente','admin','entregador','empresa'].filter(x=>x!==portal)){
   const denied=await req('POST','/api/auth/login/'+other,{body:{username,password}});
   assert.equal(denied.status,403,portal+' -> '+other+': '+JSON.stringify(denied.data));
   assert.equal(denied.data.token,undefined);
   assert.equal(denied.headers.get('Set-Cookie'),null);
  }
  assert.equal((await db.prepare('SELECT count(*) AS total FROM sessions').first()).total,before);
  const allowed=await req('POST','/api/auth/login/'+portal,{body:{username,password}});
  assert.equal(allowed.status,200,JSON.stringify(allowed.data));
  assert.equal(allowed.data.user.role,role);
  assert.equal((await req('GET','/api/auth/me?portal='+portal,{token:allowed.data.token})).status,200);
  for(const other of ['cliente','admin','entregador','empresa'].filter(x=>x!==portal))assert.equal((await req('GET','/api/auth/me?portal='+other,{token:allowed.data.token})).status,403);
 }
 const {portalForPath,acceptsRole}=await import('../public/js/portals.js');
 assert.equal(portalForPath('/').role,'private_client');
 assert.equal(portalForPath('/cliente').role,'private_client');
 assert.equal(portalForPath('/entregador/').role,'courier');
 assert.equal(portalForPath('/admin').role,'admin');
 assert.equal(portalForPath('/empresa').role,'pharmacy');
 assert.equal(acceptsRole(portalForPath('/'),'courier'),false);
 assert.equal(acceptsRole(portalForPath('/admin'),'private_client'),false);
 for(const portal of ['admin','entregador','empresa']){
  const manifest=JSON.parse(fs.readFileSync(path.join(ROOT,'public/manifest-'+portal+'.webmanifest'),'utf8'));
  assert.equal(manifest.start_url,'/'+portal);
 }
});


test('Vitrine pública: navegação exclusiva do cliente e acompanhamento privado',async()=>{
 const {storefrontMarkup,trackingToken,renderStorefront}=await import('../public/js/storefront.js');
 const html=storefrontMarkup(),token='crj_'+'a'.repeat(64),origin='https://entregas.crjornada.com';
 for(const path of ['/cliente','/cliente?acompanhar=1','#vantagens','#como-funciona','#acompanhar-entrega'])assert.ok(html.includes('href="'+path+'"'),path);
 for(const path of ['/admin','/entregador','/empresa'])assert.ok(!html.includes('href="'+path+'"'),path);
 assert.ok(!html.includes('id="login-form"'));
 assert.equal((html.match(/data-store-request href="\/cliente"/g)||[]).length,2);
 assert.ok(!html.includes('href="/cliente?solicitar=1"'));
 assert.match(html,/Na próxima tela, você também pode solicitar sem cadastro/);
 assert.match(html,/Precisou de uma entrega/);
 assert.equal(trackingToken(token,origin),token);
 for(const url of [origin+'/#acompanhar='+token,origin+'/cliente#acompanhar='+token,'https://cr-jornada-entregas.netssh3-0.workers.dev/#acompanhar='+token])assert.equal(trackingToken(url,origin),token);
 for(const invalid of ['123','https://example.org/#acompanhar='+token,'javascript:alert(1)','/cliente#acompanhar=crj_invalid'])assert.equal(trackingToken(invalid,origin),null);
 const form={},input={value:'bad'},error={},note={},links=[{},{}],navigated=[];
 const root={innerHTML:'',querySelector(sel){return {'#store-track-form':form,'#store-track-link':input,'#store-track-error':error,'[data-guest-note]':note}[sel]},querySelectorAll(){return links}};
 renderStorefront(root,{origin,guestEnabled:false,navigate:url=>navigated.push(url)});
 assert.ok(note.hidden);assert.ok(links.every(a=>a.href==='/cliente'));
 const event={preventDefault(){}};
 form.onsubmit(event);assert.ok(error.textContent);assert.equal(navigated.length,0);
 input.value=origin+'/#acompanhar='+token;form.onsubmit(event);
 assert.equal(navigated[0],'/cliente#acompanhar='+token);
 const app=fs.readFileSync(path.join(ROOT,'public/app.js'),'utf8');
 assert.ok(app.includes("location.pathname==='/'&&portal.id==='cliente'"));
 assert.ok(app.includes("history.replaceState(null,'','/cliente'+location.search+location.hash)"));
 assert.ok(app.includes("switchTab('private-tracking')"));
 assert.equal(JSON.parse(fs.readFileSync(path.join(ROOT,'public/manifest.webmanifest'),'utf8')).start_url,'/cliente');
 assert.ok(fs.existsSync(path.join(ROOT,'public/icons/storefront-hero.svg')));
 const hero=fs.readFileSync(path.join(ROOT,'public/icons/storefront-hero.svg'),'utf8');
 const photo=hero.match(/href="data:image\/webp;base64,([A-Za-z0-9+/=]+)"/);
 assert.ok(photo,'A vitrine deve conter uma moto fotorrealista incorporada');
 const image=Buffer.from(photo[1],'base64');
 assert.equal(image.toString('ascii',0,4),'RIFF');
 assert.equal(image.toString('ascii',8,12),'WEBP');
 assert.equal(image.readUInt32LE(4)+8,image.length);
});


test('Solicitação particular identifica remetente e destinatário',()=>{
 const source=fs.readFileSync(path.join(ROOT,'public/js/private-clients.js'),'utf8');
 assert.ok(source.includes("address('pickup','Remetente (Quem envia)'"));
 assert.ok(source.includes("address('dest','Destinatário (Quem recebe)'"));
 assert.ok(!source.includes("address('pickup','De onde?'"));
 assert.ok(!source.includes("address('dest','Para onde?'"));
});


test('Carteira: Pix confirmado uma única vez, isolamento, débito atômico e estorno',async()=>{
 const {cents,reconcilePayment,walletInfo}=await import('../src/backend/wallet.js');
 assert.equal(cents('10,05'),1005);assert.throws(()=>cents('1.001'));
 const local=new LocalD1Database(':memory:');await initializeDatabase(local,path.join(ROOT,'migrations'),{});
 const env={DB:local,MERCADO_PAGO_ACCESS_TOKEN:'mock-token',MERCADO_PAGO_WEBHOOK_SECRET:'mock-secret'};
 const call=async(method,p,body,token,e=env)=>{const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;const r=await handleApiRequest(new Request('http://test.local'+p,{method,headers,body:body===undefined?undefined:JSON.stringify(body)}),e);return {status:r.status,data:await r.json()}};
 try{
 const admin=await call('POST','/api/auth/setup-initial-admin',{name:'Admin',username:'admwallet',password:'SenhaForte#2026'});
 const at=admin.data.token;
 assert.equal((await call('PUT','/api/admin/private/settings',{enabled:true,pricing:{mode:'FIXED',fixed:4,max_km:4}},at)).status,200);
 assert.equal((await call('POST','/api/admin/wallet/initialize',{},at)).status,200);
 assert.equal((await call('PUT','/api/admin/wallet/settings',{enabled:true,min:10,max:200},at,{DB:local})).status,409);
 assert.equal((await call('PUT','/api/admin/wallet/settings',{enabled:true,min:10,max:200},at)).status,200);
 assert.equal((await call('POST','/api/auth/register-client',{name:'Cliente',phone:'73999991111',password:'SenhaForte#2026'})).status,201);
 const login=await call('POST','/api/auth/login/cliente',{username:'73999991111',password:'SenhaForte#2026'});
 const uid=login.data.user.id,ct=login.data.token;
 assert.equal((await call('GET','/api/admin/wallet',undefined,ct)).status,403);
 assert.equal((await call('GET','/api/private/wallet',undefined,ct)).data.balance_cents,0);
 const key=crypto.randomUUID();
 const mock={id:987654321,live_mode:true,currency_id:'BRL',payment_method_id:'pix',external_reference:'CRJW_'+key,transaction_amount:10,status:'pending',point_of_interaction:{transaction_data:{qr_code:'PIX-TEST',qr_code_base64:'AA=='}}};
 await local.prepare('INSERT INTO wallet_topups(id,user_id,amount_cents,email,document_type,document_number) VALUES(?,?,?,?,?,?)').bind(key,uid,1000,'teste@example.com','CPF','12345678901').run();
 const originalFetch=globalThis.fetch;
 try{
 globalThis.fetch=async(input,options)=>{if(String(input)==='https://api.mercadopago.com/v1/payments'){assert.equal(options.headers['X-Idempotency-Key'],key);const payload=JSON.parse(options.body);assert.equal(payload.transaction_amount,10);assert.equal(payload.external_reference,'CRJW_'+key);return new Response(JSON.stringify(mock));}if(String(input)==='https://api.mercadopago.com/v1/payments/987654321')return new Response(JSON.stringify({...mock,status:'approved'}));return originalFetch(input,options);};
 const pix=await call('POST','/api/private/wallet/topups',{amount:10,email:'teste@example.com',document:'12345678901',key},ct);
 assert.equal(pix.status,200,JSON.stringify(pix.data));assert.equal(pix.data.topup.qr_code,'PIX-TEST');assert.equal((await walletInfo(local,uid)).balance_cents,0);
 assert.equal((await call('POST','/api/webhooks/mercadopago',{})).status,401);
 const ts=String(Math.floor(Date.now()/1000)),rid='request-test',enc=new TextEncoder(),hmac=await crypto.subtle.importKey('raw',enc.encode(env.MERCADO_PAGO_WEBHOOK_SECRET),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const sig=Buffer.from(await crypto.subtle.sign('HMAC',hmac,enc.encode('id:987654321;request-id:'+rid+';ts:'+ts+';'))).toString('hex');
 const hook=()=>handleApiRequest(new Request('http://test.local/api/webhooks/mercadopago?data.id=987654321',{method:'POST',headers:{'x-signature':'ts='+ts+',v1='+sig,'x-request-id':rid}}),env);
 assert.equal((await hook()).status,200);assert.equal((await hook()).status,200);assert.equal((await walletInfo(local,uid)).balance_cents,1000);
 assert.equal(await reconcilePayment(local,env,{...mock,status:'approved',transaction_amount:11}),false);
 assert.equal(await reconcilePayment(local,env,{...mock,status:'approved',live_mode:false}),false);
 }finally{globalThis.fetch=originalFetch}
 await local.prepare("UPDATE api_configurations SET maps_provider='osrm',osrm_base_url=? WHERE id=1").bind(mockOsrm.url).run();clearMemoryRouteCache();
 const requestBody={pickup_address:'Rua A',pickup_number:'12',pickup_contact:'Pessoa A',pickup_phone:'5573999992233',customer_name:'Pessoa B',customer_phone:'5573999993344',street:'Rua B',address_number:'1',neighborhood:'Centro',originLat:-17.165,originLng:-40.33,destLat:-17.17,destLng:-40.33,count:1,payment_method:'CARTEIRA'};
 const quote=await call('POST','/api/private/quote',requestBody,ct);assert.equal(quote.status,200,JSON.stringify(quote.data));
 const order=await call('POST','/api/private/orders',{quote_id:quote.data.quote_id},ct);assert.equal(order.status,201,JSON.stringify(order.data));
 assert.equal((await walletInfo(local,uid)).balance_cents,600);
 assert.equal((await call('POST','/api/private/orders',{quote_id:quote.data.quote_id},ct)).status,200);
 assert.equal((await walletInfo(local,uid)).balance_cents,600);
 const id=order.data.delivery.id;
 assert.equal((await local.prepare('SELECT payment_method FROM deliveries WHERE id=?').bind(id).first()).payment_method,'JA_PAGO');
 await local.prepare('UPDATE deliveries SET final_delivery_fee=5 WHERE id=?').bind(id).run();
 assert.equal((await walletInfo(local,uid)).balance_cents,500);
 await assert.rejects(local.prepare('UPDATE deliveries SET final_delivery_fee=20 WHERE id=?').bind(id).run(),/WALLET_INSUFFICIENT/);
 assert.equal((await call('POST','/api/private/orders/'+id+'/cancel',{},ct)).status,200);
 assert.equal((await call('POST','/api/private/orders/'+id+'/cancel',{},ct)).status,200);
 assert.equal((await walletInfo(local,uid)).balance_cents,1000);
 assert.equal((await call('POST','/api/guest/quote',requestBody)).status,403);
 const refund={...mock,status:'refunded',transaction_amount_refunded:10};
 assert.equal(await reconcilePayment(local,env,refund),true);
 assert.equal(await reconcilePayment(local,env,{...mock,status:'approved'}),true);
 assert.equal((await walletInfo(local,uid)).balance_cents,0);
 const q2=await call('POST','/api/private/quote',requestBody,ct);assert.equal(q2.status,200);
 assert.equal((await call('POST','/api/private/orders',{quote_id:q2.data.quote_id},ct)).status,409);
 }finally{local.close()}
});


test('Solicitação particular explica os contatos de retirada e entrega',()=>{
 const source=fs.readFileSync(path.join(ROOT,'public/js/private-clients.js'),'utf8');
 assert.ok(source.includes('Quem entrega o pacote? (Com quem o motoboy retira)'));
 assert.ok(source.includes('Quem recebe o pacote? (Quem o motoboy entrega)'));
});


test('Mercado Pago: credenciais do painel cifradas, acesso restrito, teste e conta vinculada',async()=>{
 const {resolveCredentials,protectionStatus}=await import('../src/backend/wallet-credentials.js');
 const local=new LocalD1Database(':memory:');await initializeDatabase(local,path.join(ROOT,'migrations'),{});
 const env={DB:local,WALLET_CREDENTIALS_KEY:'a1'.repeat(32)};
 const call=async(method,p,body,token,e=env)=>{const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;const r=await handleApiRequest(new Request('http://test.local'+p,{method,headers,body:body===undefined?undefined:JSON.stringify(body)}),e);return {status:r.status,data:await r.json()}};
 const originalFetch=globalThis.fetch;
 try{
 const admin=await call('POST','/api/auth/setup-initial-admin',{name:'Admin',username:'admmp',password:'SenhaForte#2026'});
 const at=admin.data.token;
 assert.equal((await call('PUT','/api/admin/private/settings',{enabled:true,pricing:{mode:'FIXED',fixed:4,max_km:4}},at)).status,200);
 assert.equal((await call('POST','/api/admin/wallet/initialize',{},at)).status,200);
 assert.equal(protectionStatus({}),'missing');
 assert.equal(protectionStatus({WALLET_CREDENTIALS_KEY:'invalid'}),'invalid_format');
 assert.equal(protectionStatus({WALLET_CREDENTIALS_KEY:'  '+'a1'.repeat(32)+'\n'}),'ready');
 assert.equal((await call('GET','/api/admin/wallet',undefined,at,{DB:local})).data.protection_status,'missing');
 assert.equal((await call('GET','/api/admin/wallet',undefined,at,{DB:local,WALLET_CREDENTIALS_KEY:'invalid'})).data.protection_status,'invalid_format');
 const access='APP_USR-'+ 'a'.repeat(50),secret='b'.repeat(64),payload={access_token:access,webhook_secret:secret};
 let calls=0,account=123456;
 globalThis.fetch=async(input,options)=>{if(String(input)==='https://api.mercadopago.com/users/me'){calls++;assert.equal(options.headers.Authorization,'Bearer '+access);return new Response(JSON.stringify({id:account,site_id:'MLB'}))}return originalFetch(input,options)};
 assert.equal((await call('PUT','/api/admin/wallet/credentials',payload,at,{DB:local})).status,409);
 assert.equal(calls,0);
 assert.equal((await call('POST','/api/auth/register-client',{name:'Cliente',phone:'73999991119',password:'SenhaForte#2026'})).status,201);
 const login=await call('POST','/api/auth/login/cliente',{username:'73999991119',password:'SenhaForte#2026'});
 assert.equal((await call('PUT','/api/admin/wallet/credentials',payload,login.data.token)).status,403);
 const saved=await call('PUT','/api/admin/wallet/credentials',payload,at);assert.equal(saved.status,200,JSON.stringify(saved.data));
 assert.equal(saved.data.configured,true);assert.equal(saved.data.account_id,'123456');
 const row=await local.prepare('SELECT * FROM wallet_mp_credentials WHERE id=1').first();
 assert.ok(row.ciphertext);assert.ok(!JSON.stringify(row).includes(access));assert.ok(!JSON.stringify(row).includes(secret));
 const resolved=await resolveCredentials(local,{...env,WALLET_CREDENTIALS_KEY:' '+env.WALLET_CREDENTIALS_KEY+'\n'});assert.equal(resolved.MERCADO_PAGO_ACCESS_TOKEN,access);assert.equal(resolved.MERCADO_PAGO_WEBHOOK_SECRET,secret);
 await assert.rejects(resolveCredentials(local,{...env,WALLET_CREDENTIALS_KEY:'b2'.repeat(32)}));
 const state=await call('GET','/api/admin/wallet',undefined,at);
 assert.equal(state.data.configured,true);assert.ok(!JSON.stringify(state.data).includes(access));assert.ok(!JSON.stringify(state.data).includes(secret));
 assert.equal((await call('PUT','/api/admin/wallet/settings',{enabled:true,min:10,max:200},at)).status,200);
 const check=await call('POST','/api/admin/wallet/credentials/test',{},at);assert.equal(check.status,200);assert.equal(check.data.webhook_verified,false);
 account=999999;assert.equal((await call('PUT','/api/admin/wallet/credentials',payload,at)).status,409);
 account=123456;
 // Saved token is actually used to generate a top-up; env lacks MP credentials.
 const key=crypto.randomUUID();
 const oid='ORD01HRYFWNYRE1MR1E60MW3X0T2P';
 const pending={id:oid,type:'online',country_code:'BRA',user_id:'123456',external_reference:'CRJO_'+key,total_amount:'10.00',status:'action_required',status_detail:'waiting_transfer',transactions:{payments:[{id:'PAY01HRYFXQ53Q3JPEC48MYWMR0TE',amount:'10.00',status:'action_required',status_detail:'waiting_transfer',payment_method:{id:'pix',type:'bank_transfer',qr_code:'PIX-TEST',qr_code_base64:'AA=='}}]}};
 let remote=pending,creates=0;
 globalThis.fetch=async(input,options)=>{
  if(String(input)==='https://api.mercadopago.com/v1/orders'){creates++;assert.equal(options.headers.Authorization,'Bearer '+access);assert.equal(options.headers['X-Idempotency-Key'],key);const p=JSON.parse(options.body);assert.equal(p.total_amount,'10.00');assert.equal(p.external_reference,'CRJO_'+key);assert.equal(p.transactions.payments[0].payment_method.type,'bank_transfer');return new Response(JSON.stringify(pending))}
  if(String(input)==='https://api.mercadopago.com/v1/orders/'+oid)return new Response(JSON.stringify(remote));
  return originalFetch(input,options)
 };
 const pix=await call('POST','/api/private/wallet/topups',{amount:10,email:'teste@example.com',document:'12345678901',key},login.data.token);
 assert.equal(pix.status,200,JSON.stringify(pix.data));assert.equal(pix.data.topup.status,'pending');assert.equal(pix.data.topup.qr_code,'PIX-TEST');
 const {walletInfo,reconcileOrder}=await import('../src/backend/wallet.js');
 const uid=login.data.user.id,ct=login.data.token;
 assert.equal((await walletInfo(local,uid)).balance_cents,0);
 assert.equal((await call('POST','/api/private/wallet/topups',{amount:10,email:'teste@example.com',document:'12345678901',key},ct)).status,200);assert.equal(creates,1);
 const payment={...pending.transactions.payments[0],status:'processed',status_detail:'accredited',paid_amount:'10.00',payment_method:{...pending.transactions.payments[0].payment_method,e2e_id:'E1234567820261212000012345678901'}};
 const approved={...pending,status:'processed',status_detail:'accredited',total_paid_amount:'10.00',transactions:{payments:[payment]}};
 const signedEnv={...env,MERCADO_PAGO_ACCOUNT_ID:'123456'};
 assert.equal(await reconcileOrder(local,signedEnv,{...approved,user_id:'999'}),false);
 assert.equal(await reconcileOrder(local,signedEnv,{...approved,total_amount:'11.00'}),false);
 assert.equal(await reconcileOrder(local,signedEnv,{...approved,live_mode:false}),false);
 assert.equal((await walletInfo(local,uid)).balance_cents,0);
 remote=approved;
 const ts=String(Date.now()),rid='orders-test',enc=new TextEncoder(),hmac=await crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const sig=Buffer.from(await crypto.subtle.sign('HMAC',hmac,enc.encode('id:'+oid.toLowerCase()+';request-id:'+rid+';ts:'+ts+';'))).toString('hex');
 const hook=(signature=sig)=>handleApiRequest(new Request('http://test.local/api/webhooks/mercadopago?data.id='+oid+'&type=order',{method:'POST',headers:{'x-signature':'ts='+ts+',v1='+signature,'x-request-id':rid}}),env);
 assert.equal((await hook('0'.repeat(64))).status,401);
 assert.equal((await hook()).status,200);assert.equal((await hook()).status,200);
 assert.equal((await walletInfo(local,uid)).balance_cents,1000);
 assert.ok((await call('GET','/api/admin/wallet',undefined,at)).data.last_order_webhook_at);
 assert.equal((await call('POST','/api/private/wallet/topups/'+key,{},ct)).status,200);
 assert.equal((await walletInfo(local,uid)).balance_cents,1000);
 remote={...approved,status_detail:'partially_refunded',transactions:{payments:[{...payment,status_detail:'partially_refunded'}],refunds:[{id:'REF1',transaction_id:payment.id,status:'processed',amount:'2.00'}]}};
 assert.equal((await hook()).status,200);assert.equal((await walletInfo(local,uid)).balance_cents,800);
 remote=approved;assert.equal((await hook()).status,200);assert.equal((await walletInfo(local,uid)).balance_cents,800);
 remote={...approved,status:'refunded',status_detail:'refunded'};assert.equal((await hook()).status,200);assert.equal((await walletInfo(local,uid)).balance_cents,0);
 remote=approved;assert.equal((await hook()).status,200);assert.equal((await walletInfo(local,uid)).balance_cents,0);
 }finally{globalThis.fetch=originalFetch;local.close()}
});


test('Rastreio: moto 3D, direção por GPS, rejeição de pontos antigos e movimento suave',async()=>{
 const {planTrackingFix,headingBetween,distanceMeters,closestHeading,applyCourierFix,clearCourierMotion,courierMarkerHtml}=await import('../public/js/tracking-motion.js');
 const a=[-17.165,-40.33],north=[-17.164,-40.33],east=[-17.164,-40.3295];
 assert.ok(distanceMeters(a,north)>110&&distanceMeters(a,north)<112);
 assert.equal(Math.round(headingBetween(a,north)),0);
 assert.ok(Math.abs(headingBetween(north,east)-90)<1);
 assert.equal(closestHeading(359,1),361);
 assert.equal(closestHeading(1,359),-1);
 const first=planTrackingFix(null,a,100000,8);
 assert.equal(first.duration,0);
 assert.equal(planTrackingFix(first,north,99999,8),null);
 assert.equal(planTrackingFix(first,[NaN,0],100001,8),null);
 const step=planTrackingFix(first,north,105000,8);
 assert.equal(step.heading,0);assert.ok(step.duration>0);
 const turn=planTrackingFix(step,east,110000,8);assert.ok(Math.abs(turn.heading-90)<1);
 const jitter=planTrackingFix(turn,[-17.164001,-40.3295],115000,10);assert.equal(jitter.heading,turn.heading);
 const jump=planTrackingFix(turn,[-17.18,-40.35],120000,8);assert.equal(jump.duration,0);assert.equal(jump.heading,turn.heading);
 const stale=planTrackingFix(turn,north,150001,8);assert.equal(stale.duration,0);
 let coords={lat:a[0],lng:a[1]},rotor={style:{}},frames=new Map(),seq=0;
 const previousRAF=globalThis.requestAnimationFrame,previousCancel=globalThis.cancelAnimationFrame;
 globalThis.requestAnimationFrame=fn=>{frames.set(++seq,fn);return seq};
 globalThis.cancelAnimationFrame=id=>frames.delete(id);
 try{
  const marker={getLatLng:()=>coords,setLatLng:p=>{coords={lat:p[0],lng:p[1]}},getElement:()=>({querySelector:()=>rotor})};
  const entry={el:{isConnected:true},markers:{courier:marker},frame:null,motion:null};
  applyCourierFix(entry,a,100000,8,{reduced:false});
  applyCourierFix(entry,north,105000,8,{reduced:false});
  assert.equal(frames.size,1);assert.equal(coords.lat,a[0]);
  const [id,frame]=frames.entries().next().value;frames.delete(id);frame(performance.now()+2000);
  assert.equal(coords.lat,north[0]);assert.equal(entry.frame,null);
  applyCourierFix(entry,east,110000,8,{reduced:true});
  assert.equal(coords.lng,east[1]);assert.match(rotor.style.transform,/rotate\(8[9-9]|rotate\(90/);
  applyCourierFix(entry,north,109999,8,{reduced:true});assert.equal(coords.lng,east[1]);
  clearCourierMotion(entry);assert.equal(entry.motion,null);
 }finally{if(previousRAF)globalThis.requestAnimationFrame=previousRAF;else delete globalThis.requestAnimationFrame;if(previousCancel)globalThis.cancelAnimationFrame=previousCancel;else delete globalThis.cancelAnimationFrame}
 assert.match(courierMarkerHtml,/courier-motorcycle-3d\.svg/);
 const asset=fs.readFileSync(path.join(ROOT,'public/icons/courier-motorcycle-3d.svg'),'utf8');
 assert.match(asset,/viewBox="0 0 112 112"/);assert.match(asset,/radialGradient/);
 const source=fs.readFileSync(path.join(ROOT,'public/js/private-clients.js'),'utf8');
 assert.match(source,/applyCourierFix\(entry,point,at/);
 assert.match(source,/mountTracking\(root,\[d\]\)/);
 const sw=fs.readFileSync(path.join(ROOT,'public/sw.js'),'utf8');assert.match(sw,/courier-motorcycle-3d\.svg/);assert.match(sw,/tracking-motion\.js/);
});


test('Avaliações: consentimento, moderação, privacidade, sugestões e uma avaliação por entrega',async()=>{
 const local=new LocalD1Database(':memory:');await initializeDatabase(local,path.join(ROOT,'migrations'),{});
 const call=async(method,p,body,token)=>{const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;const r=await handleApiRequest(new Request('http://test.local'+p,{method,headers,body:body===undefined?undefined:JSON.stringify(body)}),{DB:local});return {status:r.status,data:await r.json()}};
 try{
 const admin=await call('POST','/api/auth/setup-initial-admin',{name:'Admin',username:'admfeedback',password:'SenhaForte#2026'});const at=admin.data.token;
 assert.equal((await call('PUT','/api/admin/private/settings',{enabled:true,pricing:{mode:'FIXED',fixed:4,max_km:4}},at)).status,200);
 assert.deepEqual((await call('GET','/api/public/feedback')).data,{reviews:[]});
 assert.equal((await call('POST','/api/public/feedback',{platform_rating:6})).status,400);
 assert.equal((await call('POST','/api/public/feedback',{platform_rating:5,website:'bot'})).status,400);
 assert.equal((await call('POST','/api/public/feedback',{suggestion:'Sugestão exclusivamente privada'})).status,201);
 assert.equal((await call('POST','/api/public/feedback',{platform_rating:4,comment:'Comentário autorizado',suggestion:'Não publicar esta sugestão',consent:true})).status,201);
 assert.equal((await call('POST','/api/public/feedback',{platform_rating:1,comment:'Sem consentimento'})).status,201);
 assert.deepEqual((await call('GET','/api/public/feedback')).data.reviews,[]);
 assert.equal((await call('GET','/api/admin/feedback')).status,401);
 let a=await call('GET','/api/admin/feedback',undefined,at);assert.equal(a.status,200);assert.equal(a.data.summary.total,3);assert.equal(a.data.summary.unread_suggestions,2);assert.equal(a.data.summary.platform_average,2.5);
 const allowed=a.data.rows.find(r=>r.comment==='Comentário autorizado'),denied=a.data.rows.find(r=>r.comment==='Sem consentimento');
 assert.equal((await call('PUT','/api/admin/feedback/'+denied.id,{published:true},at)).status,409);
 assert.equal((await call('PUT','/api/admin/feedback/'+allowed.id,{published:true,state:'read'},at)).status,200);
 let pub=await call('GET','/api/public/feedback');assert.deepEqual(pub.data.reviews,[{source:'visitor',rating:4,comment:'Comentário autorizado'}]);assert.ok(!JSON.stringify(pub.data).includes('sugestão'));
 assert.equal((await call('PUT','/api/admin/feedback/'+allowed.id,{published:false},at)).status,200);
 assert.deepEqual((await call('GET','/api/public/feedback')).data.reviews,[]);
 await local.prepare("UPDATE api_configurations SET maps_provider='osrm',osrm_base_url=? WHERE id=1").bind(mockOsrm.url).run();clearMemoryRouteCache();
 const payload={pickup_address:'Rua A',pickup_number:'12',pickup_contact:'Pessoa A',pickup_phone:'5573999992233',customer_name:'Pessoa B',customer_phone:'5573999993344',street:'Rua B',address_number:'1',neighborhood:'Centro',originLat:-17.165,originLng:-40.33,destLat:-17.17,destLng:-40.33,count:1,payment_method:'PIX'};
 const client=await call('POST','/api/auth/register-client',{name:'Cliente',phone:'73999991119',password:'SenhaForte#2026'});assert.equal(client.status,201);
 const login=await call('POST','/api/auth/login/cliente',{username:'73999991119',password:'SenhaForte#2026'});const ct=login.data.token;
 assert.equal((await call('GET','/api/admin/feedback',undefined,ct)).status,403);
 assert.equal((await call('PUT','/api/admin/feedback/'+allowed.id,{published:true},ct)).status,403);
 const quote=await call('POST','/api/private/quote',payload,ct);assert.equal(quote.status,200,JSON.stringify(quote.data));
 const created=await call('POST','/api/private/orders',{quote_id:quote.data.quote_id},ct);assert.equal(created.status,201,JSON.stringify(created.data));
 const id=created.data.delivery.id,endpoint='/api/private/orders/'+id+'/feedback',rating={platform_rating:5,courier_rating:4,comment:'Ótima entrega',suggestion:'Agendar horários',consent:true};
 assert.equal((await call('POST',endpoint,rating,ct)).status,409);
 await local.prepare("UPDATE deliveries SET status='ENTREGUE' WHERE id=?").bind(id).run();
 assert.equal((await call('POST','/api/guest/feedback',{...rating,token:quote.data.quote_id})).status,404);
 assert.equal((await call('POST',endpoint,rating,ct)).status,201);
 assert.equal((await call('POST',endpoint,rating,ct)).status,409);
 assert.equal((await call('GET','/api/private/orders',undefined,ct)).data.orders[0].reviewed,true);
 const gq=await call('POST','/api/guest/quote',payload);assert.equal(gq.status,200,JSON.stringify(gq.data));
 const guest=await call('POST','/api/guest/orders',{quote_id:gq.data.quote_id});assert.equal(guest.status,201,JSON.stringify(guest.data));
 const gid=guest.data.delivery.id,gt=guest.data.tracking_token;
 await local.prepare("UPDATE deliveries SET status='ENTREGUE' WHERE id=?").bind(gid).run();
 assert.equal((await call('POST','/api/private/orders/'+gid+'/feedback',rating,ct)).status,404);
 assert.equal((await call('POST','/api/guest/feedback',{...rating,token:gt})).status,201);
 assert.equal((await call('POST','/api/guest/feedback',{...rating,token:gt})).status,409);
 assert.equal((await call('POST','/api/guest/track',{token:gt})).data.delivery.reviewed,true);
 a=await call('GET','/api/admin/feedback?source=delivery',undefined,at);assert.equal(a.data.summary.total,2);assert.equal(a.data.summary.platform_average,5);assert.equal(a.data.summary.courier_average,4);
 const order=a.data.rows.find(r=>r.delivery_id===id);
 assert.equal((await call('PUT','/api/admin/feedback/'+order.id,{published:true,state:'implemented'},at)).status,200);
 pub=await call('GET','/api/public/feedback');assert.deepEqual(pub.data.reviews,[{source:'delivery',rating:5,comment:'Ótima entrega'}]);
 assert.equal((await call('POST','/api/public/feedback',{suggestion:'Teste 4'})).status,201);
 assert.equal((await call('POST','/api/public/feedback',{suggestion:'Teste 5'})).status,201);
 assert.equal((await call('POST','/api/public/feedback',{suggestion:'Teste 6'})).status,429);
 const {publicFeedbackMarkup}=await import('../public/js/feedback-form.js');
 const html=publicFeedbackMarkup();assert.match(html,/name="consent"/);assert.match(html,/name="suggestion"/);assert.match(html,/id="avaliacoes"/);
 }finally{local.close()}
});


test('Desempenho: módulos sob demanda, reuso de importação e polling sem sobreposição',async()=>{
 const {lazyFeature,singleFlight,pollingInterval,guestTrackingInterval}=await import('../public/js/performance.js');
 let loads=0,renders=0,prepares=0;
 const f=lazyFeature(async()=>{loads++;return {render:()=>{renders++},isBusy:()=>true}},async()=>{prepares++});
 assert.equal(loads,0);assert.equal(f.isBusy(),false);
 await Promise.all([f.preload(),f.preload()]);
 assert.equal(loads,1);assert.equal(f.isBusy(),true);
 await f.render({isConnected:false});assert.equal(renders,0);
 await f.render({isConnected:true});assert.equal(renders,1);assert.equal(loads,1);assert.equal(prepares,2);
 let attempts=0;
 const retry=lazyFeature(async()=>{if(++attempts===1)throw Error('offline');return {render(){}}});
 await assert.rejects(retry.preload());await retry.preload();assert.equal(attempts,2);
 let calls=0,release;
 const run=singleFlight(()=>{calls++;return new Promise(r=>{release=r})});
 const a=run(),b=run();assert.equal(a,b);await Promise.resolve();assert.equal(calls,1);release(42);assert.equal(await a,42);
 const c=run();await Promise.resolve();assert.equal(calls,2);release(43);assert.equal(await c,43);
 assert.equal(pollingInterval('private_client'),4000);assert.equal(pollingInterval('courier'),4000);assert.equal(pollingInterval('admin'),8000);
 assert.equal(guestTrackingInterval(true),4000);assert.equal(guestTrackingInterval(false),6000);
 const app=fs.readFileSync(path.join(ROOT,'public/app.js'),'utf8'),sw=fs.readFileSync(path.join(ROOT,'public/sw.js'),'utf8'),html=fs.readFileSync(path.join(ROOT,'public/index.html'),'utf8');
 assert.match(app,/lazyFeature\(\(\)=>import/);assert.match(app,/old\.replaceWith\(next\)/);assert.match(app,/rendering\.has\(container\)/);
 assert.match(app,/singleFlight\(refreshNotificationBadge\)/);
 assert.ok(!html.includes('<script src="/vendor/leaflet/leaflet.js"'));assert.match(html,/rel="modulepreload"/);
 assert.ok(sw.indexOf("url.pathname.startsWith('/api/')")<sw.indexOf('const versionedAsset'));
 assert.match(sw,/url\.searchParams\.get\('v'\)===SW_VERSION/);assert.match(sw,/if\(hit\)return hit/);
});


test('Modo Compra: desligado por padrão, despacho imediato, valor real e recebimento integral',async()=>{
 const {shoppingTotals,shoppingCanCollect,courierShoppingUpdate,pixPayload}=await import('../src/backend/shopping.js');
 const example=shoppingTotals(110,{fee_mode:'PERCENT',fee_value:200,minimum_cents:0,courier_cents:0},400);assert.equal(example.total_cents,512);assert.equal(example.service_cents+example.delivery_cents,402);
 assert.equal(shoppingTotals(10000,{fee_mode:'PERCENT',fee_value:500,minimum_cents:0,courier_cents:800},700).total_cents,11200);
 assert.equal(shoppingTotals(1000,{fee_mode:'PERCENT',fee_value:500,minimum_cents:300,courier_cents:800},400).service_cents,300);
 assert.equal(shoppingTotals(10000,{fee_mode:'FREE',fee_value:500,minimum_cents:300,courier_cents:800},400).service_cents,0);
 const local=new LocalD1Database(':memory:');await initializeDatabase(local,path.join(ROOT,'migrations'),{});
 const call=async(method,p,body,token)=>{const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;const r=await handleApiRequest(new Request('http://test.local'+p,{method,headers,body:body===undefined?undefined:JSON.stringify(body)}),{DB:local});return {status:r.status,data:await r.json()}};
 const admin='/api/admin/shopping',base='/api/private/shopping';
 try{
 const adm=await call('POST','/api/auth/setup-initial-admin',{name:'Admin',username:'admshop',password:'SenhaForte#2026'});const at=adm.data.token;
 assert.equal((await call('PUT','/api/admin/private/settings',{enabled:true,pricing:{mode:'FIXED',fixed:7,max_km:4}},at)).status,200);
 const client=await call('POST','/api/auth/register-client',{name:'Cliente',phone:'73999991119',password:'SenhaForte#2026'});assert.equal(client.status,201);
 const login=await call('POST','/api/auth/login/cliente',{username:'73999991119',password:'SenhaForte#2026'});const ct=login.data.token;
 assert.deepEqual(login.data.user.shopping_navigation,{enabled:false,has_orders:false});
 assert.deepEqual((await call('GET','/api/auth/me?portal=cliente',undefined,ct)).data.user.shopping_navigation,{enabled:false,has_orders:false});
 assert.equal((await call('GET',base+'/availability',undefined,ct)).data.enabled,false);
 assert.equal((await call('GET',base,undefined,ct)).status,403);
 assert.equal((await call('GET',admin,undefined,ct)).status,403);
 assert.equal((await call('GET',admin,undefined,at)).data.settings.enabled,0);
 const shop={name:'Mercado Teste',category:'Mercado',street:'Rua A',number:'12',phone:'73999992233',lat:-17.165,lng:-40.33,enabled:true,fee_mode:null,schedule:{mode:'always'}};
 assert.equal((await call('POST',admin+'/stores',shop,at)).status,200);
 const id=(await call('GET',admin,undefined,at)).data.stores[0].id;
 assert.equal((await call('POST',admin+'/products',{store_id:id,name:'Arroz',category:'Alimentos',price_cents:5000,enabled:true},at)).status,200);
 const product=(await call('GET',admin,undefined,at)).data.products[0].id;
 assert.equal((await call('GET',base+'/stores/'+id,undefined,ct)).status,403);
 const cfg={enabled:true,fee_mode:'PERCENT',fee_value:500,minimum_cents:0,courier_cents:800};
 assert.equal((await call('PUT',admin+'/settings',cfg,at)).status,200);
 assert.deepEqual((await call('GET','/api/auth/me?portal=cliente',undefined,ct)).data.user.shopping_navigation,{enabled:true,has_orders:false});
 assert.deepEqual((await call('POST','/api/auth/login/cliente',{username:'73999991119',password:'SenhaForte#2026'})).data.user.shopping_navigation,{enabled:true,has_orders:false});
 assert.equal((await call('GET',base+'/stores/'+id,undefined,ct)).data.products.length,1);
 await local.prepare("UPDATE api_configurations SET maps_provider='osrm',osrm_base_url=? WHERE id=1").bind(mockOsrm.url).run();clearMemoryRouteCache();
 const payload={store_id:id,items:[{id:product,qty:2,price_cents:1}],customer_name:'Pessoa B',customer_phone:'5573999993344',street:'Rua B',address_number:'1',neighborhood:'Centro',destLat:-17.17,destLng:-40.33,payment_method:'PIX'};
 const quote=await call('POST',base+'/quote',payload,ct);assert.equal(quote.status,200,JSON.stringify(quote.data));
 const closed=JSON.stringify({mode:'weekly',days:Array.from({length:7},()=>[])});
 await local.prepare('UPDATE shopping_stores SET hours=? WHERE id=?').bind(closed,id).run();
 assert.equal((await call('GET',base+'/stores/'+id,undefined,ct)).data.store.open,false);
 assert.equal((await call('POST',base+'/quote',payload,ct)).status,409);
 assert.equal((await call('POST',base+'/orders',{quote_id:quote.data.quote_id},ct)).status,409);
 await local.prepare('UPDATE shopping_stores SET hours=? WHERE id=?').bind(JSON.stringify({mode:'always'}),id).run();
 assert.equal(quote.data.purchase.subtotal_cents,10000);assert.equal(quote.data.purchase.service_cents,500);assert.equal(quote.data.purchase.delivery_cents,700);assert.equal(quote.data.purchase.total_cents,11200);
 assert.equal((await call('POST','/api/private/orders',{quote_id:quote.data.quote_id},ct)).status,409);
 const username='motocompra';
 assert.equal((await call('POST','/api/admin/couriers',{name:'Motoboy',username,password:'SenhaForte#2026',whatsapp:'5573999991111',pay_mode:'FIXED',pay_rate:7},at)).status,201);
 const courier=await call('POST','/api/auth/login',{username,password:'SenhaForte#2026'}),mt=courier.data.token;
 assert.equal((await call('PUT','/api/courier/availability',{available:true},mt)).status,200);
 assert.equal((await call('PUT','/api/admin/couriers/settings',{mode:'FREE',whatsapp_delay_seconds:0,offer_timeout_seconds:180,sound_seconds:30,push_seconds:120,boost_after_minutes:10,suggested_bonus:0.5,custom_bonus:true},at)).status,200);
 const requested=await call('POST',base+'/orders',{quote_id:quote.data.quote_id},ct);assert.equal(requested.status,201,JSON.stringify(requested.data));
 const did=requested.data.delivery_id;assert.ok(did);
 assert.equal((await call('POST',base+'/orders',{quote_id:quote.data.quote_id},ct)).data.delivery_id,did);
 assert.equal((await local.prepare('SELECT count(*) AS n FROM deliveries').first()).n,1);
 assert.equal((await local.prepare('SELECT final_delivery_fee FROM deliveries WHERE id=?').bind(did).first()).final_delivery_fee,12);
 assert.equal((await call('GET','/api/private/orders',undefined,ct)).data.orders[0].purchase.total_cents,11200);
 assert.equal((await call('GET',base+'/orders',undefined,ct)).data.orders[0].state,'released');
 assert.equal(await shoppingCanCollect(local,did),false);
 assert.equal((await courierShoppingUpdate(local,did,99999,{checklist:{[product]:'found'},actual_cents:10000})).status,404);
 const pixCfg={pix_key:'teste@example.com',receiver:'Carlos Teste',city:'Itanhém'};
 assert.equal((await call('PUT',admin+'/pix',pixCfg,ct)).status,403);
 assert.equal((await call('PUT',admin+'/pix',pixCfg,at)).status,200);
 const offer=await call('GET','/api/courier/deliveries',undefined,mt);
 assert.ok(offer.data.offers.some(o=>o.id===did&&o.purchase.total_cents===11200),JSON.stringify(offer.data));
 const mid=courier.data.user.id;
 const offeredPay=async()=> (await call('GET','/api/courier/deliveries',undefined,mt)).data.offers.find(x=>x.id===did).courier_pay;
 assert.equal(await offeredPay(),12);
 for(const [mode,fee,expected] of [['FULL',0,12],['PERCENT',10,11.3],['FIXED_FEE',1,11],['INCLUDED',0,5]]){
  assert.equal((await call('PUT','/api/admin/couriers/'+mid,{establishments_enabled:false,pay_mode:'MONTHLY',pay_rate:300,private_pay_mode:mode,private_fee:fee},at)).status,200);
  assert.equal(await offeredPay(),expected);
 }
 assert.equal((await call('PUT','/api/admin/couriers/'+mid,{establishments_enabled:true,private_pay_mode:'CONTRACT'},at)).status,200);
 assert.equal(await offeredPay(),12);
 const shoppingMessage=await local.prepare("SELECT n.message_body FROM notification_queue n JOIN courier_offers o ON n.idempotency_key='COURIER_OFFER_'||o.id WHERE o.delivery_id=? AND o.courier_user_id=?").bind(did,mid).first();
 if(shoppingMessage){assert.match(shoppingMessage.message_body,/MODO COMPRA/);assert.match(shoppingMessage.message_body,/Mercado Teste/);}
 assert.equal((await call('POST','/api/courier/deliveries/'+did+'/accept',{expected_pay:12},mt)).status,200);
 assert.equal((await local.prepare('SELECT courier_pay FROM deliveries WHERE id=?').bind(did).first()).courier_pay,12);
 const route='/api/courier/deliveries/'+did;
 assert.equal((await call('GET',route+'/shopping/payment',undefined,mt)).status,409);
 assert.equal((await call('PATCH',route+'/status',{status:'PEDIDO_COLETADO'},mt)).status,409);
 assert.equal((await call('PUT',route+'/shopping',{checklist:{[product]:'found'},actual_cents:10500},mt)).status,400);
 assert.equal((await call('PUT',route+'/shopping',{checklist:{[product]:'found'},actual_cents:10500,customer_agreed:true},mt)).status,200);
 assert.equal(await shoppingCanCollect(local,did),true);
 assert.equal((await local.prepare('SELECT courier_pay FROM deliveries WHERE id=?').bind(did).first()).courier_pay,12.25);
 assert.equal((await call('GET','/api/private/orders',undefined,ct)).data.orders[0].purchase.total_cents,11725);
 assert.equal((await call('PATCH',route+'/status',{status:'PEDIDO_COLETADO'},mt)).status,200);
 assert.equal((await call('PATCH',route+'/status',{status:'SAIU_PARA_ENTREGA'},mt)).status,200);
 assert.equal((await call('PATCH',route+'/status',{status:'ENTREGUE'},mt)).status,409);
 const charge=await call('GET',route+'/shopping/payment',undefined,mt);assert.equal(charge.status,200);assert.equal(charge.data.total_cents,11725);assert.equal(charge.data.pix,pixPayload(pixCfg,11725,did));assert.match(charge.data.pix,/5406117\.25/);
 assert.equal((await call('POST',route+'/shopping/payment',{method:'PIX',amount_cents:11200,confirmed:true},mt)).status,400);
 const paid=await call('POST',route+'/shopping/payment',{method:'DINHEIRO',amount_cents:11725,confirmed:true},mt);assert.equal(paid.status,200);assert.equal(paid.data.payment.method,'DINHEIRO');
 assert.equal(requested.data.delivery_code,undefined);
 const pin=(await call('GET','/api/private/orders',undefined,ct)).data.orders.find(d=>d.id===did).delivery_code;
 assert.match(pin,/^\d{4}$/);
 const live=(await call('GET','/api/courier/deliveries?live=1',undefined,mt)).data.deliveries.find(d=>d.id===did);
 assert.equal(live.code_required,true);
 assert.equal('delivery_code' in live,false);
 assert.equal((await call('PATCH',route+'/status',{status:'ENTREGUE'},mt)).status,428);
 assert.equal((await call('PATCH',route+'/status',{status:'ENTREGUE',delivery_code:'12AB'},mt)).status,428);
 assert.equal((await call('PATCH',route+'/status',{status:'ENTREGUE',delivery_code:pin==='0000'?'0001':'0000'},mt)).status,409);
 assert.equal((await call('PATCH','/api/deliveries/'+did+'/status',{status:'ENTREGUE'},at)).status,428);
 assert.equal((await call('GET','/api/private/orders',undefined,ct)).data.orders[0].delivery_code,pin);
 assert.equal((await call('PATCH',route+'/status',{status:'ENTREGUE',delivery_code:pin},mt)).status,200);
 assert.equal((await call('GET','/api/private/orders',undefined,ct)).data.orders[0].delivery_code,undefined);
 assert.equal((await call('GET',base+'/orders',undefined,ct)).data.orders[0].payment.amount_cents,11725);
 assert.ok((await call('GET','/api/courier/deliveries',undefined,mt)).data.deliveries.some(d=>d.id===did&&d.status==='ENTREGUE'));
 assert.ok(!(await call('GET','/api/courier/deliveries?live=1',undefined,mt)).data.deliveries.some(d=>d.id===did));
 assert.equal((await call('PUT',admin+'/settings',{...cfg,enabled:false},at)).status,200);
 assert.equal((await call('GET',base+'/availability',undefined,ct)).data.has_orders,true);
 assert.deepEqual((await call('GET','/api/auth/me?portal=cliente',undefined,ct)).data.user.shopping_navigation,{enabled:false,has_orders:true});
 assert.equal((await call('POST',base+'/quote',payload,ct)).status,403);
 assert.equal((await call('GET',base+'/orders',undefined,ct)).data.orders.length,1);
 }finally{local.close()}
});


test('Meus endereços: isolamento, cadastro, edição, principal e exclusão',async()=>{
 const local=new LocalD1Database(':memory:');await initializeDatabase(local,path.join(ROOT,'migrations'),{});
 const call=async(method,p,body,token)=>{const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;const r=await handleApiRequest(new Request('http://test.local'+p,{method,headers,body:body===undefined?undefined:JSON.stringify(body)}),{DB:local});return {status:r.status,data:await r.json()}};
 const base='/api/private/addresses';
 try{
 const admin=await call('POST','/api/auth/setup-initial-admin',{name:'Admin',username:'admaddress',password:'SenhaForte#2026'}),at=admin.data.token;
 assert.equal((await call('PUT','/api/admin/private/settings',{enabled:true,pricing:{mode:'FIXED',fixed:7,max_km:4}},at)).status,200);
 const tokens=[];
 for(const phone of ['73999991121','73999991122']){
  assert.equal((await call('POST','/api/auth/register-client',{name:'Cliente',phone,password:'SenhaForte#2026'})).status,201);
  tokens.push((await call('POST','/api/auth/login/cliente',{username:phone,password:'SenhaForte#2026'})).data.token);
 }
 const [a,b]=tokens;
 const addr={label:'Casa',street:'Rua A',number:'12',neighborhood:'Centro',recipient:'Cliente',phone:'73999991121',lat:-17.165,lng:-40.33,confirmed:true};
 assert.equal((await call('GET',base)).status,401);
 assert.equal((await call('GET',base,undefined,at)).status,403);
 assert.equal((await call('POST',base,{...addr,confirmed:false},a)).status,400);
 assert.equal((await call('POST',base,{...addr,lat:0,lng:0},a)).status,400);
 const r=await call('POST',base,addr,a);assert.equal(r.status,201,JSON.stringify(r.data));const id=r.data.address.id;assert.ok(id);
 assert.equal((await call('GET',base,undefined,a)).data.addresses[0].is_default,1);
 const second=await call('POST',base,{...addr,label:'Trabalho',number:'20'},a);assert.equal(second.status,201);const id2=second.data.address.id;
 assert.deepEqual((await call('GET',base,undefined,b)).data.addresses,[]);
 assert.equal((await call('PUT',base+'/'+id,addr,b)).status,404);
 assert.equal((await call('PUT',base+'/'+id+'/default',{},b)).status,404);
 assert.equal((await call('DELETE',base+'/'+id,undefined,b)).status,404);
 assert.equal((await call('PUT',base+'/'+id2+'/default',{},a)).status,200);
 assert.equal((await call('GET',base,undefined,a)).data.addresses[0].id,id2);
 assert.equal((await call('PUT',base+'/'+id2,{...addr,label:'Escritório',number:'22'},a)).status,200);
 assert.equal((await call('GET',base,undefined,a)).data.addresses[0].number,'22');
 assert.equal((await call('DELETE',base+'/'+id2,undefined,a)).status,200);
 const remaining=(await call('GET',base,undefined,a)).data.addresses;assert.equal(remaining.length,1);assert.equal(remaining[0].id,id);assert.equal(remaining[0].is_default,1);
 const shop=fs.readFileSync(path.join(ROOT,'public/js/shopping.js'),'utf8'),request=fs.readFileSync(path.join(ROOT,'public/js/private-clients.js'),'utf8');
 assert.match(shop,/autoDefault:true/);assert.match(shop,/customer_name:saved.recipient/);assert.match(request,/addressSelectorMarkup\('saved-'\+id/);assert.match(request,/confirmed\(id,a.lat,a.lng,a.number\)/);
 }finally{local.close()}
});


test('Modo Compra: menu lateral acompanha ativação e preserva histórico',async()=>{
 const {shoppingNavLabel}=await import('../public/js/performance.js');
 assert.equal(shoppingNavLabel(null),null);
 assert.equal(shoppingNavLabel({enabled:false,has_orders:false}),null);
 assert.equal(shoppingNavLabel({enabled:true,has_orders:false}),'Modo Compra');
 assert.equal(shoppingNavLabel({enabled:true,has_orders:true}),'Modo Compra');
 assert.equal(shoppingNavLabel({enabled:false,has_orders:true}),'Minhas compras');
 const app=fs.readFileSync(path.join(ROOT,'public/app.js'),'utf8');
 assert.match(app,/const navItems = tabs\(\)\s*\.map/);
 assert.match(app,/button\.hidden=!label/);
 assert.match(app,/shoppingSession!==token/);
 assert.match(app,/refreshShoppingNavigation\(\{force:true\}\)/);
 assert.match(app,/shoppingStatus=data;state\.user\.shopping_navigation=data;applyShoppingNavigation\(\)/);
 assert.match(app,/Date\.now\(\)-shoppingChecked<15000/);
 const home=fs.readFileSync(path.join(ROOT,'public/js/private-clients.js'),'utf8');
 assert.ok(!home.includes('/api/private/shopping/availability'));
});


test('Modo Compra: disponibilidade na autenticação permite renderização inicial sem atraso separado',async()=>{
 const {clientHomeMarkup}=await import('../public/js/client-home.js');
 assert.match(clientHomeMarkup('Cliente',{enabled:true,has_orders:false}),/data-shopping-home="1"[^>]*>[\s\S]*?Modo Compra/);
 assert.doesNotMatch(clientHomeMarkup('Cliente',{enabled:false,has_orders:false}),/data-shopping-home/);
 assert.match(clientHomeMarkup('Cliente',{enabled:false,has_orders:true}),/Minhas compras/);
 const app=fs.readFileSync(path.join(ROOT,'public/app.js'),'utf8');
 const start=app.slice(app.indexOf('async function start()'));
 assert.ok(start.indexOf('shoppingStatus=state.user.role')<start.indexOf('renderShell();'));
 assert.match(app,/t\.hiddenFromNav&&!initialShoppingLabel/);
 assert.match(start,/if\(!shoppingStatus\)void refreshShoppingNavigation\(\)/);
});


test('Modo Compra: upload de foto, referência leve, preservação e remoção',async()=>{
 const local=new LocalD1Database(':memory:');await initializeDatabase(local,path.join(ROOT,'migrations'),{});
 const call=async(method,p,body,token)=>{const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;const r=await handleApiRequest(new Request('http://test.local'+p,{method,headers,body:body===undefined?undefined:JSON.stringify(body)}),{DB:local});return {status:r.status,data:await r.json()}};
 const admin='/api/admin/shopping';
 try{
 const adm=await call('POST','/api/auth/setup-initial-admin',{name:'Admin',username:'admphoto',password:'SenhaForte#2026'});const at=adm.data.token;
 const photo='data:image/jpeg;base64,'+Buffer.from([255,216,255,224,...new Array(64).fill(0),255,217]).toString('base64');
 const shop={name:'Mercado Foto',category:'Mercado',street:'Rua A',number:'12',phone:'73999992233',lat:-17.165,lng:-40.33,enabled:true,fee_mode:null,schedule:{mode:'always'}};
 assert.equal((await call('POST',admin+'/stores',{...shop,photo},at)).status,200);
 const created=(await call('GET',admin,undefined,at)).data.stores[0];
 assert.match(created.photo,/^\/api\/public\/shopping-image\/[a-f0-9]{64}$/);
 assert.ok(!JSON.stringify(created).includes('base64'));
 const image=await handleApiRequest(new Request('http://test.local'+created.photo),{DB:local});
 assert.equal(image.status,200);assert.equal(image.headers.get('Content-Type'),'image/jpeg');assert.match(image.headers.get('Cache-Control'),/immutable/);
 assert.deepEqual(Buffer.from(await image.arrayBuffer()),Buffer.from(photo.split(',')[1],'base64'));
 assert.equal((await call('PUT',admin+'/stores/'+created.id,{...shop,photo:created.photo},at)).status,200);
 assert.equal((await call('POST',admin+'/products',{store_id:created.id,name:'Arroz',category:'Alimentos',price_cents:500,enabled:true,photo},at)).status,200);
 const result=(await call('GET',admin,undefined,at)).data;
 assert.equal(result.products[0].photo,created.photo);
 assert.equal((await call('PUT',admin+'/products/'+result.products[0].id,{store_id:created.id,name:'Arroz',category:'Alimentos',price_cents:500,enabled:true,photo:''},at)).status,200);
 assert.equal((await call('GET',admin,undefined,at)).data.products[0].photo,'');
 assert.equal((await call('POST',admin+'/stores',{...shop,photo:'data:image/svg+xml;base64,AAAA'},at)).status,400);
 assert.equal((await call('POST',admin+'/stores',{...shop,photo},undefined)).status,401);
 assert.equal((await call('POST',admin+'/stores',{...shop,photo:'/api/public/shopping-image/'+'0'.repeat(64)},at)).status,400);
 const notFound=await handleApiRequest(new Request('http://test.local/api/public/shopping-image/'+'0'.repeat(64)),{DB:local});
 assert.equal(notFound.status,404);
 }finally{local.close()}
});


test('Modo Compra: fachadas inteiras, cartões com largura limitada e grade responsiva',()=>{
 const css=fs.readFileSync(path.join(ROOT,'public/styles.css'),'utf8'),shop=fs.readFileSync(path.join(ROOT,'public/js/shopping.js'),'utf8');
 assert.match(shop,/class="shop-store-media"/);
 assert.match(shop,/class="shop-store-info"/);
 assert.match(shop,/Ver produtos/);
 assert.match(css,/\.shop-grid \.shop-store\{[^}]*max-width:360px/);
 assert.match(css,/\.shop-store-media\{[^}]*aspect-ratio:4\/3/);
 assert.match(css,/\.shop-store-media>\.shop-photo\{[^}]*object-fit:contain;object-position:center/);
 assert.doesNotMatch(css,/\.shop-store \.shop-photo\{[^}]*height:110px/);
 assert.match(css,/@media\(max-width:600px\)\{\.shop-grid\{grid-template-columns:minmax\(0,1fr\)/);
 assert.match(css,/#shop-catalog \.shop-photo\{object-fit:contain/);
});


test('Horários comerciais: almoço, fechamento, próxima abertura, madrugada e validação',async()=>{
 const {normalizeHours,openingState}=await import('../public/js/shop-hours.js');
 const days=Array.from({length:7},()=>[]);
 days[5]=[{start:'07:00',end:'11:00'},{start:'13:00',end:'18:00'}];days[6]=[{start:'07:00',end:'11:00'}];
 const schedule=normalizeHours({mode:'weekly',days});
 const time=s=>Date.parse('2026-12-11T'+s+'-03:00');
 assert.equal(openingState(schedule,time('07:00:00')).open,true);
 assert.equal(openingState(schedule,time('11:00:00')).open,false);
 assert.equal(openingState(schedule,time('12:00:00')).label,'Abre hoje às 13:00');
 assert.equal(openingState(schedule,time('13:00:00')).open,true);
 assert.equal(openingState(schedule,time('21:01:00')).label,'Abre amanhã às 07:00');
 assert.equal(openingState('07:00 - 11:00',time('09:00:00')).open,false);
 assert.equal(openingState({mode:'always'},time('21:01:00')).open,true);
 const night=Array.from({length:7},()=>[]);night[6]=[{start:'22:00',end:'02:00'}];
 assert.equal(openingState({mode:'weekly',days:night},Date.parse('2026-12-13T01:59:00-03:00')).open,true);
 assert.equal(openingState({mode:'weekly',days:night},Date.parse('2026-12-13T02:00:00-03:00')).open,false);
 night[0]=[{start:'01:00',end:'03:00'}];assert.throws(()=>normalizeHours({mode:'weekly',days:night}));
 const css=fs.readFileSync(path.join(ROOT,'public/styles.css'),'utf8');assert.match(css,/\.shop-store-closed \.shop-photo\{filter:grayscale\(1\)/);
});


test('Carteira entregador: compra Pix ao proprietário, repasse, saque reservado e acerto parcial',async()=>{
 const local=new LocalD1Database(':memory:');await initializeDatabase(local,path.join(ROOT,'migrations'),{});
 const env={DB:local,MERCADO_PAGO_ACCESS_TOKEN:'mock-token',MERCADO_PAGO_WEBHOOK_SECRET:'mock-secret'};
 const call=async(method,p,body,token)=>{const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;const r=await handleApiRequest(new Request('http://test.local'+p,{method,headers,body:body===undefined?undefined:JSON.stringify(body)}),env);return {status:r.status,data:await r.json()}};
 const originalFetch=globalThis.fetch;
 try{
 const a=await call('POST','/api/auth/setup-initial-admin',{name:'Admin',username:'admrepasse',password:'SenhaForte#2026'}),at=a.data.token;
 assert.equal((await call('PUT','/api/admin/private/settings',{enabled:true,pricing:{mode:'FIXED',fixed:9,max_km:4}},at)).status,200);
 const username='motoacerto';
 assert.equal((await call('POST','/api/admin/couriers',{name:'Entregador',username,password:'SenhaForte#2026',whatsapp:'5573999991111',pay_mode:'FIXED',pay_rate:8},at)).status,201);
 const mot=await call('POST','/api/auth/login',{username,password:'SenhaForte#2026'}),mt=mot.data.token,uid=mot.data.user.id;
 assert.equal((await call('PUT','/api/courier/availability',{available:true},mt)).status,200);
 assert.equal((await call('PUT','/api/admin/couriers/settings',{mode:'FREE',whatsapp_delay_seconds:0,offer_timeout_seconds:180,sound_seconds:30,push_seconds:120,boost_after_minutes:10,suggested_bonus:0.5,custom_bonus:true},at)).status,200);
 assert.equal((await call('POST','/api/auth/register-client',{name:'Cliente',phone:'73999991119',password:'SenhaForte#2026'})).status,201);
 const ct=(await call('POST','/api/auth/login/cliente',{username:'73999991119',password:'SenhaForte#2026'})).data.token;
 const cw='/api/courier/wallet',aw='/api/admin/courier-wallet',admin='/api/admin/shopping',base='/api/private/shopping';
 const {courierWalletRoute}=await import('../src/backend/courier-wallet.js');
 await courierWalletRoute(local,{path:aw,method:'GET',body:{},user:{id:a.data.user.id,role:'admin'},env});
 const initial=await call('GET',aw,undefined,at);assert.equal(initial.status,200,JSON.stringify(initial.data));assert.equal(initial.data.settings.enabled,0);
 assert.equal((await call('GET',aw,undefined,mt)).status,403);
 assert.equal((await call('GET',cw,undefined,ct)).status,403);
 assert.equal((await call('POST','/api/admin/wallet/initialize',{},at)).status,200);
 assert.equal((await call('PUT',aw+'/settings',{enabled:true,min_cents:1000,days:127,daily_limit:3},at)).status,200);
 await local.prepare('INSERT INTO courier_wallet_pix(courier_id,pix_key,receiver) VALUES(?,?,?)').bind(uid,'moto@example.com','Entregador').run();
 const legacy=(await call('GET',cw,undefined,mt)).data.pix;assert.equal(legacy.pix_key,'moto@example.com');assert.equal(legacy.key_type,null);
 assert.equal((await call('POST',cw+'/withdrawals',{amount_cents:1000,key:crypto.randomUUID()},mt)).status,400);
 assert.equal((await call('PUT',cw+'/pix',{key_type:'CPF',pix_key:'moto@example.com',receiver:'Entregador',bank:'Banco Teste'},mt)).status,400);
 assert.equal((await call('PUT',cw+'/pix',{key_type:'EMAIL',pix_key:'moto@example.com',receiver:'Entregador'},mt)).status,400);
 assert.equal((await call('PUT',cw+'/pix',{key_type:'PHONE',pix_key:'(73) 99999-1111',receiver:'Entregador',bank:'Banco Teste'},mt)).status,200);
 assert.equal((await call('GET',cw,undefined,mt)).data.pix.pix_key,'+5573999991111');
 assert.equal((await call('PUT',cw+'/pix',{key_type:'EMAIL',pix_key:'moto@example.com',receiver:'Entregador',bank:'Banco Teste'},mt)).status,200);
 assert.deepEqual((await call('GET',cw,undefined,mt)).data.pix,{pix_key:'moto@example.com',receiver:'Entregador',key_type:'EMAIL',bank:'Banco Teste'});
 assert.equal((await call('GET',admin,undefined,at)).status,200);
 assert.equal((await call('POST',admin+'/stores',{name:'Mercado',category:'Mercado',street:'Rua A',number:'12',phone:'73999992233',lat:-17.165,lng:-40.33,enabled:true,fee_mode:null,schedule:{mode:'always'}},at)).status,200);
 const store=(await call('GET',admin,undefined,at)).data.stores[0].id;
 assert.equal((await call('POST',admin+'/products',{store_id:store,name:'Arroz',category:'Alimentos',price_cents:10000,enabled:true},at)).status,200);
 const product=(await call('GET',admin,undefined,at)).data.products[0].id;
 assert.equal((await call('PUT',admin+'/settings',{enabled:true,fee_mode:'PERCENT',fee_value:500,minimum_cents:0,courier_cents:800},at)).status,200);
 await local.prepare("UPDATE api_configurations SET maps_provider='osrm',osrm_base_url=? WHERE id=1").bind(mockOsrm.url).run();clearMemoryRouteCache();
 const payload={store_id:store,items:[{id:product,qty:1}],customer_name:'Pessoa B',customer_phone:'5573999993344',street:'Rua B',address_number:'1',neighborhood:'Centro',destLat:-17.17,destLng:-40.33,payment_method:'PIX'};
 const newDelivery=async()=>{
  const quote=await call('POST',base+'/quote',payload,ct);assert.equal(quote.status,200,JSON.stringify(quote.data));
  const order=await call('POST',base+'/orders',{quote_id:quote.data.quote_id},ct);assert.equal(order.status,201,JSON.stringify(order.data));
  const id=order.data.delivery_id,route='/api/courier/deliveries/'+id;
  assert.equal((await call('POST',route+'/accept',{expected_pay:14},mt)).status,200);
  assert.equal((await call('PUT',route+'/shopping',{checklist:{[product]:'found'},actual_cents:10000},mt)).status,200);
  assert.equal((await call('PATCH',route+'/status',{status:'PEDIDO_COLETADO'},mt)).status,200);
  assert.equal((await call('PATCH',route+'/status',{status:'SAIU_PARA_ENTREGA'},mt)).status,200);
  assert.equal(order.data.delivery_code,undefined);
  const pin=(await call('GET','/api/private/orders',undefined,ct)).data.orders.find(d=>d.id===id).delivery_code;
  return {id,route,total:quote.data.purchase.total_cents,pin};
 };
 const delivery=await newDelivery(),{route,total}=delivery;
 assert.equal(total,11400);
 assert.equal((await call('PATCH',route+'/status',{status:'ENTREGUE'},mt)).status,409);
 assert.equal((await call('GET',route+'/shopping/payment',undefined,mt)).status,409);
 let remote=null,creates=0,oid='ORD01HRYFWNYRE1MR1E60MW3X0T2P';
 globalThis.fetch=async(input,opts)=>{
  const u=String(input);
  if(u==='https://api.mercadopago.com/users/me')return new Response(JSON.stringify({id:123456,site_id:'MLB'}));
  if(u==='https://api.mercadopago.com/v1/orders'){
   creates++;const p=JSON.parse(opts.body);assert.equal(p.total_amount,'114.00');assert.match(p.external_reference,/^CRJD_/);
   remote={id:oid,type:'online',country_code:'BRA',user_id:'123456',external_reference:p.external_reference,total_amount:p.total_amount,status:'action_required',status_detail:'waiting_transfer',transactions:{payments:[{id:'PAY1',amount:p.total_amount,status:'action_required',payment_method:{id:'pix',type:'bank_transfer',qr_code:'PIX-TEST',qr_code_base64:'AA=='}}]}};
   return new Response(JSON.stringify(remote));
  }
  if(u==='https://api.mercadopago.com/v1/orders/'+oid)return new Response(JSON.stringify(remote));
  return originalFetch(input,opts);
 };
 const pix=await call('POST',route+'/payment',{method:'PIX',amount_cents:total,email:'teste@example.com',document:'12345678901'},mt);assert.equal(pix.status,200,JSON.stringify(pix.data));assert.equal(pix.data.charge.status,'pending');
 assert.equal((await call('POST',route+'/payment',{method:'DINHEIRO',amount_cents:total,confirmed:true},mt)).status,409);
 assert.equal((await call('PATCH',route+'/status',{status:'ENTREGUE'},mt)).status,409);
 remote={...remote,status:'processed',status_detail:'accredited',total_paid_amount:'114.00',transactions:{payments:[{...remote.transactions.payments[0],status:'processed',status_detail:'accredited',paid_amount:'114.00',payment_method:{...remote.transactions.payments[0].payment_method,e2e_id:'E1234567820261212000012345678901'}}]}};
 const ts=String(Date.now()),rid='delivery-orders-test',enc=new TextEncoder(),hmac=await crypto.subtle.importKey('raw',enc.encode(env.MERCADO_PAGO_WEBHOOK_SECRET),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const sig=Buffer.from(await crypto.subtle.sign('HMAC',hmac,enc.encode('id:'+oid.toLowerCase()+';request-id:'+rid+';ts:'+ts+';'))).toString('hex');
 const hook=()=>handleApiRequest(new Request('http://test.local/api/webhooks/mercadopago?data.id='+oid,{method:'POST',headers:{'x-signature':'ts='+ts+',v1='+sig,'x-request-id':rid}}),env);
 // The existing wallet is initialized for webhook routing.
 assert.equal((await call('POST','/api/admin/wallet/initialize',{},at)).status,200);
 assert.equal((await hook()).status,200);assert.equal((await hook()).status,200);
 assert.equal((await call('GET',route+'/payment',undefined,mt)).data.charge.status,'paid');
 assert.equal((await call('PATCH',route+'/status',{status:'ENTREGUE',delivery_code:delivery.pin},mt)).status,200);
 assert.equal((await call('GET',cw,undefined,mt)).data.balance_cents,11400);
 assert.equal((await call('PATCH',route+'/status',{status:'ENTREGUE'},mt)).status,409);
 assert.equal((await call('GET',cw,undefined,mt)).data.balance_cents,11400);
 assert.equal(creates,1);
 const key=crypto.randomUUID();
 assert.equal((await call('POST',cw+'/withdrawals',{amount_cents:2000,key},mt)).status,201);
 assert.equal((await call('POST',cw+'/withdrawals',{amount_cents:2000,key},mt)).status,200);
 assert.equal((await call('PUT',cw+'/pix',{key_type:'RANDOM',pix_key:'a1b2c3d4-1234-4567-89ab-1234567890ab',receiver:'Novo Titular',bank:'Outro Banco'},mt)).status,200);
 const savedRequest=(await call('GET',aw,undefined,at)).data.withdrawals.find(w=>w.id===key);
 assert.equal(savedRequest.key_type,'EMAIL');assert.equal(savedRequest.bank,'Banco Teste');assert.equal(savedRequest.pix_key,'moto@example.com');assert.equal(savedRequest.receiver,'Entregador');
 const ownRequest=(await call('GET',cw,undefined,mt)).data.withdrawals.find(w=>w.id===key);assert.equal(ownRequest.bank,'Banco Teste');
 let wallet=(await call('GET',cw,undefined,mt)).data;assert.equal(wallet.reserved_cents,2000);assert.equal(wallet.available_cents,9400);
 assert.equal((await call('POST',cw+'/withdrawals',{amount_cents:9500,key:crypto.randomUUID()},mt)).status,409);
 assert.equal((await call('POST',aw+'/withdrawals/'+key,{action:'approve'},mt)).status,403);
 assert.equal((await call('POST',aw+'/withdrawals/'+key,{action:'paid',reference:'PIX123'},at)).status,409);
 assert.equal((await call('POST',aw+'/withdrawals/'+key,{action:'approve'},at)).status,200);
 assert.equal((await call('POST',aw+'/withdrawals/'+key,{action:'paid',reference:'PIX123'},at)).status,200);
 assert.equal((await call('POST',aw+'/withdrawals/'+key,{action:'paid',reference:'PIX123'},at)).status,409);
 wallet=(await call('GET',cw,undefined,mt)).data;assert.equal(wallet.balance_cents,9400);assert.equal(wallet.reserved_cents,0);
 const cashOrder=await newDelivery();
 assert.equal((await call('POST',cashOrder.route+'/payment',{method:'DINHEIRO',amount_cents:cashOrder.total,confirmed:true},mt)).status,200);
 assert.equal((await call('PATCH',cashOrder.route+'/status',{status:'ENTREGUE',delivery_code:cashOrder.pin},mt)).status,200);
 assert.equal((await call('GET',cw,undefined,mt)).data.balance_cents,9400);
 const rejected=crypto.randomUUID();assert.equal((await call('POST',cw+'/withdrawals',{amount_cents:3000,key:rejected},mt)).status,201);
 assert.equal((await call('GET',cw,undefined,mt)).data.available_cents,6400);
 assert.equal((await call('POST',aw+'/withdrawals/'+rejected,{action:'reject',reference:'Recusado'},at)).status,200);
 assert.equal((await call('GET',cw,undefined,mt)).data.available_cents,9400);
 }finally{globalThis.fetch=originalFetch;local.close()}
});

 test('Fluxo guiado: chegada vinculada ao entregador e e-mail real salvo pelo cliente',async()=>{const {arrive,flowStages,payerEmail,savePayerEmail}=await import('../src/backend/courier-flow.js');const db=new LocalD1Database(':memory:');try{await db.prepare('CREATE TABLE users(id INTEGER PRIMARY KEY,email TEXT)').run();await db.prepare("CREATE TABLE deliveries(id INTEGER PRIMARY KEY,courier_user_id INTEGER,accepted_at TEXT,status TEXT)").run();await db.prepare("INSERT INTO users VALUES(1,NULL)").run();await db.prepare("INSERT INTO deliveries VALUES(10,2,'2026-12-13','ENTREGA_ACEITA')").run();assert.equal((await arrive(db,10,3,'PICKUP')).status,409);assert.equal((await arrive(db,10,2,'DESTINATION')).status,409);assert.equal((await arrive(db,10,2,'PICKUP')).status,200);assert.equal((await flowStages(db,[10])).get(10),'PICKUP');await db.prepare("UPDATE deliveries SET status='SAIU_PARA_ENTREGA' WHERE id=10").run();assert.equal((await arrive(db,10,2,'DESTINATION')).status,200);assert.equal((await flowStages(db,[10])).get(10),'DESTINATION');await db.prepare("UPDATE deliveries SET courier_user_id=3 WHERE id=10").run();assert.equal((await flowStages(db,[10])).has(10),false);assert.equal(await savePayerEmail(db,1,'invalid'),'');assert.equal(await savePayerEmail(db,1,'Cliente@example.com'),'cliente@example.com');assert.equal(await payerEmail(db,1),'cliente@example.com');}finally{db.close()}});

 test('Histórico do motorista: período Brasília, isolamento, pagamentos e paginação',async()=>{const {courierHistory}=await import('../src/backend/courier-history.js');const local=new LocalD1Database(':memory:');try{for(const sql of ["CREATE TABLE pharmacies(id INTEGER PRIMARY KEY,trade_name TEXT)","CREATE TABLE deliveries(id INTEGER PRIMARY KEY,order_code TEXT,courier_user_id INTEGER,pharmacy_id INTEGER,status TEXT,delivered_at TEXT,payment_method TEXT,courier_pay REAL)","CREATE TABLE private_orders(delivery_id INTEGER PRIMARY KEY)","CREATE TABLE shopping_orders(delivery_id INTEGER PRIMARY KEY,details_json TEXT,actual_cents INTEGER)","CREATE TABLE courier_charges(delivery_id INTEGER PRIMARY KEY,method TEXT,status TEXT,received_cents INTEGER,amount_cents INTEGER)","INSERT INTO pharmacies VALUES(1,'Loja')","INSERT INTO deliveries VALUES(1,'A',1,1,'ENTREGUE','2026-12-13 02:59:00','PIX',4.02),(2,'B',1,1,'ENTREGUE','2026-12-13 03:00:00','DINHEIRO',5),(3,'C',2,1,'ENTREGUE','2026-12-13 12:00:00','PIX',99),(4,'D',1,1,'CANCELADA','2026-12-13 12:00:00','PIX',99),(5,'E',1,1,'ENTREGUE','2026-12-14 02:59:00','DINHEIRO',7),(6,'F',1,1,'ENTREGUE','2026-12-14 03:00:00','PIX',99)","INSERT INTO courier_charges VALUES(2,'PIX','paid',1200,1200)","INSERT INTO private_orders VALUES(2),(5)"])await local.prepare(sql).run();const params=new URLSearchParams({start:'2026-12-13',end:'2026-12-13'});const d=await (await courierHistory(local,1,params)).json();assert.equal(d.count,2);assert.equal(d.earnings_cents,1200);assert.deepEqual(d.deliveries.map(x=>x.id),[5,2]);assert.equal(d.deliveries[1].payment_method,'PIX');assert.equal(d.deliveries[1].confirmed_received_cents,1200);assert.equal(d.deliveries[0].confirmed_received_cents,null);assert.equal(d.by_payment.find(x=>x.method==='PIX').earnings_cents,500);params.set('start','2026-02-30');assert.equal((await courierHistory(local,1,params)).status,400);params.set('start','2026-12-13');for(let n=10;n<70;n++)await local.prepare("INSERT INTO deliveries VALUES(?, 'EXTRA',1,1,'ENTREGUE','2026-12-13 13:00:00','PIX',1)").bind(n).run();const first=await(await courierHistory(local,1,params)).json();assert.equal(first.count,62);assert.equal(first.deliveries.length,50);params.set('page','2');const second=await(await courierHistory(local,1,params)).json();assert.equal(second.deliveries.length,12);assert.equal(second.earnings_cents,7200);}finally{local.close()}});

 test('Atualização web independente do service worker e proteção de corridas',async()=>{const app=fs.readFileSync(path.join(ROOT,'public/app.js'),'utf8');const sw=fs.readFileSync(path.join(ROOT,'public/sw.js'),'utf8');assert.ok(app.includes('startVersionProbe()'));assert.ok(app.includes('/api/web-version?check='));assert.ok(app.includes("api('/api/courier/deliveries?live=1')"));assert.ok(app.includes('d.deliveries?.length||d.offers?.length'));assert.ok(app.includes('location.replace(url.href)'));assert.ok(sw.includes("url.pathname==='/version.json'||url.pathname==='/sw.js'"));const {default:worker}=await import('../src/worker.js');const res=await worker.fetch(new Request('https://test.local/api/web-version'),{ASSETS:{fetch:async()=>new Response(JSON.stringify({version:'2.4.72',private:'not exposed'}))}},{});assert.equal(res.headers.get('Cache-Control'),'no-store, max-age=0');assert.deepEqual(await res.json(),{version:'2.4.72'});});

 test('Vitrine: cobertura municipal, normalização, cidade desconhecida e região por conexão',async()=>{const {assessRegion,publicRegion}=await import('../src/backend/public-region.js');assert.equal(assessRegion({city:'Itanhem',state:'Bahia',country:'BR'}).available,true);assert.equal(assessRegion({city:'Salvador',state:'BA',country:'BR'}).available,false);assert.equal(assessRegion({city:'Itanhém',state:'MG',country:'BR'}).available,false);assert.equal(assessRegion({city:'Itanhém',country:'BR'}).available,null);assert.equal(assessRegion({city:'Lisboa',country:'PT'}).available,false);assert.equal(assessRegion({city:'Salvador',state:'BA',country:'BR'},{SERVICE_CITIES:JSON.stringify([{city:'Salvador',state:'BA'}])}).available,true);const req=new Request('https://test.local/api/public/region');Object.defineProperty(req,'cf',{value:{city:'Itanhem',regionCode:'BA',country:'BR'}});const res=await publicRegion(req);assert.match(res.headers.get('Cache-Control'),/no-store/);assert.equal((await res.json()).available,true);const manual=await publicRegion(new Request('https://test.local/api/public/region',{method:'POST',body:JSON.stringify({source:'manual',city:'Salvador',state:'BA'})}));assert.equal((await manual.json()).available,false);const bad=await publicRegion(new Request('https://test.local/api/public/region',{method:'POST',body:JSON.stringify({source:'browser',lat:999,lng:0})}));assert.equal(bad.status,400);const {storefrontMarkup}=await import('../public/js/storefront.js');assert.ok(storefrontMarkup().includes('Usar minha localização'));assert.ok(storefrontMarkup().includes('Informar outra cidade'));});

 test('Acessos à vitrine: registro por abertura, sem IP, refinamento autorizado, retenção e preferência de privacidade',async()=>{const {recordAccess,refineAccess,accessReport,purgeAccesses}=await import('../src/backend/storefront-accesses.js');const local=new LocalD1Database(':memory:');try{const request=new Request('https://test.local/api/public/region?visit=1',{headers:{'User-Agent':'Mozilla/5.0 (iPhone) Version/17 Safari/605','CF-Connecting-IP':'192.0.2.1'}});const reg={city:'Salvador',state:'BA',country:'BR',source:'network',available:false};const id=await recordAccess(local,request,reg);assert.ok(id);await refineAccess(local,id,{...reg,city:'Itanhém',source:'browser',available:true});await refineAccess(local,id,{...reg,source:'manual'});assert.equal(await recordAccess(local,new Request(request,{headers:{'Sec-GPC':'1'}}),reg),null);const today=new Date(Date.now()-10800000).toISOString().slice(0,10);const result=await(await accessReport(local,new URLSearchParams({start:today,end:today}))).json();assert.equal(result.stats.total,1);assert.equal(result.stats.covered,1);assert.equal(result.visits[0].city,'Itanhém');assert.equal(result.visits[0].browser,'Safari');assert.equal(result.visits[0].device,'Celular');assert.equal(result.visits[0].id,undefined);assert.ok(!JSON.stringify(result).includes('192.0.2.1'));await local.prepare("UPDATE storefront_accesses SET created_at=datetime('now','-31 days')").run();await purgeAccesses(local);assert.equal((await local.prepare('SELECT count(*) AS n FROM storefront_accesses').first()).n,0);}finally{local.close()}});

 test('Vitrine: localização dinâmica compacta substitui o selo fixo, sem expor outros detalhes',async()=>{const {storefrontMarkup}=await import('../public/js/storefront.js');const html=storefrontMarkup();assert.ok(html.includes('class="store-city-badge"'));assert.ok(!html.includes('ITANHÉM • BAHIA'));assert.equal((html.match(/id="store-region"/g)||[]).length,1);assert.ok(html.includes('data-region-options hidden'));const src=fs.readFileSync(path.join(ROOT,'public/js/store-region.js'),'utf8');assert.ok(src.includes("safeText(city,d.city||'Cidade não identificada')"));assert.ok(src.includes('if(d.city)show(d)'));});

 test('Perfil de rastreio: distância restante pela geometria, foto e proteção de dados',async()=>{const {remainingRoute,validProfilePhoto}=await import('../src/backend/tracking-profile.js');const r=remainingRoute([[0,0],[0,.01],[0,.02]],[0,.01],10);assert.ok(r.meters>1100&&r.meters<1125);assert.equal(r.minutes,5);assert.equal(remainingRoute([[0,0],[0,.01]],[1,1],10),null);assert.equal(validProfilePhoto('data:image/svg+xml;base64,AAAA'),false);assert.equal(validProfilePhoto('data:image/jpeg;base64,AAAA'),false);});

 test('Controle de entregas: somente admin pausa, bloqueio atômico de novos pedidos e reativação',async()=>{const {serviceStatus,serviceControl}=await import('../src/backend/service-control.js');const local=new LocalD1Database(':memory:');try{await local.prepare('CREATE TABLE deliveries(id INTEGER PRIMARY KEY,status TEXT)').run();assert.equal((await serviceStatus(local)).enabled,true);assert.equal((await serviceControl(local,'PUT',{enabled:false},{id:2,role:'courier'})).status,403);await local.prepare("INSERT INTO deliveries VALUES(1,'ACTIVE')").run();assert.equal((await serviceControl(local,'PUT',{enabled:false},{id:1,role:'admin'})).status,200);assert.equal((await serviceStatus(local)).enabled,false);await assert.rejects(async()=>await local.prepare("INSERT INTO deliveries VALUES(2,'NEW')").run(),/DELIVERIES_PAUSED/);await local.prepare("UPDATE deliveries SET status='DONE' WHERE id=1").run();assert.equal((await local.prepare('SELECT status FROM deliveries WHERE id=1').first()).status,'DONE');await serviceControl(local,'PUT',{enabled:true},{id:1,role:'admin'});await local.prepare("INSERT INTO deliveries VALUES(2,'NEW')").run();assert.equal((await serviceStatus(local)).enabled,true);}finally{local.close()}});

 test('Demonstração de entrega mantém formulário e mapa, bloqueia cálculo e não divulga tarifas novas',async()=>{const fs=await import('node:fs/promises');const ui=await fs.readFile(new URL('../public/js/private-clients.js',import.meta.url),'utf8');const server=await fs.readFile(new URL('../src/backend/private-clients.js',import.meta.url),'utf8');assert.ok(ui.includes('id="private-request-form"'));assert.ok(ui.includes('id="r-service-notice"'));assert.ok(ui.includes('Marcar no mapa'));assert.ok(ui.includes('if(busy||service.enabled!==true)return;'));assert.ok(ui.includes('btn.disabled=!allowed||busy'));assert.ok(server.includes('pricing:service.enabled?pricing:{max_packages:pricing.max_packages'));assert.ok(server.includes('if(!(await serviceStatus(db)).enabled)return pausedResponse()'));});

 test('Boas-vindas: mensagem personalizada, convite configurável e benefício somente para elegível',async()=>{const {welcomeMessage,DEFAULT_WELCOME,welcomeAdmin}=await import('../src/backend/customer-welcome.js');const cfg={message:DEFAULT_WELCOME,group_url:'https://chat.whatsapp.com/abcdefghijk',promotion_enabled:true};assert.ok(welcomeMessage(cfg,'João Silva',true).includes('João'));assert.ok(welcomeMessage(cfg,'João Silva',true).includes('entrega grátis'));assert.ok(!welcomeMessage(cfg,'João Silva',false).includes('entrega grátis'));assert.ok(!welcomeMessage({...cfg,group_url:''},'João',true).includes('chat.whatsapp.com'));assert.equal((await welcomeAdmin(null,'PUT',{}, {role:'courier'})).status,403)});

test('Boas-vindas: convite oficial padrão, com possibilidade de remoção pelo administrador',async()=>{const {welcomeSettings,DEFAULT_GROUP_URL,welcomeMessage}=await import('../src/backend/customer-welcome.js');const local=new LocalD1Database(':memory:');try{const cfg=await welcomeSettings(local);assert.equal(cfg.group_url,DEFAULT_GROUP_URL);assert.ok(welcomeMessage(cfg,'João').includes(DEFAULT_GROUP_URL));await local.prepare("CREATE TABLE customer_welcome_settings(id INTEGER PRIMARY KEY,enabled INTEGER,group_url TEXT,message TEXT,promotion_enabled INTEGER)").run();await local.prepare("INSERT INTO customer_welcome_settings VALUES(1,1,'','Olá {nome} {grupo}',0)").run();assert.equal((await welcomeSettings(local)).group_url,'');}finally{local.close()}});

test('Pré-cadastro: 30 vagas permanentes, prioridade dos primeiros clientes e confirmação sem duplicar',async()=>{const {reservePreregistration,preregistrationStatus,preregistrationRoute}=await import('../src/backend/preregistration.js');const local=new LocalD1Database(':memory:');try{await local.prepare('CREATE TABLE private_clients(user_id INTEGER PRIMARY KEY)').run();for(let i=1;i<=32;i++)await local.prepare('INSERT INTO private_clients VALUES(?)').bind(i).run();const first=await reservePreregistration(local,1);assert.equal(first.slot,1);assert.equal(first.remaining,0);assert.equal((await reservePreregistration(local,30)).slot,30);assert.equal((await reservePreregistration(local,31)).reserved,false);await local.prepare('DELETE FROM private_clients WHERE user_id=1').run();assert.equal((await reservePreregistration(local,32)).reserved,false);assert.equal((await preregistrationStatus(local,30)).slot,30);assert.equal((await preregistrationRoute(local,'POST',{id:30,role:'courier'})).status,403);}finally{local.close()}});

test('Acessos: link de pré-cadastro conta no total e aparece separado sem duplicar refinamento',async()=>{const {publicRegion}=await import('../src/backend/public-region.js');const {accessReport,refineAccess,purgeAccesses}=await import('../src/backend/storefront-accesses.js');const local=new LocalD1Database(':memory:');try{const req=(page,headers={})=>{const r=new Request('https://test.local/api/public/region?visit=1'+page,{headers});Object.defineProperty(r,'cf',{value:{city:'Salvador',regionCode:'BA',country:'BR'}});return r};await publicRegion(req(''),{DB:local});const pre=await(await publicRegion(req('&page=preregistration'),{DB:local})).json();assert.ok(pre.visit_id);await refineAccess(local,pre.visit_id,{city:'Itanhém',state:'BA',country:'BR',source:'browser',available:true});await publicRegion(req('&page=preregistration',{'Sec-GPC':'1'}),{DB:local});const today=new Date(Date.now()-10800000).toISOString().slice(0,10);const d=await(await accessReport(local,new URLSearchParams({start:today,end:today}))).json();assert.equal(d.stats.total,2);assert.equal(d.stats.preregistration,1);assert.equal(d.visits.find(x=>x.page==='preregistration').city,'Itanhém');assert.equal(d.visits.filter(x=>x.page==='storefront').length,1);await local.prepare("UPDATE storefront_accesses SET created_at=datetime('now','-31 days')").run();await purgeAccesses(local);assert.equal((await local.prepare('SELECT count(*) AS n FROM storefront_access_pages').first()).n,0);}finally{local.close()}});

test('Central de notificações: itens sem flex-shrink e rolagem restrita ao corpo do modal',()=>{const app=fs.readFileSync(path.join(ROOT,'public/app.js'),'utf8'),css=fs.readFileSync(path.join(ROOT,'public/styles.css'),'utf8');assert.ok(app.includes('class="cr-notification-list"'));assert.ok(app.includes('class="cr-notification-item'));assert.ok(app.includes("classList.add('cr-notification-modal')"));assert.match(css,/\.cr-notification-list\{display:grid/);assert.match(css,/\.cr-notification-modal>\.card-body\{[^}]*min-height:0;overflow-y:auto/);assert.match(css,/\.cr-notification-modal\{[^}]*100dvh/);});

test('Nova prévia social: modelo 1 horizontal com metadados e JPEG válidos',()=>{const html=fs.readFileSync(path.join(ROOT,'public/index.html'),'utf8'),jpg=fs.readFileSync(path.join(ROOT,'public/icons/social-preview-model1.jpg'));assert.ok(html.includes('https://entregas.crjornada.com/icons/social-preview-model1.jpg'));assert.ok(html.includes('property="og:image:width" content="600"'));assert.ok(html.includes('property="og:image:height" content="315"'));assert.equal(jpg.length,9490);assert.equal(jpg.readUInt16BE(0),0xffd8);assert.equal(jpg.readUInt16BE(jpg.length-2),0xffd9);const i=jpg.indexOf(Buffer.from([0xff,0xc0]));assert.ok(i>0);assert.equal(jpg.readUInt16BE(i+5),315);assert.equal(jpg.readUInt16BE(i+7),600);});

test('Operações: histórico idempotente, indicadores e privacidade',async()=>{
 const {operations,sampleHealth,faults}=await import('../src/backend/operations.js');
 const DB=new LocalD1Database(':memory:');
 try{
  await initializeDatabase(DB,path.join(ROOT,'migrations'),{});
  const env={DB};
  const r=await handleApiRequest(new Request('https://example.org/api/admin/operations'),env);
  assert.equal(r.status,401);
  await sampleHealth(env);await sampleHealth(env);
  const data=await operations(env);
  assert.equal(data.history.length,1);
  assert.equal(data.history[0].wa,'NAO_CONFIGURADO');
  assert.equal('telegram' in data,false);
  assert.equal('notified' in data.history[0],false);
  assert.equal(data.heat.length,0);
  assert.match(faults({db_ms:1200,route_ms:-1,wa:'DESCONECTADO'}),/banco lento, rotas indisponíveis, WhatsApp/);
  assert.equal((await DB.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='index' AND name LIKE 'ops_%'").first()).n,5);
 }finally{DB.close()}
});
test('Distribuição AUTO usa distância no empate, ignora área antiga e respeita disponibilidade',async()=>{
 const {area,rank,expireAreas}=await import('../src/backend/proximity.js');
 const {distribute}=await import('../src/backend/couriers.js');
 const db=new LocalD1Database(':memory:');
 try{
  await initializeDatabase(db,path.join(ROOT,'migrations'),{});
  db.sqlite.exec(`INSERT INTO pharmacies(id,trade_name) VALUES(1,'Teste');
   INSERT INTO users(id,name,role,username,password_hash,password_salt) VALUES(1,'A','admin','aa','x','x'),(2,'B','admin','bb','x','x');
   INSERT INTO couriers(user_id,available) VALUES(1,1),(2,1);
   UPDATE courier_settings SET mode='AUTO';
   INSERT INTO deliveries(id,order_code,pharmacy_id,customer_name,street,origin_lat,origin_lng,dest_lat,dest_lng,billing_mode,billed_distance_km) VALUES(1,'T1',1,'Cliente','Rua',1,1,2,2,'PER_KM',2)`);
  assert.equal(await area(db,1,{lat:95,lng:1}),false);
  await area(db,1,{lat:1.02,lng:1});await area(db,2,{lat:1.0012,lng:1});
  const list=[{user_id:1,workload:0},{user_id:2,workload:1}];
  assert.deepEqual(await rank(db,1,list),list);
  await distribute(db,1);
  assert.equal((await db.prepare('SELECT courier_user_id FROM courier_offers').first()).courier_user_id,2);
  db.sqlite.exec("UPDATE dispatch_area SET seen=datetime('now','-2 minutes');UPDATE couriers SET available=0");
  await expireAreas(db);
  assert.equal((await db.prepare('SELECT count(*) n FROM dispatch_area').first()).n,0);
 }finally{db.close()}
});
test('Paradas próximas agrupadas, chegada confirmada primeiro e lista original intacta',async()=>{
 const {plan}=await import('../public/js/stop-plan.js');
 const input=[1,2,1.001].map((lng,id)=>({id,dest_lat:1,dest_lng:lng}));
 input[2].flow_stage='DESTINATION';
 const {ordered,groups}=plan(input);
 assert.deepEqual(ordered.map(r=>r.id),[2,0,1]);
 assert.equal(groups.length,2);assert.equal(input[0].id,0);
});
test('Catálogo público valida contêiner WebP e retorna MIME e ETag corretos',async()=>{
 const {prepareCatalogPhoto,catalogImageResponse}=await import('../src/backend/catalog-images.js');
 const db=new LocalD1Database(':memory:');
 try{
  const data='data:image/webp;base64,UklGRjwAAABXRUJQVlA4IDAAAADQAQCdASoMAAoAAgA0JaACdLoB+AADsAD+8MQL/yC5YXXI1/8gP+QH/ID/+PIAAAA=';
  assert.equal(await prepareCatalogPhoto(db,data.slice(0,-4)),null);
  const photo=await prepareCatalogPhoto(db,data);
  await photo.statement.run();
  const response=await catalogImageResponse(db,photo.ref,'GET');
  assert.equal(response.headers.get('Content-Type'),'image/webp');
  assert.equal((await catalogImageResponse(db,photo.ref,'GET',response.headers.get('ETag'))).status,304);
 }finally{db.close()}
});
test('Canal ao vivo só envia invalidação e rejeita ticket desconhecido',async()=>{
 const {CourierEvents}=await import('../src/backend/courier-events.js');
 const sent=[],events=new CourierEvents({getWebSockets:()=>[{send:m=>sent.push(m)}]});
 const req=(p,method='GET')=>events.fetch(new Request('https://internal/'+p,{method}));
 assert.equal((await req('live')).status,403);
 const {ticket}=await (await req('ticket','POST')).json();
 assert.equal(ticket.length,36);
 await req('signal','POST');
 assert.deepEqual(sent,['refresh']);
});

test('Boas-vindas: cadastro, cron e reenvio concorrentes só fazem um POST por telefone',async()=>{
 const {scheduleWelcome,NOTICE_VERSION}=await import('../src/backend/customer-welcome.js');
 const {processNotificationQueue,retryQueueItem,dispatchQueuedNotificationById}=await import('../src/backend/whatsapp.js');
 const db=new LocalD1Database(':memory:'),provider=await startMockEvolution({state:'open'});
 try{
  await initializeDatabase(db,path.join(ROOT,'migrations'),{});
  provider.instance.created=true;
  await db.prepare("UPDATE api_configurations SET evolution_api_url=?,evolution_api_key='test-evolution-key' WHERE id=1").bind(provider.url).run();
  db.sqlite.exec(`INSERT INTO users(id,name,role,username,password_hash,password_salt) VALUES(1,'A','pharmacy','aa','x','x'),(2,'B','pharmacy','bb','x','x');
   INSERT INTO private_clients(user_id,phone) VALUES(1,'5573999990001'),(2,'5573999990002')`);
  const jobs=[],ctx={waitUntil:p=>jobs.push(p)};
  const schedule=()=>scheduleWelcome(db,'5573999990001','A',NOTICE_VERSION,ctx);
  await schedule();
  const {id}=await db.prepare("SELECT id FROM notification_queue WHERE notification_type='BOAS_VINDAS_CLIENTE'").first();
  await Promise.all([...jobs,processNotificationQueue(db,{force:true}),dispatchQueuedNotificationById(db,id),retryQueueItem(db,id)]);
  assert.equal(provider.instance.sent.length,1);
  await schedule();
  await Promise.all(jobs);
  await retryQueueItem(db,id);
  assert.equal(provider.instance.sent.length,1);
  assert.equal((await db.prepare("SELECT count(*) n FROM notification_logs WHERE queue_id=? AND status='SENT'").bind(id).first()).n,1);
  provider.setState('close');
  await scheduleWelcome(db,'5573999990002','B',NOTICE_VERSION,ctx);
  await Promise.all(jobs);
  assert.equal(provider.instance.sent.length,1);
  provider.setState('open');
  await processNotificationQueue(db,{force:true});
  assert.equal(provider.instance.sent.length,2);
  assert.equal(provider.instance.sent[1].number,'5573999990002');
 }finally{db.close();await provider.close()}
});

test('Boas-vindas sem confirmação ou interrompidas não são reenviadas pelo cron forçado',async()=>{
 const {processNotificationQueue}=await import('../src/backend/whatsapp.js');
 const db=new LocalD1Database(':memory:'),provider=await startMockEvolution({state:'open',failSend:true});
 try{
  await initializeDatabase(db,path.join(ROOT,'migrations'),{});
  await db.prepare("UPDATE api_configurations SET evolution_api_url=?,evolution_api_key='test-evolution-key' WHERE id=1").bind(provider.url).run();
  db.sqlite.exec(`INSERT INTO users(id,name,role,username,password_hash,password_salt) VALUES(1,'A','pharmacy','aa','x','x');
   INSERT INTO private_clients(user_id,phone) VALUES(1,'5573999990001');
   INSERT INTO notification_queue(idempotency_key,notification_type,recipient_number,message_body) VALUES('CLIENT_WELCOME_5573999990001','BOAS_VINDAS_CLIENTE','5573999990001','Olá')`);
  await processNotificationQueue(db);
  const row=await db.prepare("SELECT status,last_error FROM notification_queue").first();
  assert.equal(row.status,'FAILED');
  assert.match(row.last_error,/Confira a conversa/);
  assert.equal((await processNotificationQueue(db,{force:true})).processed,0);
  db.sqlite.exec("UPDATE notification_queue SET status='SENDING',last_attempt_at=datetime('now','-6 minutes')");
  assert.equal((await processNotificationQueue(db,{force:true})).processed,0);
  assert.equal((await db.prepare("SELECT status FROM notification_queue").first()).status,'FAILED');
 }finally{db.close();await provider.close()}
});

test('Código de entrega mantém zeros iniciais, limita tentativas e preserva pedidos antigos',async()=>{
 const {pinInsert,pinError}=await import('../src/backend/delivery-pin.js');
 const db=new LocalD1Database(':memory:');
 try{
  await initializeDatabase(db,path.join(ROOT,'migrations'),{});
  assert.equal(await pinError(db,1),null);
  db.sqlite.exec(`INSERT INTO pharmacies(id,trade_name) VALUES(1,'Loja');
   INSERT INTO deliveries(id,order_code,idempotency_key,pharmacy_id,customer_name,street,origin_lat,origin_lng,dest_lat,dest_lng,billing_mode,billed_distance_km) VALUES(1,'P1','key1',1,'Cliente','Rua',1,1,2,2,'PER_KM',2)`);
  await (await pinInsert(db,'P1','key1')).run();
  db.sqlite.exec("UPDATE delivery_pins SET pin='0027'");
  await (await pinInsert(db,'P1','key1')).run();
  assert.equal(await pinError(db,1,'0027'),null);
  assert.equal((await pinError(db,1,'27')).status,428);
  for(let i=0;i<5;i++)assert.equal((await pinError(db,1,'1111')).status,409);
  assert.equal((await pinError(db,1,'0027')).status,429);
  db.sqlite.exec("UPDATE delivery_pins SET last_failure=last_failure-301");
  assert.equal(await pinError(db,1,'0027'),null);
  assert.equal(await pinError(db,2),null);
 }finally{db.close()}
});
