// =============================================================================
// CR JORNADA ENTREGAS — NÚCLEO DO FRONT-END (API, FORMATAÇÃO, UI, ÁUDIO, PDF)
// =============================================================================

import {currentPortal} from './portals.js?v=2.4.46';
export const TOKEN_KEY = 'crj_session_token';
const portalTokenKey=()=>TOKEN_KEY+'_'+currentPortal().id;

export const state = {
  token: localStorage.getItem(portalTokenKey()) || localStorage.getItem(TOKEN_KEY) || '',
  user: null,
  tab: 'dashboard',
  notifications: { list: [], unread: 0, pending: 0, sound: true, push: true },
  pharmacies: [],
  mapsCfg: null,
  pollTimer: null,
  lastPendingCount: 0,
  audioCtx: null
};

export function setToken(token) {
  const previous=state.token;
  state.token = token || '';
  if (token) localStorage.setItem(portalTokenKey(), token);
  else localStorage.removeItem(portalTokenKey());
  if(typeof window!=='undefined'&&window.__crjNativeApp&&currentPortal().id==='entregador'){
    if(token)localStorage.setItem(TOKEN_KEY,token);else localStorage.removeItem(TOKEN_KEY);
  }else if(previous&&localStorage.getItem(TOKEN_KEY)===previous)localStorage.removeItem(TOKEN_KEY);
}

// -----------------------------------------------------------------------------
// API
// -----------------------------------------------------------------------------
export async function api(path, { method = 'GET', body, raw = false, headers = {} } = {}) {
  const opts = { method, headers: { ...headers } };
  if (state.token) opts.headers.Authorization = `Bearer ${state.token}`;
  if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const resp = await fetch(path, opts);
  if (raw) return resp;
  let data = null;
  const text = await resp.text();
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw new Error('Resposta inválida do servidor.');
  }
  if (!resp.ok) {
    const err = new Error(data?.error || `Erro ${resp.status}`);
    err.status = resp.status;
    err.payload = data;
    throw err;
  }
  return data;
}

// -----------------------------------------------------------------------------
// FORMATAÇÃO E CONVERSÃO (PADRÃO BRASILEIRO)
// -----------------------------------------------------------------------------
export function toNum(value, allowNull = true) {
  if (value === null || value === undefined) return allowNull ? null : 0;
  if (typeof value === 'number') return Number.isFinite(value) ? value : (allowNull ? null : 0);
  let raw = String(value).trim();
  if (raw === '') return allowNull ? null : 0;
  raw = raw.replace(/R\$\s?/gi, '').replace(/\s+/g, '');
  if (raw.includes(',') && raw.includes('.')) {
    const lc = raw.lastIndexOf(',');
    const ld = raw.lastIndexOf('.');
    raw = lc > ld ? raw.replace(/\./g, '').replace(',', '.') : raw.replace(/,/g, '');
  } else if (raw.includes(',')) {
    raw = raw.replace(',', '.');
  }
  const n = Number(raw);
  return Number.isFinite(n) ? n : (allowNull ? null : 0);
}

export function money(value) {
  const n = Number(value) || 0;
  return 'R$ ' + n.toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

export function dec(value, digits = 2) {
  const n = Number(value);
  if (!Number.isFinite(n)) return (0).toFixed(digits).replace('.', ',');
  return n.toFixed(digits).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

export function numInput(value) {
  // Valor exibido em campo editável (texto puro, vírgula decimal, sem máscara)
  if (value === null || value === undefined || value === '') return '';
  const n = Number(value);
  if (!Number.isFinite(n)) return '';
  return String(n).replace('.', ',');
}

export const BRASILIA_TIME_ZONE = 'America/Sao_Paulo';

const brDateFormatter = new Intl.DateTimeFormat('pt-BR', {
  timeZone: BRASILIA_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit'
});
const brTimeFormatter = new Intl.DateTimeFormat('pt-BR', {
  timeZone: BRASILIA_TIME_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});

// D1/SQLite timestamps without an explicit offset are stored in UTC.
// Date-only fields (due dates, reporting periods) are calendar dates, not instants.
function utcInstant(value) {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value : null;
  const s = String(value).trim();
  if (!/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(s)) return null;
  const normalized = s.replace(' ', 'T');
  const date = new Date(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(normalized) ? normalized : normalized + 'Z');
  return Number.isFinite(date.getTime()) ? date : null;
}

export function dateBR(iso) {
  if (!iso) return '—';
  const s = String(iso);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s.split('-').reverse().join('/');
  const instant = utcInstant(iso);
  return instant ? brDateFormatter.format(instant) : s;
}

export function timeBR(iso) {
  if (!iso) return '—';
  const instant = utcInstant(iso);
  return instant ? brTimeFormatter.format(instant) : '—';
}

export function dateTimeBR(iso) {
  if (!iso) return '—';
  return `${dateBR(iso)} ${timeBR(iso)}`;
}

export function todayISO() {
  const parts = new Intl.DateTimeFormat('pt-BR', {
    timeZone: BRASILIA_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());
  const [d, m, y] = parts.split('/');
  return `${y}-${m}-${d}`;
}

export function monthStartISO() {
  return todayISO().slice(0, 7) + '-01';
}

export function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// -----------------------------------------------------------------------------
// STATUS (Seção 22 — amarelo pendente, azul andamento, verde entregue, vermelho cancelada)
// -----------------------------------------------------------------------------
export const STATUS_LABELS = {
  AGUARDANDO_ATENDIMENTO: 'Aguardando atendimento',
  ENTREGA_ACEITA: 'Entrega aceita',
  PEDIDO_COLETADO: 'Pedido coletado',
  SAIU_PARA_ENTREGA: 'Saiu para entrega',
  ENTREGUE: 'Entregue',
  CANCELADA: 'Cancelada'
};

export const BILLING_LABELS = {
  MONTHLY: 'Mensalidade fixa',
  FIXED_PER_DELIVERY: 'Valor fixo por entrega',
  PER_KM: 'Cobrança por quilômetro'
};

export const PAYMENT_LABELS = {
  DINHEIRO: 'Dinheiro',
  PIX: 'Pix',
  CARTAO_CREDITO: 'Cartão de crédito',
  CARTAO_DEBITO: 'Cartão de débito',
  A_COMBINAR: 'A combinar',
  JA_PAGO: 'Já pago'
};

export function statusBadge(status) {
  return `<span class="status-badge status-${esc(status)}">${esc(STATUS_LABELS[status] || status)}</span>`;
}

export function payBadge(status) {
  return `<span class="status-badge status-${esc(status)}">${esc(status)}</span>`;
}

// -----------------------------------------------------------------------------
// TOASTS E MODAIS
// -----------------------------------------------------------------------------
export function toast(message, type = 'success', timeout = 4200) {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const el = document.createElement('div');
  el.className = `toast${type === 'error' ? ' toast-error' : ''}`;
  el.textContent = message;
  root.appendChild(el);
  setTimeout(() => el.remove(), timeout);
}

export function modal({ title, body, footer = '', size = '' }) {
  const root = document.getElementById('modal-root');
  root.innerHTML = `
    <div class="modal-backdrop" id="modal-backdrop">
      <div class="modal-content" style="${size === 'lg' ? 'max-width:960px' : ''}">
        <div class="card-header">
          <div class="card-title">${title}</div>
          <button class="btn btn-outline btn-sm" id="modal-close">✕ Fechar</button>
        </div>
        <div class="card-body">${body}</div>
        ${footer ? `<div class="card-header" style="border-top:1px solid var(--border-color);border-bottom:none;justify-content:flex-end;gap:10px">${footer}</div>` : ''}
      </div>
    </div>`;
  root.querySelector('#modal-close').onclick = closeModal;
  root.querySelector('#modal-backdrop').addEventListener('click', (e) => {
    if (e.target.id === 'modal-backdrop') closeModal();
  });
  return root;
}

export function closeModal() {
  document.getElementById('modal-root').innerHTML = '';
}

export function confirmDialog(message, onConfirm, { danger = false, title = 'Confirmação' } = {}) {
  modal({
    title,
    body: `<p style="font-size:0.98rem">${esc(message)}</p>`,
    footer: `<button class="btn btn-outline" id="cf-no">Cancelar</button>
             <button class="btn ${danger ? 'btn-danger' : 'btn-accent'}" id="cf-yes">Confirmar</button>`
  });
  document.getElementById('cf-no').onclick = closeModal;
  document.getElementById('cf-yes').onclick = async () => {
    closeModal();
    await onConfirm();
  };
}

// -----------------------------------------------------------------------------
// GRÁFICOS SIMPLES (SVG) — Faturamento, Despesas e Lucro
// -----------------------------------------------------------------------------
export function barChart(items, { height = 190, colorFn } = {}) {
  const max = Math.max(1, ...items.map((i) => Math.abs(Number(i.value) || 0)));
  const barW = Math.max(18, Math.floor(560 / Math.max(items.length, 1)) - 14);
  const width = items.length * (barW + 14) + 20;
  const bars = items
    .map((item, idx) => {
      const v = Number(item.value) || 0;
      const h = Math.max(2, Math.round((Math.abs(v) / max) * (height - 46)));
      const x = 14 + idx * (barW + 14);
      const y = height - 32 - h;
      const color = colorFn ? colorFn(item) : v < 0 ? '#ef4444' : '#10b981';
      return `
        <rect x="${x}" y="${y}" width="${barW}" height="${h}" rx="5" fill="${color}"></rect>
        <text x="${x + barW / 2}" y="${height - 16}" text-anchor="middle" font-size="10" fill="#64748b">${esc(item.label)}</text>
        <text x="${x + barW / 2}" y="${Math.max(12, y - 6)}" text-anchor="middle" font-size="10" font-weight="700" fill="#0f172a">${esc(item.display ?? '')}</text>`;
    })
    .join('');
  return `<svg viewBox="0 0 ${Math.max(width, 300)} ${height}" width="100%" height="${height}" style="overflow:visible">${bars}</svg>`;
}

// -----------------------------------------------------------------------------
// ÁUDIO (Web Audio API — aviso sonoro de nova entrega)
// -----------------------------------------------------------------------------
export async function playChime(times = 2) {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return false;
    if (!state.audioCtx) state.audioCtx = new Ctx();
    const ctx = state.audioCtx;
    if(ctx.state!=='running'){await Promise.race([ctx.resume(),new Promise(resolve=>setTimeout(resolve,500))]);if(ctx.state!=='running')return false;}
    for (let i = 0; i < times; i++) {
      const start = ctx.currentTime + i * 0.42;
      [880, 1174].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.0001, start + idx * 0.14);
        gain.gain.exponentialRampToValueAtTime(0.22, start + idx * 0.14 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + idx * 0.14 + 0.3);
        osc.connect(gain).connect(ctx.destination);
        osc.start(start + idx * 0.14);
        osc.stop(start + idx * 0.14 + 0.32);
      });
    }
    return true;
  } catch {
    return false;
  }
}

// -----------------------------------------------------------------------------
// DOWNLOAD E PDF (identidade visual CR Jornada Entregas)
// -----------------------------------------------------------------------------
export function downloadText(filename, content, mime = 'text/csv;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export async function downloadCsvFromApi(path, filename) {
  const resp = await api(path, { raw: true });
  if (!resp.ok) throw new Error('Não foi possível gerar o CSV.');
  const blob = await resp.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/**
 * Baixa um arquivo gerado pelo SERVIDOR (PDF/CSV reais) mantendo o token de sessão.
 * Usado nas exportações de fechamentos e relatórios.
 */
export async function downloadFromServer(path, fallbackFilename = 'documento') {
  const resp = await fetch(path, {
    headers: state.token ? { Authorization: `Bearer ${state.token}` } : {}
  });
  if (!resp.ok) {
    let message = 'Não foi possível gerar o arquivo.';
    try {
      const data = await resp.json();
      if (data?.error) message = data.error;
    } catch {
      /* resposta não JSON */
    }
    throw new Error(message);
  }

  const disposition = resp.headers.get('Content-Disposition') || '';
  const match = disposition.match(/filename="([^"]+)"/);
  const filename = match ? match[1] : fallbackFilename;

  const blob = await resp.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return filename;
}

export function printBrandedPdf(title, subtitle, innerHtml) {
  const win = window.open('', '_blank');
  const doc = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(title)} — CR Jornada Entregas</title>
  <style>
    *{box-sizing:border-box} body{font-family:Arial,Helvetica,sans-serif;color:#0f172a;margin:0;padding:28px}
    .head{display:flex;justify-content:space-between;align-items:center;border-bottom:4px solid #10b981;padding-bottom:14px;margin-bottom:18px}
    .brand{font-size:22px;font-weight:800;color:#0a192f;letter-spacing:-.3px}
    .brand span{display:block;font-size:11px;letter-spacing:2px;color:#059669;font-weight:700}
    h1{font-size:17px;margin:0 0 4px} .sub{font-size:12px;color:#475569;margin-bottom:16px}
    table{width:100%;border-collapse:collapse;font-size:11px;margin-bottom:16px}
    th{background:#0a192f;color:#fff;padding:8px;text-align:left} td{padding:7px 8px;border-bottom:1px solid #e2e8f0}
    tr:nth-child(even) td{background:#f8fafc}
    .grid{display:flex;flex-wrap:wrap;gap:10px;margin-bottom:18px}
    .box{border:1px solid #e2e8f0;border-radius:8px;padding:10px 14px;min-width:170px}
    .box b{display:block;font-size:15px;color:#0a192f} .box small{color:#64748b;font-size:10px;text-transform:uppercase;font-weight:700}
    .foot{margin-top:22px;border-top:1px solid #e2e8f0;padding-top:10px;font-size:10px;color:#64748b;display:flex;justify-content:space-between}
    @media print{body{padding:12px}}
  </style></head><body>
  <div class="head"><div><div class="brand">CR JORNADA ENTREGAS<span>GESTÃO DE ENTREGAS TERCEIRIZADAS</span></div></div>
  <div style="text-align:right;font-size:11px;color:#475569">Emitido em ${new Date().toLocaleString('pt-BR', { timeZone: BRASILIA_TIME_ZONE })}<br>Horário de Brasília</div></div>
  <h1>${esc(title)}</h1><div class="sub">${esc(subtitle || '')}</div>
  ${innerHtml}
  <div class="foot"><span>CR Jornada Entregas — Documento gerado eletronicamente</span><span>Itanhém — Bahia</span></div>
  </body></html>`;
  if (win) {
    win.document.write(doc);
    win.document.close();
    setTimeout(() => {
      try {
        win.focus();
        win.print();
      } catch {
        /* usuário pode imprimir manualmente */
      }
    }, 500);
  } else {
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    document.body.appendChild(iframe);
    iframe.srcdoc = doc;
    iframe.onload = () => {
      try {
        iframe.contentWindow.focus();
        iframe.contentWindow.print();
      } catch {
        toast('Não foi possível abrir a impressão automaticamente. Permita pop-ups neste navegador.', 'error');
      }
      setTimeout(() => iframe.remove(), 60000);
    };
  }
}

// -----------------------------------------------------------------------------
// HELPERS DE FORMULÁRIO
// -----------------------------------------------------------------------------
export function field(label, id, { type = 'text', value = '', hint = '', required = false, attrs = '', options = null, full = false } = {}) {
  const common = `id="${id}" name="${id}" ${attrs}`;
  let control;
  if (options) {
    control = `<select class="form-select" ${common}>
      ${options.map((o) => `<option value="${esc(o.value)}" ${String(o.value) === String(value) ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}
    </select>`;
  } else if (type === 'textarea') {
    control = `<textarea class="form-textarea" rows="3" ${common}>${esc(value)}</textarea>`;
  } else if (type === 'num') {
    control = `<input class="form-input" type="text" inputmode="decimal" autocomplete="off" value="${esc(value)}" ${common} data-numeric="1" />`;
  } else {
    control = `<input class="form-input" type="${type}" value="${esc(value)}" ${common} />`;
  }
  return `<div class="form-group${full ? ' full-width' : ''}">
    <label class="form-label" for="${id}">${esc(label)}${required ? ' *' : ''}</label>
    ${control}
    ${hint ? `<span class="form-hint">${esc(hint)}</span>` : ''}
  </div>`;
}

export function val(id) {
  const el = document.getElementById(id);
  return el ? el.value.trim() : '';
}

export function checked(id) {
  const el = document.getElementById(id);
  return el ? Boolean(el.checked) : false;
}

export function setBusy(btn, busy, label) {
  if (!btn) return;
  if (busy) {
    btn.dataset.label = btn.textContent;
    btn.disabled = true;
    btn.textContent = label || 'Processando...';
  } else {
    btn.disabled = false;
    btn.textContent = btn.dataset.label || btn.textContent;
  }
}

export function emptyState(text) {
  return `<div style="text-align:center;padding:26px 12px;color:var(--text-light);font-size:0.9rem">${esc(text)}</div>`;
}
