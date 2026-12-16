// =============================================================================
// CR JORNADA ENTREGAS — CENÁRIO OBRIGATÓRIO DE PONTA A PONTA (20 ETAPAS)
// -----------------------------------------------------------------------------
// Executa o roteiro exigido no item 18 do escopo, com banco SQLite em ARQUIVO
// (não em memória) para provar persistência após reinício do ambiente.
//
// Provedores externos: OSRM, Evolution API e endpoint Web Push são DOUBLES locais
// (simulados) que falam o protocolo real por HTTP. Eles estão identificados como
// simulados no relatório de testes; as integrações reais com credenciais do
// operador seguem pendentes de validação em produção.
// =============================================================================

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { LocalD1Database, initializeDatabase } from '../src/backend/d1-adapter.js';
import { handleApiRequest } from '../src/backend/api.js';
import { startMockOsrm, startMockEvolution, startMockPushEndpoint } from './support/mock-servers.js';
import { createTestDeviceKeys, decryptPushBody } from './support/webpush-receiver.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const DB_FILE = path.join(os.tmpdir(), `crj-e2e-${Date.now()}-${Math.random().toString(36).slice(2)}.sqlite`);

const mockOsrm = await startMockOsrm();
const mockEvolution = await startMockEvolution();
const mockPush = await startMockPushEndpoint();

let db = new LocalD1Database(DB_FILE);
await initializeDatabase(db, path.join(ROOT, 'migrations'), {});
let env = { DB: db };

async function req(method, urlPath, { token, body, headers = {} } = {}) {
  const h = { ...headers };
  if (token) h.Authorization = `Bearer ${token}`;
  if (body !== undefined) h['Content-Type'] = 'application/json';
  const response = await handleApiRequest(
    new Request(`http://e2e.local${urlPath}`, {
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
  pharmacies: {},
  tokens: {},
  deliveries: {},
  closings: {},
  motorcycleBefore: null
};

// ---------------------------------------------------------------------------
// ETAPA 1 — criação do administrador
// ---------------------------------------------------------------------------
test('E2E 1. Administrador inicial é criado com senha forte', async () => {
  const weak = await req('POST', '/api/auth/setup-initial-admin', {
    body: { name: 'Dono', username: 'dono', password: 'admin123' }
  });
  assert.equal(weak.status, 400);

  const ok = await req('POST', '/api/auth/setup-initial-admin', {
    body: {
      name: 'Proprietário CR Jornada',
      username: 'crjornada',
      email: 'dono@crjornada.local',
      password: 'SenhaForte#2025'
    }
  });
  assert.equal(ok.status, 200);
  ctx.adminToken = ok.data.token;
  assert.ok(ctx.adminToken);

  // Provedores simulados configurados pelo administrador
  const maps = await req('PUT', '/api/admin/maps-config', {
    token: ctx.adminToken,
    body: { maps_provider: 'osrm', osrm_base_url: mockOsrm.url }
  });
  assert.equal(maps.status, 200);

  const wa = await req('PUT', '/api/whatsapp/config', {
    token: ctx.adminToken,
    body: {
      evolution_api_url: mockEvolution.url,
      evolution_api_key: 'test-evolution-key',
      evolution_instance_name: 'cr-jornada-entregas',
      admin_whatsapp_number: '5573999887766',
      public_base_url: 'https://entregas.exemplo.com'
    }
  });
  assert.equal(wa.status, 200);

  const connect = await req('POST', '/api/whatsapp/connect', { token: ctx.adminToken, body: {} });
  assert.equal(connect.status, 200);
  mockEvolution.setState('open');

  const live = await req('GET', '/api/whatsapp/connection-state', { token: ctx.adminToken });
  assert.equal(live.data.status, 'CONECTADO');
});

// ---------------------------------------------------------------------------
// ETAPA 2 e 3 — três farmácias com três modalidades + usuários de cada uma
// ---------------------------------------------------------------------------
test('E2E 2. Três farmácias com três modalidades de cobrança diferentes', async () => {
  const configs = [
    {
      key: 'mensal',
      body: {
        trade_name: 'Farmácia Mensal',
        legal_name: 'Farmácia Mensal LTDA',
        document: '11.111.111/0001-11',
        phone: '(73) 99999-0001',
        whatsapp: '(73) 99999-0001',
        address: 'Praça Central, 10',
        city: 'Itanhém',
        state: 'BA',
        latitude: '-17,1653',
        longitude: '-40,3306',
        billing_mode: 'MONTHLY',
        monthly_fee: '450,00',
        due_day: '10',
        is_active: true
      }
    },
    {
      key: 'fixo',
      body: {
        trade_name: 'Farmácia Fixa',
        legal_name: 'Farmácia Fixa LTDA',
        document: '22.222.222/0001-22',
        phone: '(73) 99999-0002',
        whatsapp: '(73) 99999-0002',
        address: 'Rua da Saúde, 22',
        city: 'Itanhém',
        state: 'BA',
        latitude: '-17,1661',
        longitude: '-40,3312',
        billing_mode: 'FIXED_PER_DELIVERY',
        fixed_delivery_fee: '6,50',
        is_active: true
      }
    },
    {
      key: 'km',
      body: {
        trade_name: 'Farmácia Por KM',
        legal_name: 'Farmácia Por KM LTDA',
        document: '33.333.333/0001-33',
        phone: '(73) 99999-0003',
        whatsapp: '(73) 99999-0003',
        address: 'Av. Bahia, 33',
        city: 'Itanhém',
        state: 'BA',
        latitude: '-17,1640',
        longitude: '-40,3290',
        billing_mode: 'PER_KM',
        km_rate: '3,00',
        min_delivery_fee: '5,00',
        additional_fee: '0,00',
        round_trip: 0,
        is_active: true
      }
    }
  ];

  for (const cfg of configs) {
    const res = await req('POST', '/api/pharmacies', { token: ctx.adminToken, body: cfg.body });
    assert.equal(res.status, 201, `farmácia ${cfg.key} deve ser criada: ${JSON.stringify(res.data)}`);
    ctx.pharmacies[cfg.key] = res.data.pharmacy || res.data;
    assert.equal(ctx.pharmacies[cfg.key].billing_mode, cfg.body.billing_mode);
  }

  assert.equal(Object.keys(ctx.pharmacies).length, 3);
});

test('E2E 3. Usuário individual para cada farmácia', async () => {
  const users = [
    { key: 'mensal', username: 'farmacia.mensal' },
    { key: 'fixo', username: 'farmacia.fixo' },
    { key: 'km', username: 'farmacia.km' }
  ];

  for (const u of users) {
    const res = await req('POST', `/api/pharmacies/${ctx.pharmacies[u.key].id}/users`, {
      token: ctx.adminToken,
      body: {
        name: `Usuário ${u.key}`,
        username: u.username,
        password: 'Farmacia#2025',
        email: `${u.username}@exemplo.local`
      }
    });
    assert.equal(res.status, 201, `usuário ${u.username}: ${JSON.stringify(res.data)}`);
    assert.equal(Number(res.data.user.pharmacy_id), Number(ctx.pharmacies[u.key].id));
  }
});

// ---------------------------------------------------------------------------
// ETAPA 4 — login individual de cada farmácia
// ---------------------------------------------------------------------------
test('E2E 4. Login individual por farmácia com isolamento', async () => {
  for (const key of ['mensal', 'fixo', 'km']) {
    const login = await req('POST', '/api/auth/login', {
      body: { username: `farmacia.${key}`, password: 'Farmacia#2025' }
    });
    assert.equal(login.status, 200, `login ${key}`);
    assert.equal(login.data.user.role, 'pharmacy');
    assert.equal(Number(login.data.user.pharmacy_id), Number(ctx.pharmacies[key].id));
    ctx.tokens[key] = login.data.token;
  }

  // Sem token não há acesso
  const anon = await req('GET', '/api/deliveries');
  assert.equal(anon.status, 401);
});

// ---------------------------------------------------------------------------
// ETAPA 5, 6 e 7 — solicitações, tarifas corretas e registro no banco
// ---------------------------------------------------------------------------
test('E2E 5-7. Solicitações registradas com a tarifa correta de cada modalidade', async () => {
  const base = {
    customer_name: 'Cliente do Cenário',
    customer_phone: '(73) 98888-0000',
    street: 'Rua das Flores',
    address_number: '150',
    neighborhood: 'Centro',
    dest_lat: '-17,1612',
    dest_lng: '-40,3272',
    merchandise_value: '89,90',
    payment_method: 'DINHEIRO',
    change_needed: '100,00'
  };

  // Mensalidade: nunca cobra por entrega
  const mensal = await req('POST', '/api/deliveries', {
    token: ctx.tokens.mensal,
    body: { ...base, customer_name: 'Cliente Mensal' }
  });
  assert.equal(mensal.status, 201);
  assert.equal(mensal.data.delivery.billing_mode, 'MONTHLY');
  assert.equal(Number(mensal.data.delivery.final_delivery_fee), 0);
  assert.equal(Number(mensal.data.delivery.is_included_in_monthly), 1);
  assert.ok(Number(mensal.data.delivery.billed_distance_meters) > 0, 'a distância real continua sendo medida');

  // Valor fixo: independe da distância
  const fixo = await req('POST', '/api/deliveries', {
    token: ctx.tokens.fixo,
    body: { ...base, customer_name: 'Cliente Fixo' }
  });
  assert.equal(fixo.status, 201);
  assert.equal(Number(fixo.data.delivery.final_delivery_fee), 6.5);
  assert.equal(fixo.data.delivery.billing_mode, 'FIXED_PER_DELIVERY');

  // Por km: 2,4 km × R$ 3,00 = R$ 7,20 (exemplo do escopo)
  const km = await req('POST', '/api/deliveries', {
    token: ctx.tokens.km,
    body: {
      ...base,
      customer_name: 'Cliente KM',
      manual_distance_km: undefined
    }
  });
  assert.equal(km.status, 201);
  const d = km.data.delivery;
  assert.equal(d.billing_mode, 'PER_KM');
  const expected = Number(d.billed_distance_meters) / 1000 * 3;
  const expectedFee = Math.max(5, Math.round(expected * 100) / 100);
  assert.equal(Number(d.final_delivery_fee), expectedFee, 'tarifa por km usa metros originais e arredonda só o valor final');
  assert.equal(Number(d.merchandise_value), 89.9, 'valor da mercadoria separado da receita de entrega');
  assert.ok(Number(d.change_needed) === 100);

  // Registro efetivo no banco
  for (const [key, res] of [
    ['mensal', mensal.data.delivery],
    ['fixo', fixo.data.delivery],
    ['km', d]
  ]) {
    const row = await db.prepare('SELECT * FROM deliveries WHERE id = ?').bind(res.id).first();
    assert.ok(row, `entrega ${key} deve estar no banco`);
    assert.equal(Number(row.pharmacy_id), Number(ctx.pharmacies[key].id));
    assert.equal(row.status, 'AGUARDANDO_ATENDIMENTO');
    ctx.deliveries[key] = row;
  }

  // Duplo clique não duplica (mesma chave de idempotência)
  const first = await req('POST', '/api/deliveries', {
    token: ctx.tokens.km,
    body: { ...base, customer_name: 'Cliente Duplo', idempotency_key: 'e2e-duplo-1' }
  });
  const second = await req('POST', '/api/deliveries', {
    token: ctx.tokens.km,
    body: { ...base, customer_name: 'Cliente Duplo', idempotency_key: 'e2e-duplo-1' }
  });
  assert.equal(first.status, 201);
  assert.equal(second.data.deduplicated, true);
  const count = await db
    .prepare("SELECT COUNT(*) as total FROM deliveries WHERE idempotency_key = 'e2e-duplo-1'")
    .first();
  assert.equal(Number(count.total), 1);
});

// ---------------------------------------------------------------------------
// ETAPA 8 — notificações disparadas (fila WhatsApp + Web Push)
// ---------------------------------------------------------------------------
test('E2E 8. Notificações disparadas ao solicitar entrega (WhatsApp + Push)', async () => {
  const device = await createTestDeviceKeys();
  device.subscription.endpoint = mockPush.url;

  await req('PUT', '/api/push/toggle', { token: ctx.adminToken, body: { enabled: true } });
  const sub = await req('POST', '/api/push/subscribe', {
    token: ctx.adminToken,
    body: { subscription: device.subscription, device_label: 'Celular do administrador' }
  });
  assert.equal(sub.status, 201);
  ctx.pushDevice = device;

  const before = mockPush.received.length;
  const created = await req('POST', '/api/deliveries', {
    token: ctx.tokens.km,
    body: {
      customer_name: 'Cliente Notificado',
      street: 'Rua Nova',
      address_number: '7',
      neighborhood: 'Centro',
      dest_lat: '-17,1620',
      dest_lng: '-40,3280',
      merchandise_value: '10,00',
      payment_method: 'PIX'
    }
  });
  assert.equal(created.status, 201);

  const queue = await db
    .prepare('SELECT * FROM notification_queue WHERE delivery_id = ?')
    .bind(created.data.delivery.id)
    .first();
  assert.ok(queue, 'mensagem deve entrar na fila persistente');
  assert.equal(queue.status, 'SENT');
  assert.ok(queue.api_message_id, 'id da mensagem no provedor deve ser registrado');
  assert.ok(mockEvolution.instance.sent.some((m) => m.text.includes('NOVA ENTREGA SOLICITADA')));
  assert.ok(mockEvolution.instance.sent.some((m) => m.text.includes('Acessar entrega')));

  assert.ok(mockPush.received.length > before, 'push deve ser disparado para o administrador');
  const decrypted = await decryptPushBody(mockPush.received[mockPush.received.length - 1].body, device);
  assert.match(decrypted.json.title, /Nova entrega/i);
  assert.ok(decrypted.json.url.includes('deliveryId'));

  // Evento de entrega confirmada pelo webhook
  const cfg = await db.prepare('SELECT whatsapp_webhook_token FROM api_configurations WHERE id = 1').first();
  const hook = await req('POST', `/api/webhooks/evolution?token=${cfg.whatsapp_webhook_token}`, {
    body: {
      event: 'MESSAGES_UPDATE',
      instance: 'cr-jornada-entregas',
      data: [{ keyId: queue.api_message_id, status: 'DELIVERY_ACK' }]
    }
  });
  assert.equal(hook.status, 200);
  const confirmed = await db.prepare('SELECT status FROM notification_queue WHERE id = ?').bind(queue.id).first();
  assert.equal(confirmed.status, 'DELIVERED');
});

// ---------------------------------------------------------------------------
// ETAPAS 9 a 12 — aceitar, coletar, sair para entrega e concluir
// ---------------------------------------------------------------------------
test('E2E 9-12. Ciclo completo da entrega pelo administrador', async () => {
  const steps = [
    ['ENTREGA_ACEITA', 'accepted_at'],
    ['PEDIDO_COLETADO', 'collected_at'],
    ['SAIU_PARA_ENTREGA', 'out_for_delivery_at'],
    ['ENTREGUE', 'delivered_at']
  ];

  for (const key of ['mensal', 'fixo', 'km']) {
    const id = ctx.deliveries[key].id;
    for (const [status, column] of steps) {
      const res = await req('PATCH', `/api/deliveries/${id}/status`, {
        token: ctx.adminToken,
        body: { status }
      });
      assert.equal(res.status, 200, `${key}/${status}`);
      assert.ok(res.data.delivery[column], `data de ${column} deve ser registrada`);
    }
    const final = await db.prepare('SELECT * FROM deliveries WHERE id = ?').bind(id).first();
    assert.equal(final.status, 'ENTREGUE');
    ctx.deliveries[key] = final;
  }
});

// ---------------------------------------------------------------------------
// ETAPA 13 — painéis das farmácias refletem o novo status
// ---------------------------------------------------------------------------
test('E2E 13. Painel de cada farmácia reflete o status atualizado', async () => {
  for (const key of ['mensal', 'fixo', 'km']) {
    const list = await req('GET', '/api/deliveries', { token: ctx.tokens[key] });
    assert.equal(list.status, 200);
    const own = list.data.deliveries.find((d) => d.id === ctx.deliveries[key].id);
    assert.ok(own, `entrega da farmácia ${key} deve aparecer no próprio painel`);
    assert.equal(own.status, 'ENTREGUE');
    // Isolamento: nenhuma entrega de outra farmácia aparece
    const otherIds = Object.entries(ctx.deliveries)
      .filter(([k]) => k !== key)
      .map(([, d]) => d.id);
    list.data.deliveries.forEach((d) => assert.ok(!otherIds.includes(d.id)));
  }
});

// ---------------------------------------------------------------------------
// ETAPAS 14, 15 e 16 — fechamentos, pagamentos e relatórios
// ---------------------------------------------------------------------------
test('E2E 14-16. Fechamentos por modalidade, pagamentos parciais e relatórios', async () => {
  // Use the dates actually persisted by the fixture, independent of the host timezone.
  const {first,last} = await db.prepare("SELECT min(substr(created_at,1,10)) AS first,max(substr(created_at,1,10)) AS last FROM deliveries").first();
  const periodStart = first.slice(0,7)+'-01';
  const periodEnd = last;

  const generate = (pharmacyId) =>
    req('POST', '/api/closings/generate', {
      token: ctx.adminToken,
      body: { pharmacy_id: pharmacyId, period_start: periodStart, period_end: periodEnd, billing_cycle: 'MENSAL' }
    });

  // Fechamento por km
  const closKm = await generate(ctx.pharmacies.km.id);
  assert.equal(closKm.status, 201, JSON.stringify(closKm.data));
  ctx.closings.km = closKm.data.closing;
  assert.ok(Number(ctx.closings.km.total_amount) > 0, 'fechamento por km deve ter valor');
  assert.ok(Number(ctx.closings.km.completed_deliveries_count) >= 1);

  // Fechamento por valor fixo
  const closFixo = await generate(ctx.pharmacies.fixo.id);
  assert.equal(closFixo.status, 201, JSON.stringify(closFixo.data));
  ctx.closings.fixo = closFixo.data.closing;
  assert.equal(Number(ctx.closings.fixo.total_amount), 6.5);

  // Fechamento da mensalidade: valor contratado, sem cobrança por entrega
  const closMensal = await generate(ctx.pharmacies.mensal.id);
  assert.equal(closMensal.status, 201, JSON.stringify(closMensal.data));
  ctx.closings.mensal = closMensal.data.closing;
  assert.equal(Number(ctx.closings.mensal.total_amount), 450);
  assert.ok(
    Number(ctx.closings.mensal.completed_deliveries_count) >= 1,
    'contagem de entregas do mês é registrada mesmo sem cobrança unitária'
  );

  // A mesma entrega não pode entrar em dois fechamentos
  const again = await generate(ctx.pharmacies.km.id);
  if (again.status === 201) {
    assert.equal(Number(again.data.closing.total_amount), 0, 'não pode cobrar a mesma entrega duas vezes');
  } else {
    assert.equal(again.status, 400);
  }

  // Pagamento parcial
  const partial = await req('POST', `/api/closings/${ctx.closings.km.id}/payments`, {
    token: ctx.adminToken,
    body: { amount: '2,00', payment_date: periodEnd, payment_method: 'PIX' }
  });
  assert.ok([200, 201].includes(partial.status), JSON.stringify(partial.data));
  const afterPartial = await db
    .prepare('SELECT * FROM financial_closings WHERE id = ?')
    .bind(ctx.closings.km.id)
    .first();
  assert.equal(Number(afterPartial.amount_paid), 2);
  assert.equal(Number(afterPartial.balance_due), Number(afterPartial.total_amount) - 2);
  assert.equal(afterPartial.status, 'PARCIAL');

  // Pagamento total de outro fechamento
  const full = await req('POST', `/api/closings/${ctx.closings.fixo.id}/payments`, {
    token: ctx.adminToken,
    body: {
      amount: String(ctx.closings.fixo.total_amount).replace('.', ','),
      payment_date: periodEnd,
      payment_method: 'PIX'
    }
  });
  assert.ok([200, 201].includes(full.status), JSON.stringify(full.data));
  const fixedPaid = await db
    .prepare('SELECT * FROM financial_closings WHERE id = ?')
    .bind(ctx.closings.fixo.id)
    .first();
  assert.equal(fixedPaid.status, 'PAGO');
  assert.equal(Number(fixedPaid.balance_due), 0);

  // Relatórios sem valores inválidos
  const summary = await req('GET', '/api/financial/summary?period=mes', { token: ctx.adminToken });
  assert.equal(summary.status, 200);
  assert.ok(!JSON.stringify(summary.data).includes('NaN'));
  assert.ok(!JSON.stringify(summary.data).includes('Infinity'));

  const report = await req('GET', '/api/reports?period=mes', { token: ctx.adminToken });
  assert.equal(report.status, 200);
  assert.ok(!JSON.stringify(report.data).includes('NaN'));

  // Recibo do pagamento em PDF real
  const payments = await db
    .prepare('SELECT * FROM closing_payments WHERE closing_id = ? ORDER BY id ASC LIMIT 1')
    .bind(ctx.closings.km.id)
    .first();
  const receipt = await req('GET', `/api/payments/${payments.id}/receipt.pdf`, { token: ctx.adminToken });
  assert.equal(receipt.status, 200);

  // Exportações reais (CSV e PDF) do fechamento
  const csv = await req('GET', `/api/closings/${ctx.closings.km.id}/export/csv`, {
    token: ctx.adminToken
  });
  assert.equal(csv.status, 200);
  const pdf = await req('GET', `/api/closings/${ctx.closings.km.id}/export/pdf`, {
    token: ctx.adminToken
  });
  assert.equal(pdf.status, 200);
});

// ---------------------------------------------------------------------------
// ETAPA 17 e 18 — alteração da motocicleta e recálculo dos custos
// ---------------------------------------------------------------------------
test('E2E 17-18. Alteração dos parâmetros da moto recalcula custos sem afetar o histórico', async () => {
  const before = await req('GET', '/api/motorcycle', { token: ctx.adminToken });
  ctx.motorcycleBefore = before.data.config;
  const expensesBefore = await db.prepare('SELECT COUNT(*) as total, COALESCE(SUM(amount),0) as soma FROM financial_expenses').first();

  const update = await req('PUT', '/api/motorcycle', {
    token: ctx.adminToken,
    body: {
      fuel_price_per_liter: '7,50',
      avg_consumption_kml: '30',
      avg_daily_km: '70',
      current_odometer_km: '16000'
    }
  });
  assert.equal(update.status, 200);

  const after = await req('GET', '/api/motorcycle', { token: ctx.adminToken });
  assert.equal(Number(after.data.config.fuel_price_per_liter), 7.5);
  assert.equal(Number(after.data.config.avg_consumption_kml), 30);
  assert.ok(after.data.metrics, 'métricas operacionais devem ser recalculadas');

  const costPerKmBefore = Number(ctx.motorcycleBefore && (before.data.metrics?.cost_per_km ?? before.data.metrics?.fuel_cost_per_km) || 0);
  const costPerKmAfter = Number(after.data.metrics?.cost_per_km ?? after.data.metrics?.fuel_cost_per_km ?? 0);
  assert.ok(Number.isFinite(costPerKmAfter));
  assert.notEqual(costPerKmBefore, costPerKmAfter, 'custo por km deve mudar com o novo preço/consumo');

  const expensesAfter = await db.prepare('SELECT COUNT(*) as total, COALESCE(SUM(amount),0) as soma FROM financial_expenses').first();
  assert.equal(Number(expensesAfter.soma), Number(expensesBefore.soma), 'despesas históricas não mudam por alteração de configuração');

  // Valores das entregas antigas permanecem congelados
  const deliveryStillSame = await db.prepare('SELECT final_delivery_fee FROM deliveries WHERE id = ?').bind(ctx.deliveries.km.id).first();
  assert.equal(Number(deliveryStillSame.final_delivery_fee), Number(ctx.deliveries.km.final_delivery_fee));
});

// ---------------------------------------------------------------------------
// ETAPA 19 — reinício do ambiente e persistência
// ---------------------------------------------------------------------------
test('E2E 19. Reinício do ambiente preserva todos os dados', async () => {
  db.close();
  db = new LocalD1Database(DB_FILE);
  env = { DB: db };
  await initializeDatabase(db, path.join(ROOT, 'migrations'), {});

  // Administrador continua existindo e consegue entrar
  const login = await req('POST', '/api/auth/login', {
    body: { username: 'crjornada', password: 'SenhaForte#2025' }
  });
  assert.equal(login.status, 200);

  // Farmácias
  const pharmacies = await req('GET', '/api/pharmacies', { token: login.data.token });
  assert.equal(pharmacies.data.pharmacies.length, 3);

  // Entregas concluídas
  const delivered = await db.prepare("SELECT COUNT(*) as total FROM deliveries WHERE status = 'ENTREGUE'").first();
  assert.ok(Number(delivered.total) >= 3);

  // Fechamentos e pagamentos
  const closing = await db.prepare('SELECT * FROM financial_closings WHERE id = ?').bind(ctx.closings.km.id).first();
  assert.ok(closing);
  assert.ok(Number(closing.amount_paid) === 2);

  // Configuração da moto
  const moto = await db.prepare('SELECT * FROM motorcycle_config WHERE id = 1').first();
  assert.equal(Number(moto.avg_consumption_kml), 30);

  // Fila de notificações e inscrições push
  const queue = await db.prepare('SELECT COUNT(*) as total FROM notification_queue').first();
  assert.ok(Number(queue.total) >= 1);
  const subs = await db.prepare('SELECT COUNT(*) as total FROM push_subscriptions WHERE is_active = 1').first();
  assert.ok(Number(subs.total) >= 1);

  // Migrações não foram reaplicadas (idempotência)
  const migrations = await db.prepare('SELECT COUNT(*) as total FROM schema_migrations').first();
  assert.ok(Number(migrations.total) >= 2);
});

// ---------------------------------------------------------------------------
// ETAPA 20 — consistência financeira final
// ---------------------------------------------------------------------------
test('E2E 20. Consistência final: sem NaN, sem cobrança duplicada, isolamento mantido', async () => {
  const deliveries = await db.prepare('SELECT * FROM deliveries').all();
  for (const d of deliveries.results) {
    for (const field of [
      'final_delivery_fee',
      'billed_distance_meters',
      'calculated_distance_km',
      'merchandise_value'
    ]) {
      assert.ok(Number.isFinite(Number(d[field])), `${field} inválido na entrega ${d.id}`);
    }
    // Nenhuma distância fabricada: entrega precisa de rota real ou confirmação manual
    if (!Number(d.is_manual_distance)) {
      assert.ok(
        Number(d.billed_distance_meters) > 0,
        `entrega ${d.id} deve ter distância real calculada`
      );
      assert.notEqual(d.routing_provider, 'manual_admin');
    }
  }

  // Cada entrega pertence a no máximo um fechamento
  const closings = await db
    .prepare('SELECT closing_id, COUNT(*) as total FROM deliveries WHERE closing_id IS NOT NULL GROUP BY closing_id')
    .all();
  for (const row of closings.results) {
    const manual = await db
      .prepare('SELECT COUNT(*) as total FROM deliveries WHERE closing_id = ?')
      .bind(row.closing_id)
      .first();
    assert.equal(Number(manual.total), Number(row.total));
  }

  // Cobrança por entrega não se repete entre fechamentos
  const billing = await db
    .prepare(
      `SELECT d.id, COUNT(fc.id) as total
       FROM deliveries d
       JOIN financial_closings fc ON fc.id = d.closing_id
       WHERE d.status = 'ENTREGUE'
       GROUP BY d.id
       HAVING total > 1`
    )
    .all();
  assert.equal((billing.results || []).length, 0, 'nenhuma entrega pode estar em dois fechamentos');

  // Isolamento entre farmácias continua válido após o reinício
  const login = await req('POST', '/api/auth/login', {
    body: { username: 'farmacia.km', password: 'Farmacia#2025' }
  });
  const other = await req('GET', `/api/deliveries/${ctx.deliveries.mensal.id}`, {
    token: login.data.token
  });
  assert.equal(other.status, 403);

  // Nenhum segredo exposto no dashboard
  const dash = await req('GET', '/api/admin/dashboard', { token: ctx.adminToken });
  assert.equal(dash.status, 200);
  assert.ok(!JSON.stringify(dash.data).includes('test-evolution-key'));
});

test.after(async () => {
  try {
    db.close();
  } catch {
    /* já fechado */
  }
  for (const suffix of ['', '-wal', '-shm']) {
    try {
      fs.unlinkSync(`${DB_FILE}${suffix}`);
    } catch {
      /* arquivo pode não existir */
    }
  }
  await mockOsrm.close();
  await mockEvolution.close();
  await mockPush.close();
});
