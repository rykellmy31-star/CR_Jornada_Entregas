// =============================================================================
// CR JORNADA ENTREGAS — TESTE DE INTERFACE (SMOKE TEST OPCIONAL)
// Requer Playwright instalado:  npm i -D playwright && npx playwright install chromium
// Execução:  BASE_URL=http://127.0.0.1:3000 node tests/ui-smoke.mjs
// Valida: configuração inicial, 17 KPIs, 12 abas administrativas, mapa,
//         persistência de campos numéricos, painel da farmácia e layout mobile.
// =============================================================================

import fs from 'node:fs';

let chromium;
try {
  ({ chromium } = await import('playwright'));
} catch {
  console.log('Playwright não instalado. Execute: npm i -D playwright && npx playwright install chromium');
  process.exit(0);
}

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';
const SHOTS = process.env.SHOT_DIR || './tests/screenshots';
fs.mkdirSync(SHOTS, { recursive: true });

const errors = [];
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
page.on('console', (msg) => {
  if (msg.type() === 'error') errors.push(`CONSOLE: ${msg.text()}`);
});
page.on('pageerror', (err) => errors.push(`PAGEERROR: ${err.message}`));

async function step(name, fn, target = page) {
  try {
    await fn();
    console.log(`OK   ${name}`);
  } catch (e) {
    console.log(`FAIL ${name}: ${e.message}`);
    errors.push(`STEP ${name}: ${e.message}`);
    await target.screenshot({ path: `${SHOTS}/fail-${name.replace(/\W+/g, '_')}.png`, fullPage: true });
  }
}

const adminUser = process.env.UI_ADMIN_USER || 'crjornada';
const adminPass = process.env.UI_ADMIN_PASS || 'SenhaForte#2025';
const pharmacyUser = process.env.UI_PHARMACY_USER || 'farmacia1';
const pharmacyPass = process.env.UI_PHARMACY_PASS || 'Farmacia#2025';

await page.goto(BASE+'/admin', { waitUntil: 'networkidle' });

await step('configuração inicial ou login administrativo', async () => {
  if (await page.locator('#su-user').count()) {
    await page.fill('#su-name', 'Proprietário CR Jornada');
    await page.fill('#su-user', adminUser);
    await page.fill('#su-email', 'adm@crjornada.com.br');
    await page.fill('#su-pass', adminPass);
    await page.click('#su-btn');
  } else {
    await page.fill('#login-user', adminUser);
    await page.fill('#login-pass', adminPass);
    await page.click('#login-btn');
  }
  await page.waitForSelector('.kpi-grid', { timeout: 25000 });
});

await step('dashboard com 17 indicadores', async () => {
  const count = await page.locator('.kpi-card').count();
  if (count < 17) throw new Error(`esperado >=17 KPIs, encontrado ${count}`);
  await page.screenshot({ path: `${SHOTS}/dashboard.png`, fullPage: true });
});

const tabs = [
  'deliveries',
  'pharmacies',
  'contracts',
  'financial',
  'closings',
  'motorcycle',
  'maintenance',
  'reports',
  'whatsapp',
  'maps',
  'settings'
];

for (const tab of tabs) {
  await step(`aba ${tab}`, async () => {
    await page.click(`.sidebar .nav-item[data-tab="${tab}"]`);
    await page.waitForTimeout(1200);
    const content = await page.locator('#tab-content').innerText();
    if (!content || content.trim().length < 30) throw new Error('aba vazia');
    if (/Não foi possível carregar esta aba/.test(content)) throw new Error('erro ao carregar aba');
    await page.screenshot({ path: `${SHOTS}/tab-${tab}.png`, fullPage: true });
  });
}

await step('aba WhatsApp sem qualquer simulação de QR / conexão', async () => {
  await page.click('.sidebar .nav-item[data-tab="whatsapp"]');
  await page.waitForTimeout(1500);
  const content = await page.locator('#tab-content').innerText();
  if (/Simular leitura|simulad/i.test(content)) {
    throw new Error('a aba não pode oferecer simulação de leitura de QR');
  }
  for (const id of ['wa-connect', 'wa-reconnect', 'wa-restart', 'wa-disconnect', 'wa-test', 'push-enable', 'push-test', 'push-toggle']) {
    if ((await page.locator(`#${id}`).count()) === 0) throw new Error(`controle ausente: #${id}`);
  }
  const statusText = content.includes('Conectado') || content.includes('Desconectado') || content.includes('Não configurado');
  if (!statusText) throw new Error('status real da conexão não é exibido');
  await page.screenshot({ path: `${SHOTS}/tab-whatsapp.png`, fullPage: true });
});

await step('push: chave pública VAPID exposta sem chave privada', async () => {
  const token = await page.evaluate(() => localStorage.getItem('crj_session_token_admin'));
  const resp = await page.request.get(`${BASE}/api/push/config`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  if (!resp.ok()) throw new Error('GET /api/push/config falhou: ' + resp.status());
  const data = await resp.json();
  if (data.has_keys && !data.public_key) throw new Error('chave pública ausente com chaves configuradas');
  if (JSON.stringify(data).includes('"d"')) throw new Error('chave privada exposta ao navegador');
});

await step('exportação PDF real gerada pelo servidor', async () => {
  const token = await page.evaluate(() => localStorage.getItem('crj_session_token_admin'));
  const resp = await page.request.get(`${BASE}/api/reports/export-pdf?period=mes`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  if (!resp.ok()) throw new Error('export-pdf falhou: ' + resp.status());
  const ct = resp.headers()['content-type'] || '';
  if (!ct.includes('application/pdf')) throw new Error('content-type inesperado: ' + ct);
  const buf = await resp.body();
  if (buf.subarray(0, 5).toString() !== '%PDF-') throw new Error('arquivo não é um PDF válido');
});

await step('service worker registrado e página offline disponível', async () => {
  const registration = await page.evaluate(async () => {
    if (!('serviceWorker' in navigator)) return null;
    const reg = await navigator.serviceWorker.getRegistration('/');
    return reg ? true : null;
  });
  if (!registration) throw new Error('service worker não registrado');
  const offline = await page.request.get(`${BASE}/offline.html`);
  if (!offline.ok()) throw new Error('página offline indisponível');
});

await step('persistência dos campos numéricos (motocicleta)', async () => {
  await page.click('.sidebar .nav-item[data-tab="motorcycle"]');
  await page.waitForSelector('#mt-fuel-price', { timeout: 20000 });
  await page.fill('#mt-fuel-price', '');
  await page.type('#mt-fuel-price', '7,89');
  await page.click('#moto-save');
  await page.waitForTimeout(2500);
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('.app-layout', { timeout: 25000 });
  if ((await page.locator('#mt-fuel-price').count()) === 0) {
    await page.click('.sidebar .nav-item[data-tab="motorcycle"]');
  }
  await page.waitForSelector('#mt-fuel-price', { timeout: 20000 });
  const fuel = await page.inputValue('#mt-fuel-price');
  if (!fuel.includes('7,89')) throw new Error('valor não persistiu após recarregar: ' + fuel);
});

await step('painel operacional da farmácia', async () => {
  const pharmCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const pharmPage = await pharmCtx.newPage();
  pharmPage.on('pageerror', (err) => errors.push(`PHARMACY PAGEERROR: ${err.message}`));
  await pharmPage.goto(BASE+'/empresa', { waitUntil: 'networkidle' });
  await pharmPage.waitForSelector('#login-user', { timeout: 20000 });
  await pharmPage.fill('#login-user', pharmacyUser);
  await pharmPage.fill('#login-pass', pharmacyPass);
  await pharmPage.click('#login-btn');
  await pharmPage.waitForSelector('#df-map', { timeout: 30000 });
  await pharmPage.screenshot({ path: `${SHOTS}/pharmacy-request.png`, fullPage: true });
});

await step('layout mobile (390x844)', async () => {
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const mp = await mobile.newPage();
  await mp.goto(BASE+'/empresa', { waitUntil: 'networkidle' });
  await mp.waitForSelector('#login-user', { timeout: 20000 });
  await mp.fill('#login-user', pharmacyUser);
  await mp.fill('#login-pass', pharmacyPass);
  await mp.click('#login-btn');
  await mp.waitForSelector('.mobile-bottom-nav', { timeout: 30000 });
  if (!(await mp.locator('.mobile-bottom-nav').isVisible())) throw new Error('navegação mobile não visível');
  await mp.screenshot({ path: `${SHOTS}/mobile.png`, fullPage: true });
});

await browser.close();

console.log(`\n=== ERROS DE CONSOLE/PÁGINA (${errors.length}) ===`);
errors.slice(0, 40).forEach((e) => console.log(' -', e));
process.exit(errors.length ? 1 : 0);
