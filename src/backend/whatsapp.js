// =============================================================================
// CR JORNADA ENTREGAS — INTEGRAÇÃO REAL COM EVOLUTION API + FILA PERSISTENTE
// -----------------------------------------------------------------------------
// Endpoints utilizados (Evolution API v1/v2 — WhatsApp-Baileys):
//   GET    /instance/connectionState/{instancia}
//   POST   /instance/create                { instanceName, qrcode:true, integration:'WHATSAPP-BAILEYS' }
//   GET    /instance/connect/{instancia}   → { base64?, code?, pairingCode?, count? }
//   POST   /instance/restart/{instancia}
//   DELETE /instance/logout/{instancia}
//   GET    /instance/fetchInstances
//   POST   /message/sendText/{instancia}   { number, text, delay }
//   POST   /webhook/set/{instancia}        { webhook: { enabled, url, events } }
//
// REGRAS INVIOLÁVEIS:
//   • Nenhum QR Code é gerado, desenhado ou simulado pelo sistema. O QR exibido
//     é exatamente o retornado pela Evolution API (imagem base64) ou o conteúdo
//     textual retornado por ela, renderizado no navegador por uma biblioteca QR.
//   • Nenhuma mensagem é marcada como enviada sem resposta HTTP 2xx da API.
//   • Estado "CONECTADO" só é exibido quando o provedor confirma sessão aberta.
//   • NUNCA tocar em instâncias de outros sistemas: só a instância configurada,
//     cujo nome é obrigatoriamente prefixado por "cr-jornada".
// =============================================================================

import { formatBrCurrency, formatBrDecimal } from './calculations.js';

const INSTANCE_PREFIX = 'cr-jornada';

const PAYMENT_LABELS = {
  DINHEIRO: 'Dinheiro',
  PIX: 'Pix',
  CARTAO_CREDITO: 'Cartão de crédito',
  CARTAO_DEBITO: 'Cartão de débito',
  JA_PAGO: 'Já pago',
  A_COMBINAR: 'A combinar'
};

export const DEFAULT_WHATSAPP_TEMPLATE = `📦 NOVA ENTREGA SOLICITADA!

🏠 Retirada: {{farmacia}}

🔢 Pedido: #{{pedido}}

👤 Cliente: {{cliente}}

📍 Endereço: {{endereco}}

🛣️ Distância: {{distancia}}

🏍️ Valor da entrega: {{valor_entrega}}

💰 Valor da mercadoria: {{valor_mercadoria}}

💳 Pagamento: {{pagamento}}

🕐 Horário: {{horario}}

📲 Acessar entrega: {{link_entrega}}`;

// Update the old complete stock template, retaining genuinely customized templates.
export function deliveryTemplate(template) {
  const value = String(template || '').trim();
  const stock = ['farmacia','pedido','cliente','endereco','distancia','valor_entrega','valor_mercadoria','pagamento','horario','link_entrega'].every(key => value.includes('{{'+key+'}}'));
  if (!value || (stock && /NOVA ENTREGA SOLICITADA/i.test(value) && /Farmácia\s*:/i.test(value))) return DEFAULT_WHATSAPP_TEMPLATE;
  return value;
}

function readPairing(data) {
  const code = String(data?.pairingCode || data?.pairing_code || data?.qrcode?.pairingCode || data?.qrCode?.pairingCode || data?.data?.pairingCode || '').replace(/[\s-]/g,'').toUpperCase();
  return /^[A-Z0-9]{8}$/.test(code) ? code : '';
}

export function normalizeWhatsAppNumber(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('55')) return digits;
  if (digits.length >= 10 && digits.length <= 11) return '55' + digits;
  return digits;
}

/**
 * Formata a mensagem de nova entrega com variáveis dinâmicas (Seção 11).
 * Nunca inclui dados de medicamentos, prescrições ou diagnósticos (LGPD).
 */
export function formatDeliveryWhatsAppMessage({
  template,
  pharmacyName,
  orderCode,
  customerName,
  addressText,
  distanceKm,
  billingMode,
  deliveryFee,
  merchandiseValue,
  paymentMethod,
  createdAtTime,
  deliveryLink,
  deliveryType,
  courierPay
}) {
  const tpl = deliveryTemplate(template);
  const cleanOrderCode = String(orderCode || '00001').replace(/^#/, '');

  const valorEntregaStr =
    String(billingMode).toUpperCase() === 'MONTHLY'
      ? 'Inclusa na mensalidade'
      : formatBrCurrency(deliveryFee);

  const distanciaStr = `${formatBrDecimal(distanceKm, 1)} km`;
  const valorMercadoriaStr = formatBrCurrency(merchandiseValue || 0);
  const pagamentoStr = PAYMENT_LABELS[paymentMethod] || paymentMethod || 'Pix';

  const variables = {
    '{{farmacia}}': String(pharmacyName || 'Farmácia Parceira'),
    '{{pedido}}': cleanOrderCode,
    '{{cliente}}': String(customerName || 'Cliente'),
    '{{endereco}}': String(addressText || ''),
    '{{distancia}}': distanciaStr,
    '{{valor_entrega}}': valorEntregaStr,
    '{{valor_mercadoria}}': valorMercadoriaStr,
    '{{pagamento}}': pagamentoStr,
    '{{horario}}': String(createdAtTime || ''),
    '{{link_entrega}}': String(deliveryLink || ''),
    '{{mercadovalor}}': valorMercadoriaStr,
    '{{modo_cobranca}}': String(billingMode || '')
  };

  let message = tpl;
  for (const [key, value] of Object.entries(variables)) {
    message = message.split(key).join(value);
  }
  if(deliveryType){const payout=Number(courierPay||0);message='🏍️ *'+deliveryType+'*\n📍 Origem: '+String(pharmacyName||'')+'\n💰 Seu repasse: '+formatBrCurrency(payout)+'\n\n'+message;}
  return message;
}

export function formatMaintenanceAlertMessage({ motorcycleModel, currentKm, nextChangeKm, remainingKm, intervalKm }) {
  return `🛠️ ALERTA DE MANUTENÇÃO PREVENTIVA

🏍️ Moto: ${motorcycleModel || 'Honda XRE 190'}
📍 KM atual: ${formatBrDecimal(currentKm, 0)} km
🛢️ Troca de óleo prevista em: ${formatBrDecimal(nextChangeKm, 0)} km
⚠️ Faltam: ${formatBrDecimal(remainingKm, 0)} km para a próxima troca
🔁 Intervalo configurado: a cada ${formatBrDecimal(intervalKm, 0)} km

Programe a troca de óleo para evitar desgaste do motor.`;
}

// -----------------------------------------------------------------------------
// CHAMADA HTTP AUTENTICADA
// -----------------------------------------------------------------------------
async function callEvolutionEndpoint(cfg, path, method = 'GET', body = null, timeoutMs = 8000) {
  const baseUrl = String(cfg?.evolution_api_url || '').trim().replace(/\/+$/, '');
  const apiKey = String(cfg?.evolution_api_key || '').trim();

  if (!baseUrl || !apiKey) {
    return { ok: false, unconfigured: true, error: 'URL ou API Key da Evolution API não configuradas.' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const options = {
      method,
      headers: { apikey: apiKey, 'Content-Type': 'application/json' },
      signal: controller.signal
    };
    if (body && method !== 'GET') options.body = JSON.stringify(body);

    const resp = await fetch(`${baseUrl}${path}`, options);
    const text = await resp.text();
    let json = {};
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      json = { raw: text.slice(0, 500) };
    }
    return {
      ok: resp.ok,
      status: resp.status,
      data: json,
      error: resp.ok ? null : json?.message || json?.error || `HTTP ${resp.status}`
    };
  } catch (err) {
    return {
      ok: false,
      network_error: true,
      error: `Falha de conexão com a Evolution API (${err?.message || 'timeout/rede'})`
    };
  } finally {
    clearTimeout(timer);
  }
}

function assertOwnInstance(instanceName) {
  const name = String(instanceName || '').trim();
  if (!name.toLowerCase().startsWith(INSTANCE_PREFIX)) {
    throw new Error(
      `Nome de instância inválido ("${name}"). Por segurança, o sistema só opera instâncias com prefixo "${INSTANCE_PREFIX}".`
    );
  }
  return name;
}

async function persistStatus(db, status, extra = {}) {
  const fields = ["whatsapp_status = ?", "updated_at = datetime('now')"];
  const params = [status];
  for (const [key, value] of Object.entries(extra)) {
    if (value === undefined) continue;
    fields.push(`${key} = ?`);
    params.push(value);
  }
  await db
    .prepare(`UPDATE api_configurations SET ${fields.join(', ')} WHERE id = 1`)
    .bind(...params)
    .run();
}

async function registerWebhook(db, cfg, instanceName) {
  const token = String(cfg?.whatsapp_webhook_token || '');
  const base = String(cfg?.public_base_url || '').trim().replace(/\/+$/, '');
  if (!token || !base) return { ok: false, skipped: true };

  const res = await callEvolutionEndpoint(cfg, `/webhook/set/${encodeURIComponent(instanceName)}`, 'POST', {
    webhook: {
      enabled: true,
      url: `${base}/api/webhooks/evolution?token=${encodeURIComponent(token)}`,
      events: ['MESSAGES_UPDATE', 'SEND_MESSAGE_UPDATE', 'CONNECTION_UPDATE']
    }
  });
  return res;
}

/**
 * Consulta o estado REAL da instância na Evolution API e sincroniza o banco.
 * Retorna sempre o que o provedor informou — nunca um estado presumido.
 */
export async function getEvolutionStatus(db, { updateDb = true } = {}) {
  const cfg = await db.prepare('SELECT * FROM api_configurations WHERE id = 1').first();
  const instanceName = assertOwnInstance(cfg?.evolution_instance_name || `${INSTANCE_PREFIX}-entregas`);

  if (!cfg?.evolution_api_url || !cfg?.evolution_api_key) {
    return {
      ok: false,
      configured: false,
      status: 'NAO_CONFIGURADO',
      error: 'Configure a URL e a API Key da Evolution API para conectar o WhatsApp.'
    };
  }

  const stateResp = await callEvolutionEndpoint(
    cfg,
    `/instance/connectionState/${encodeURIComponent(instanceName)}`,
    'GET',
    null,
    7000
  );

  if (stateResp.unconfigured) {
    return { ok: false, configured: false, status: 'NAO_CONFIGURADO', error: stateResp.error };
  }

  if (!stateResp.ok) {
    if (stateResp.status === 404) {
      if (updateDb) await persistStatus(db, 'DESCONECTADO', { whatsapp_qr_code: '', whatsapp_qr_payload: '' });
      return {
        ok: false,
        configured: true,
        status: 'DESCONECTADO',
        instance_exists: false,
        connected_number: '',
        error: 'Instância ainda não existe na Evolution API. Use "Criar instância / Gerar QR Code".'
      };
    }
    return {
      ok: false,
      configured: true,
      status: 'ERRO',
      network_error: Boolean(stateResp.network_error),
      error: stateResp.error
    };
  }

  const rawState =
    stateResp.data?.instance?.state || stateResp.data?.state || stateResp.data?.connectionStatus || 'close';
  const mapped =
    rawState === 'open' ? 'CONECTADO' : rawState === 'connecting' ? 'AGUARDANDO_LEITURA_QR' : 'DESCONECTADO';

  // Número conectado: consulta fetchInstances (informação real do provedor)
  let connectedNumber = '';
  const listResp = await callEvolutionEndpoint(cfg, '/instance/fetchInstances', 'GET', null, 6000);
  if (listResp.ok && Array.isArray(listResp.data)) {
    const own = listResp.data.find(
      (item) =>
        (item?.name || item?.instance?.instanceName || '').toLowerCase() === instanceName.toLowerCase()
    );
    const owner = own?.owner || own?.ownerJid || own?.instance?.owner || own?.instance?.ownerJid || '';
    connectedNumber = String(owner).split('@')[0].replace(/\D/g, '');
  }

  if (updateDb) {
    await persistStatus(db, mapped, {
      whatsapp_connected_number: connectedNumber || null,
      whatsapp_qr_code: mapped === 'CONECTADO' ? '' : undefined,
      whatsapp_qr_payload: mapped === 'CONECTADO' ? '' : undefined
    });
  }

  return {
    ok: true,
    configured: true,
    instance_exists: true,
    status: mapped,
    provider_state: rawState,
    connected_number: connectedNumber,
    instance_name: instanceName
  };
}

/**
 * Cria a instância (se necessário) e devolve o QR Code REAL retornado pela API.
 * Se a API não responder, retorna erro explícito — jamais um QR fictício.
 */
export async function connectEvolutionInstance(db, {method='qr',number=''}={}) {
  if(!['qr','number'].includes(method)) return {ok:false,status:'ERRO',invalid:true,error:'Método de conexão inválido.'};
  const phone=String(number||'').replace(/[\s()+-]/g,'');
  if(method==='number'&&!/^[1-9]\d{9,14}$/.test(phone)) return {ok:false,status:'ERRO',invalid:true,error:'Informe o número completo com DDI e DDD (ex.: 5573999999999).'};
  const byNumber=method==='number';
  const cfg = await db.prepare('SELECT * FROM api_configurations WHERE id = 1').first();
  const instanceName = assertOwnInstance(cfg?.evolution_instance_name || `${INSTANCE_PREFIX}-entregas`);

  if (!cfg?.evolution_api_url || !cfg?.evolution_api_key) {
    await persistStatus(db, 'NAO_CONFIGURADO', { whatsapp_qr_code: '', whatsapp_qr_payload: '' });
    return {
      ok: false,
      configured: false,
      status: 'NAO_CONFIGURADO',
      error:
        'Evolution API não configurada. Informe a URL e a API Key da sua instância Evolution para gerar o QR Code real de conexão.'
    };
  }

  // 1. Já conectado?
  const current = await getEvolutionStatus(db);
  if (current.status === 'CONECTADO') {
    return {
      ok: true,
      already_connected: true,
      status: 'CONECTADO',
      connected_number: current.connected_number,
      instance_name: instanceName,
      message: 'Instância já conectada ao WhatsApp.'
    };
  }

  // 2. Instância existe?
  const stateResp = await callEvolutionEndpoint(
    cfg,
    `/instance/connectionState/${encodeURIComponent(instanceName)}`,
    'GET',
    null,
    7000
  );

  let created = false;
  let createdData = null;
  if (!stateResp.ok && stateResp.status === 404) {
    const createResp = await callEvolutionEndpoint(cfg, '/instance/create', 'POST', {
      instanceName,
      qrcode: true,
      integration: 'WHATSAPP-BAILEYS',
      ...(byNumber?{number:phone}:{})
    });
    if (!createResp.ok) {
      await clearStoredQr(db);
      await logEvolutionEvent(db, 'CONNECT_FAIL', createResp.error);
      return {
        ok: false,
        status: 'ERRO',
        error: `Não foi possível criar a instância na Evolution API: ${createResp.error}`
      };
    }
    created = true;
    createdData = createResp.data;
  } else if (!stateResp.ok) {
    await clearStoredQr(db);
    await logEvolutionEvent(db, 'CONNECT_FAIL', stateResp.error);
    return {
      ok: false,
      status: 'ERRO',
      network_error: Boolean(stateResp.network_error),
      error: `Evolution API não respondeu (${stateResp.error}). Verifique a URL, a API Key e se o servidor está no ar.`
    };
  }

  // 3. Solicita conexão/QR
  let connectResp = byNumber && readPairing(createdData) ? {ok:true,data:createdData} : await callEvolutionEndpoint(
    cfg,
    `/instance/connect/${encodeURIComponent(instanceName)}${byNumber?'?number='+encodeURIComponent(phone):''}`,
    'GET',
    null,
    15000
  );

  // A connecting QR session can ignore a subsequent number parameter.
  // Only reset an explicitly unpaired session, never an authenticated one.
  if (byNumber && connectResp.ok && !readPairing(connectResp.data)) {
    const probe = await callEvolutionEndpoint(cfg, '/instance/connectionState/'+encodeURIComponent(instanceName), 'GET', null, 7000);
    const state = probe.data?.instance?.state || probe.data?.state;
    if (state === 'open') {
      return {ok:true,status:'CONECTADO',already_connected:true,instance_name:instanceName,message:'Instância já conectada ao WhatsApp.'};
    }
    if (probe.ok && state === 'connecting' && !created) {
      const logout = await callEvolutionEndpoint(cfg, '/instance/logout/'+encodeURIComponent(instanceName), 'DELETE', null, 10000);
      if (logout.ok) {
        connectResp = await callEvolutionEndpoint(cfg, '/instance/connect/'+encodeURIComponent(instanceName)+'?number='+encodeURIComponent(phone), 'GET', null, 15000);
        if (connectResp.status === 404) {
          connectResp = await callEvolutionEndpoint(cfg, '/instance/create', 'POST', {instanceName,qrcode:true,integration:'WHATSAPP-BAILEYS',number:phone}, 15000);
        }
      }
    }
    for (let i=0;i<2 && connectResp.ok && !readPairing(connectResp.data) && !['open'].includes(connectResp.data?.instance?.state || connectResp.data?.state);i++) {
      await new Promise(resolve=>setTimeout(resolve,1000));
      connectResp=await callEvolutionEndpoint(cfg,'/instance/connect/'+encodeURIComponent(instanceName)+'?number='+encodeURIComponent(phone),'GET',null,10000);
    }
  }
  if (!connectResp.ok) {
    await clearStoredQr(db);
    await logEvolutionEvent(db, 'CONNECT_FAIL', connectResp.error);
    return {
      ok: false,
      status: 'ERRO',
      network_error: Boolean(connectResp.network_error),
      error: `Não foi possível obter o código da Evolution API (${connectResp.error}). Nenhum QR Code fictício foi exibido.`
    };
  }

  const data = connectResp.data || {};
  const base64Qr = data.base64 || data.qrcode?.base64 || data.qr || '';
  const qrPayload = data.code || data.qrcode?.code || '';
  const pairingCode = readPairing(data);
  const providerState = data.instance?.state || data.state || '';

  if (providerState === 'open') {
    await persistStatus(db, 'CONECTADO', { whatsapp_qr_code: '', whatsapp_qr_payload: '' });
    const refreshed = await getEvolutionStatus(db);
    return {
      ok: true,
      status: 'CONECTADO',
      connected_number: refreshed.connected_number,
      instance_name: instanceName,
      message: 'WhatsApp já conectado.'
    };
  }

  if (byNumber && !pairingCode) {
    await clearStoredQr(db);
    return {ok:false,status:'ERRO',error:'A Evolution não retornou o código de pareamento por número. Tente gerar novamente ou utilize o QR Code.'};
  }
  if (!byNumber && !base64Qr && !qrPayload) {
    await clearStoredQr(db);
    await logEvolutionEvent(db, 'CONNECT_FAIL', 'Resposta sem QR Code e sem código de pareamento.');
    return {
      ok: false,
      status: 'ERRO',
      error:
        'A Evolution API respondeu sem QR Code nem código de pareamento. Verifique se a instância está em modo WhatsApp-Baileys e tente novamente em alguns segundos.'
    };
  }

  const qrImage = !byNumber && base64Qr
    ? String(base64Qr).startsWith('data:')
      ? String(base64Qr)
      : `data:image/png;base64,${base64Qr}`
    : '';

  await persistStatus(db, 'AGUARDANDO_LEITURA_QR', {
    whatsapp_qr_code: qrImage,
    whatsapp_qr_payload: byNumber?'pairing:'+pairingCode:qrPayload,
    whatsapp_qr_updated_at: new Date().toISOString()
  });

  await registerWebhook(db, cfg, instanceName);

  return {
    ok: true,
    created,
    instance_name: instanceName,
    status: 'AGUARDANDO_LEITURA_QR',
    qr_image: qrImage,
    qr_payload: byNumber?'':qrPayload,
    pairing_code: byNumber?pairingCode:'',
    connection_method: method,
    qr_updated_at: new Date().toISOString(),
    instructions: byNumber?'Abra Aparelhos conectados no WhatsApp e escolha conectar com número de telefone. Digite o código exibido.':providerState
      ? `Estado informado pela API: ${providerState}. Abra o WhatsApp no celular e escaneie o QR Code.`
      : 'Abra o WhatsApp no celular (Aparelhos conectados) e escaneie o QR Code.'
  };
}

/** Reinicia (restart) a instância configurada. */
export async function restartEvolutionInstance(db) {
  const cfg = await db.prepare('SELECT * FROM api_configurations WHERE id = 1').first();
  const instanceName = assertOwnInstance(cfg?.evolution_instance_name || `${INSTANCE_PREFIX}-entregas`);
  const resp = await callEvolutionEndpoint(
    cfg,
    `/instance/restart/${encodeURIComponent(instanceName)}`,
    'POST',
    {},
    20000
  );
  if (!resp.ok) {
    await logEvolutionEvent(db, 'RESTART_FAIL', resp.error);
    return { ok: false, error: `Falha ao reiniciar a instância: ${resp.error}` };
  }
  const status = await getEvolutionStatus(db);
  return { ok: true, status: status.status, connected_number: status.connected_number };
}

/** Desconecta (logout) a instância configurada, mantendo-a criada. */
export async function disconnectEvolutionInstance(db) {
  const cfg = await db.prepare('SELECT * FROM api_configurations WHERE id = 1').first();
  const instanceName = assertOwnInstance(cfg?.evolution_instance_name || `${INSTANCE_PREFIX}-entregas`);
  const resp = await callEvolutionEndpoint(
    cfg,
    `/instance/logout/${encodeURIComponent(instanceName)}`,
    'DELETE',
    null,
    15000
  );
  if (!resp.ok && resp.status !== 404) {
    await logEvolutionEvent(db, 'DISCONNECT_FAIL', resp.error);
    return { ok: false, error: `Falha ao desconectar: ${resp.error}` };
  }
  await persistStatus(db, 'DESCONECTADO', {
    whatsapp_connected_number: '',
    whatsapp_qr_code: '',
    whatsapp_qr_payload: ''
  });
  return { ok: true, status: 'DESCONECTADO' };
}

async function clearStoredQr(db, status = 'ERRO') {
  await persistStatus(db, status, { whatsapp_qr_code: '', whatsapp_qr_payload: '' });
}

async function logEvolutionEvent(db, type, message) {
  try {
    await db
      .prepare(
        `INSERT INTO notification_logs (notification_type, recipient_number, message_body, status, error_message)
         VALUES (?, '', 'Evento de integração Evolution API', 'FAILED', ?)`
      )
      .bind(type, String(message || '').slice(0, 500))
      .run();
  } catch {
    /* log não deve quebrar o fluxo */
  }
}

// -----------------------------------------------------------------------------
// FILA PERSISTENTE DE NOTIFICAÇÕES
// -----------------------------------------------------------------------------
export async function enqueueWhatsAppNotification(
  db,
  { idempotencyKey, deliveryId = null, notificationType = 'NOVA_ENTREGA', recipientNumber, messageBody }
) {
  const cfg = await db.prepare('SELECT * FROM api_configurations WHERE id = 1').first();
  const targetPhone = normalizeWhatsAppNumber(notificationType==='OFERTA_ENTREGA'?recipientNumber:recipientNumber || cfg?.admin_whatsapp_number || '');
  const key = idempotencyKey || `${notificationType}_${deliveryId || Date.now()}_${targetPhone}`;

  const existing = await db
    .prepare('SELECT * FROM notification_queue WHERE idempotency_key = ?')
    .bind(key)
    .first();

  if (existing) {
    return { ok: true, deduplicated: true, queue_id: existing.id, status: existing.status };
  }

  const insertRes = await db
    .prepare(
      `INSERT INTO notification_queue
       (idempotency_key, delivery_id, notification_type, recipient_number, message_body, status, attempts, max_attempts, next_retry_at)
       VALUES (?, ?, ?, ?, ?, 'PENDING', 0, 6, datetime('now'))`
    )
    .bind(key, deliveryId, notificationType, targetPhone || 'NAO_CONFIGURADO', messageBody)
    .run();

  const queueId = insertRes.meta?.last_row_id;
  const dispatchResult = await dispatchQueuedNotificationById(db, queueId);
  return { ok: true, deduplicated: false, queue_id: queueId, dispatch: dispatchResult };
}

/**
 * Envia um item da fila para a Evolution API.
 * "SENT" = a API aceitou a mensagem. "DELIVERED" só é gravado quando o webhook
 * de confirmação (MESSAGES_UPDATE) informa entrega/leitura.
 */
export async function dispatchQueuedNotificationById(db, queueId, {force=false,manual=false}={}) {
  const item = await db.prepare('SELECT * FROM notification_queue WHERE id = ?').bind(queueId).first();
  if (!item) return { ok: false, error: 'Item da fila não encontrado' };
  if(item.notification_type==='OFERTA_ENTREGA' && !['SENT','DELIVERED'].includes(item.status)) {
    const id=Number(String(item.idempotency_key).replace('COURIER_OFFER_',''));
    const valid=await db.prepare("SELECT o.id,c.whatsapp FROM courier_offers o JOIN deliveries d ON d.id=o.delivery_id JOIN couriers c ON c.user_id=o.courier_user_id JOIN users u ON u.id=c.user_id WHERE o.id=? AND o.state='OPEN' AND o.expires_at>datetime('now') AND d.status='AGUARDANDO_ATENDIMENTO' AND d.courier_user_id IS NULL AND c.available=1 AND u.is_active=1 AND c.whatsapp_enabled=1").bind(id).first();
    if(!valid||!normalizeWhatsAppNumber(valid.whatsapp)||normalizeWhatsAppNumber(valid.whatsapp)!==normalizeWhatsAppNumber(item.recipient_number)){await db.prepare("UPDATE notification_queue SET status='FAILED',last_error='Oferta encerrada ou destinatário alterado',attempts=max_attempts WHERE id=?").bind(queueId).run();return {ok:false,error:'Oferta encerrada ou destinatário alterado'};}
  }
  if (item.status === 'SENT' || item.status === 'DELIVERED') {
    return { ok: true, already_sent: true, status: item.status };
  }

  const cfg = await db.prepare('SELECT * FROM api_configurations WHERE id = 1').first();
  const instanceName = assertOwnInstance(cfg?.evolution_instance_name || `${INSTANCE_PREFIX}-entregas`);
  const recipient = normalizeWhatsAppNumber(
    item.recipient_number !== 'NAO_CONFIGURADO' ? item.recipient_number : item.notification_type==='OFERTA_ENTREGA'?'':cfg?.admin_whatsapp_number
  );
  const welcome = item.notification_type === 'BOAS_VINDAS_CLIENTE';
  if (welcome) {
    // One conditional write across Workers, including cron and the manual retry button.
    // Do not hold a DB transaction open across the provider request.
    const claimed = await db.prepare(`
      UPDATE notification_queue SET status='SENDING',last_attempt_at=datetime('now'),updated_at=datetime('now')
      WHERE id=? AND status IN ('PENDING','FAILED') AND attempts=?
        AND coalesce(api_message_id,'')='' AND sent_at IS NULL AND delivered_at IS NULL
        AND coalesce(last_error,'')!='Cadastro excluído'
        AND ((status='PENDING' AND attempts<max_attempts) OR ?=1)
        AND (next_retry_at IS NULL OR next_retry_at<=datetime('now') OR ?=1)
        AND EXISTS(SELECT 1 FROM private_clients WHERE phone=notification_queue.recipient_number)
    `).bind(queueId,item.attempts,Number(manual),Number(force||manual)).run();
    if (!claimed.meta.changes) return {ok:false,skipped:true,error:'Boas-vindas já processadas, em envio ou indisponíveis.'};
  }
  const newAttempts = (welcome && manual && item.attempts>=item.max_attempts ? 0 : Number(item.attempts)||0)+1;

  const fail = async (errMsg, { retryable = true } = {}) => {
    const exhausted = (welcome && !retryable) || newAttempts >= Number(item.max_attempts || 6);
    const finalStatus = exhausted ? 'FAILED' : 'PENDING';
    const backoffMinutes = Math.min(30, 2 ** Math.min(newAttempts, 5));

    await db
      .prepare(
        `UPDATE notification_queue
         SET status = ?, attempts = ?, last_error = ?, last_attempt_at = datetime('now'),
             next_retry_at = datetime('now', ?), updated_at = datetime('now')
         WHERE id = ?`
      )
      .bind(finalStatus, newAttempts, String(errMsg).slice(0, 400), `+${backoffMinutes} minutes`, queueId)
      .run();

    await db
      .prepare(
        `INSERT INTO notification_logs (queue_id, delivery_id, notification_type, recipient_number, message_body, status, error_message)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        queueId,
        item.delivery_id,
        item.notification_type,
        recipient || 'N/A',
        item.message_body,
        finalStatus,
        String(errMsg).slice(0, 400)
      )
      .run();

    return {
      ok: false,
      queued_for_retry: finalStatus === 'PENDING' && retryable,
      status: finalStatus,
      error: errMsg
    };
  };

  if (!recipient) {
    return fail('Número de WhatsApp de destino não configurado.', { retryable: false });
  }
  if (!cfg?.evolution_api_url || !cfg?.evolution_api_key) {
    return fail(
      'Evolution API não configurada. Mensagem permanece na fila persistente e será enviada automaticamente após a configuração.'
    );
  }

  const sendResp = await callEvolutionEndpoint(
    cfg,
    `/message/sendText/${encodeURIComponent(instanceName)}`,
    'POST',
    { number: recipient, text: item.message_body, delay: 300, linkPreview: true },
    15000
  );

  if (!sendResp.ok) {
    if(welcome && (sendResp.network_error||sendResp.status>=500||sendResp.status===408)){
      return fail('Envio incerto. Confira a conversa antes de reenviar manualmente.',{retryable:false});
    }
    return fail(`Evolution API recusou o envio: ${sendResp.error}`);
  }

  const msgId = sendResp.data?.key?.id || sendResp.data?.id || '';
  if (!msgId) {
    if(welcome)return fail('Envio sem confirmação. Confira a conversa antes de reenviar manualmente.',{retryable:false});
    return fail('Evolution API respondeu sem identificador de mensagem — envio não confirmado.');
  }

  await db
    .prepare(
      `UPDATE notification_queue
       SET status = 'SENT', attempts = ?, recipient_number = ?, api_message_id = ?,
           sent_at = datetime('now'), last_error = '', last_attempt_at = datetime('now'), updated_at = datetime('now')
       WHERE id = ?`
    )
    .bind(newAttempts, recipient, msgId, queueId)
    .run();

  await db
    .prepare(
      `INSERT INTO notification_logs (queue_id, delivery_id, notification_type, recipient_number, message_body, status, api_response_json)
       VALUES (?, ?, ?, ?, ?, 'SENT', ?)`
    )
    .bind(
      queueId,
      item.delivery_id,
      item.notification_type,
      recipient,
      item.message_body,
      JSON.stringify(sendResp.data || {}).slice(0, 2000)
    )
    .run();

  return { ok: true, status: 'SENT', api_message_id: msgId, accepted_by_provider: true };
}

/** Reprocessa um item específico manualmente (botão "reenviar"). */
export async function retryQueueItem(db, queueId) {
  const item = await db.prepare('SELECT * FROM notification_queue WHERE id = ?').bind(queueId).first();
  if (!item) return { ok: false, error: 'Item não encontrado.' };
  if(item.notification_type==='BOAS_VINDAS_CLIENTE')return dispatchQueuedNotificationById(db,queueId,{manual:true});
  if (item.status === 'DELIVERED') return { ok: true, already_delivered: true, status: 'DELIVERED' };

  await db
    .prepare(
      `UPDATE notification_queue SET status = 'PENDING', attempts = 0, next_retry_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`
    )
    .bind(queueId)
    .run();

  return dispatchQueuedNotificationById(db, queueId);
}

/** Processa a fila respeitando next_retry_at e o estado real de conexão. */
export async function processNotificationQueue(db, { force = false } = {}) {
  // An interrupted POST might already have reached WhatsApp. Require review.
  await db.prepare(`UPDATE notification_queue SET status='FAILED',attempts=max_attempts,
    last_error='Envio interrompido. Confira a conversa antes de reenviar manualmente.',updated_at=datetime('now')
    WHERE notification_type='BOAS_VINDAS_CLIENTE' AND status='SENDING'
    AND last_attempt_at<datetime('now','-5 minutes')`).run();
  const pendingRows = await db
    .prepare(
      `SELECT id FROM notification_queue
       WHERE status IN ('PENDING', 'FAILED')
         AND attempts < max_attempts
         AND NOT (notification_type='BOAS_VINDAS_CLIENTE' AND status='FAILED')
         AND (next_retry_at IS NULL OR next_retry_at <= datetime('now') OR ? = 1)
       ORDER BY created_at ASC LIMIT 20`
    )
    .bind(force ? 1 : 0)
    .all();

  const items = pendingRows.results || [];
  let sent = 0;
  let failed = 0;
  for (const row of items) {
    const res = await dispatchQueuedNotificationById(db, row.id,{force});
    if(res.skipped)continue;
    if (res.ok) sent++;
    else failed++;
  }
  return { processed: items.length, sent, failed };
}

/** Atualiza a contagem de pendências sem tentar enviar. */
export async function getQueueSummary(db) {
  const rows = await db
    .prepare('SELECT status, COUNT(*) AS total FROM notification_queue GROUP BY status')
    .all();
  const summary = { PENDING: 0, SENT: 0, DELIVERED: 0, FAILED: 0 };
  for (const row of rows.results || []) {
    summary[row.status] = Number(row.total);
  }
  return summary;
}

// -----------------------------------------------------------------------------
// WEBHOOK DA EVOLUTION API (confirmação real de entrega/leitura de mensagem)
// -----------------------------------------------------------------------------
export async function handleEvolutionWebhook(db, payload, token) {
  const cfg = await db.prepare('SELECT * FROM api_configurations WHERE id = 1').first();
  if (!cfg?.whatsapp_webhook_token) {
    return { ok: false, status: 503, error: 'Webhook não habilitado (token não configurado).' };
  }
  if (String(token || '') !== String(cfg.whatsapp_webhook_token)) {
    return { ok: false, status: 401, error: 'Token de webhook inválido.' };
  }

  const event = String(payload?.event || payload?.type || '').toUpperCase();
  const instance = payload?.instance || payload?.instanceName || '';
  if (instance && !String(instance).toLowerCase().startsWith(INSTANCE_PREFIX)) {
    return { ok: true, ignored: true, reason: 'Evento de instância de outro sistema (ignorado).' };
  }

  try {
    await db
      .prepare('INSERT INTO evolution_webhook_events (event_type, instance_name, payload_json) VALUES (?, ?, ?)')
      .bind(event || 'UNKNOWN', String(instance || ''), JSON.stringify(payload || {}).slice(0, 4000))
      .run();
  } catch {
    /* tabela de auditoria é opcional em caso de migração pendente */
  }

  if (event === 'CONNECTION_UPDATE') {
    const state = payload?.data?.state || payload?.state || '';
    const mapped =
      state === 'open' ? 'CONECTADO' : state === 'connecting' ? 'AGUARDANDO_LEITURA_QR' : 'DESCONECTADO';
    await persistStatus(db, mapped, mapped === 'CONECTADO' ? {} : { whatsapp_connected_number: '' });
    return { ok: true, handled: 'CONNECTION_UPDATE', status: mapped };
  }

  if (event === 'MESSAGES_UPDATE' || event === 'SEND_MESSAGE_UPDATE') {
    const updates = Array.isArray(payload?.data) ? payload.data : [payload?.data];
    for (const update of updates) {
      const msgId = update?.keyId || update?.key?.id || update?.messageId || '';
      const statusRaw = String(update?.status || update?.update?.status || '').toUpperCase();
      if (!msgId) continue;
      if (['DELIVERY_ACK', 'READ', 'PLAYED'].includes(statusRaw)) {
        await db
          .prepare(
            `UPDATE notification_queue
             SET status = 'DELIVERED', delivered_at = datetime('now'), updated_at = datetime('now')
             WHERE api_message_id = ?`
          )
          .bind(msgId)
          .run();
        await db
          .prepare(
            `UPDATE notification_logs SET status = 'DELIVERED'
             WHERE id = (SELECT id FROM notification_logs WHERE api_response_json LIKE ? ORDER BY id DESC LIMIT 1)`
          )
          .bind(`%${msgId}%`)
          .run();
      }
    }
    return { ok: true, handled: 'MESSAGES_UPDATE' };
  }

  return { ok: true, ignored: true, event };
}
