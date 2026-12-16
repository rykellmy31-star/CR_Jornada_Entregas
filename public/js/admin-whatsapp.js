// =============================================================================
// CR JORNADA ENTREGAS — ABA WHATSAPP (EVOLUTION API REAL, QR REAL, FILA E PUSH)
// Nenhum QR Code é desenhado pelo sistema: a imagem vem da Evolution API
// (base64) ou o conteúdo textual devolvido por ela é renderizado aqui por uma
// biblioteca QR padrão (vendor/qrcode). Sem API, não há QR.
// =============================================================================

import { api, dateTimeBR, emptyState, esc, field, toast, val, payBadge } from './core.js';

let qrTimer = null;
let statusTimer = null;
let connectionMethod='qr', pairingNumber='';

function clearTimers() {
  if (qrTimer) {
    clearInterval(qrTimer);
    qrTimer = null;
  }
  if (statusTimer) {
    clearInterval(statusTimer);
    statusTimer = null;
  }
}

const STATUS_LABELS = {
  CONECTADO: 'Conectado',
  DESCONECTADO: 'Desconectado',
  AGUARDANDO_LEITURA_QR: 'Aguardando leitura do QR',
  NAO_CONFIGURADO: 'Não configurado',
  ERRO: 'Erro de conexão'
};

const QUEUE_LABELS = {
  PENDING: 'Na fila',
  SENDING: 'Enviando',
  SENT: 'Aceita pela API',
  DELIVERED: 'Entregue (confirmada)',
  FAILED: 'Falhou'
};

function renderQrImage(cfg) {
  if (cfg.whatsapp_qr_code && String(cfg.whatsapp_qr_code).startsWith('data:image')) {
    return `<img src="${esc(cfg.whatsapp_qr_code)}" alt="QR Code do WhatsApp" width="240" height="240" style="display:block;image-rendering:pixelated" />`;
  }
  const payload = String(cfg.whatsapp_qr_payload || '').trim();
  if (payload && typeof window.qrcode === 'function') {
    try {
      // Renderização real do conteúdo retornado pela Evolution API (não é um QR inventado)
      const qr = window.qrcode(0, 'M');
      qr.addData(payload);
      qr.make();
      return `<div id="wa-qr-canvas" style="background:#fff;padding:8px">${qr.createSvgTag({ cellSize: 6, margin: 8 })}</div>`;
    } catch {
      return `<p class="form-hint">Não foi possível renderizar o código de pareamento retornado pela API. Use “Reconectar” para solicitar um novo QR.</p>`;
    }
  }
  return `<p class="form-hint">Nenhum QR Code disponível no momento. Clique em “Conectar WhatsApp”.</p>`;
}

export async function render(root) {
  clearTimers();

  const data = await api('/api/whatsapp/status');
  const cfg = data.config || {};
  const couriers = (data.test_recipients || []).filter(c=>c.whatsapp);
  const queue = data.queue || [];
  const logs = data.logs || [];
  const summary = data.queue_summary || {};
  const status = cfg.whatsapp_status || 'DESCONECTADO';
  const isConnected = status === 'CONECTADO';
  const pairingCode=String(cfg.whatsapp_pairing_code||'');
  if(pairingCode)connectionMethod='number';
  const waitingQr = status === 'AGUARDANDO_LEITURA_QR' && !pairingCode && connectionMethod==='qr';
  const waitingPairing = !isConnected && /^[A-Z0-9]{8}$/.test(pairingCode);

  let pushData = { enabled: false, has_keys: false, my_devices: [] };
  try {
    pushData = await api('/api/push/config');
  } catch {
    pushData = { enabled: false, has_keys: false, my_devices: [] };
  }

  root.innerHTML = `
    <div class="kpi-grid">
      <div class="kpi-card ${isConnected ? 'kpi-green' : 'kpi-yellow'}">
        <div class="kpi-label">Status da conexão</div>
        <div class="kpi-value" style="font-size:1.05rem">${esc(STATUS_LABELS[status] || status)}</div>
        <div class="kpi-sub">${esc(cfg.whatsapp_connected_number || 'Número não identificado')}</div>
      </div>
      <div class="kpi-card"><div class="kpi-label">Instância</div><div class="kpi-value" style="font-size:0.95rem">${esc(cfg.evolution_instance_name || '—')}</div>
        <div class="kpi-sub">${cfg.has_api_key ? 'API Key configurada' : 'API Key pendente'}</div></div>
      <div class="kpi-card"><div class="kpi-label">Na fila</div><div class="kpi-value">${Number(summary.PENDING || 0)}</div>
        <div class="kpi-sub">${Number(summary.SENT || 0)} aceitas · ${Number(summary.DELIVERED || 0)} confirmadas · ${Number(summary.FAILED || 0)} falhas</div></div>
      <div class="kpi-card"><div class="kpi-label">Web Push</div><div class="kpi-value" style="font-size:0.95rem">${pushData.has_keys ? (pushData.enabled ? 'Ativo' : 'Desativado') : 'Sem chaves VAPID'}</div>
        <div class="kpi-sub">${(pushData.my_devices || []).length} dispositivo(s) deste usuário</div></div>
    </div>

    <div class="card">
      <div class="card-header"><div class="card-title">🔌 Configuração da Evolution API</div></div>
      <div class="card-body">
        <div class="form-grid">
          ${field('URL da Evolution API', 'wa-url', {
            value: cfg.evolution_api_url || '',
            attrs: 'placeholder="https://evolution.seudominio.com"',
            hint: 'Endereço do seu servidor Evolution API (com http/https)'
          })}
          ${field('API Key', 'wa-key', {
            value: '',
            attrs: 'placeholder="Chave da API (deixe em branco para manter)"',
            hint: cfg.has_api_key ? `Chave atual: ${cfg.masked_api_key}` : 'Nunca é exibida no navegador'
          })}
          ${field('Nome da instância', 'wa-instance', {
            value: cfg.evolution_instance_name || 'cr-jornada-entregas',
            hint: 'Obrigatoriamente iniciado por “cr-jornada” (protege instâncias de outros sistemas)'
          })}
          ${field('URL pública do sistema (para o webhook)', 'wa-public-url', {
            value: cfg.public_base_url || '',
            attrs: 'placeholder="https://entregas.seudominio.com"',
            hint: 'Usada para registrar o webhook de confirmação de entrega na Evolution API'
          })}
        </div>
        <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:14px">
          <button class="btn btn-accent" id="wa-save">💾 Salvar configuração</button>
          <button class="btn btn-outline" id="wa-queue-process">⚙️ Processar fila agora</button>
          <button class="btn btn-outline" id="wa-refresh">🔄 Verificar conexão</button>
        </div>
        <p class="form-hint">O WhatsApp conectado envia as ofertas diretamente ao número cadastrado de cada entregador elegível, conforme as regras de distribuição e as preferências dele. Não é necessário informar um número de administrador.</p>
        <div class="form-group" style="margin-top:16px"><label class="form-label" for="wa-test-courier">Entregador para teste</label><select class="form-input" id="wa-test-courier"><option value="">Selecione um entregador</option>${couriers.map(c=>`<option value="${Number(c.user_id)}">${esc(c.name)} — ${esc(c.whatsapp)}</option>`).join("")}</select><button class="btn btn-outline" id="wa-test" style="margin-top:8px" ${couriers.length?"":"disabled"}>🧪 Testar envio ao entregador</button>${couriers.length?"":`<p class="form-hint">Cadastre um entregador ativo com WhatsApp para testar.</p>`}</div>
        <details style="margin-top:16px"><summary>Alertas administrativos opcionais</summary><p class="form-hint">Somente para notificações administrativas e manutenção. Deixe vazio para não receber esses avisos por WhatsApp. Não interfere nas ofertas dos entregadores.</p>${field("Número para alertas (opcional)", "wa-number", {value:cfg.admin_whatsapp_number||"",attrs:'placeholder="55 + DDD + número"'})}</details>
        ${
          cfg.webhook_url
            ? `<p class="form-hint" style="margin-top:12px">Webhook de confirmação: <code>${esc(cfg.webhook_url)}</code> — registrado com token secreto. As confirmações de entrega/leitura do WhatsApp atualizam a fila automaticamente.</p>`
            : `<p class="form-hint" style="margin-top:12px">Informe a URL pública para habilitar o webhook de confirmação de entrega.</p>`
        }
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <div class="card-title">📱 Conexão do WhatsApp</div>
        <span class="status-badge status-${esc(status)}">${esc(STATUS_LABELS[status] || status)}</span>
      </div>
      <div class="card-body">
        <div class="form-group"><label class="form-label" for="wa-connect-method">Método de conexão</label><select class="form-input" id="wa-connect-method"><option value="qr" ${connectionMethod==='qr'?'selected':''}>QR Code</option><option value="number" ${connectionMethod==='number'?'selected':''}>Número de telefone (código de pareamento)</option></select></div>
        <div class="form-group" id="wa-pair-number-wrap" ${connectionMethod==='number'?'':'hidden'}><label class="form-label" for="wa-pair-number">Número do WhatsApp que será conectado</label><input class="form-input" type="tel" inputmode="tel" id="wa-pair-number" autocomplete="off" placeholder="55 + DDD + número" value="${esc(pairingNumber)}"><p class="form-hint">Não é o número do destinatário. Informe o número remetente com DDI.</p></div>
        <div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:16px">
          <button class="btn btn-accent" id="wa-connect">${connectionMethod==='number'?'Gerar código de conexão':'Conectar por QR Code'}</button>
          <button class="btn btn-blue" id="wa-reconnect">${connectionMethod==='number'?'Gerar novo código':'Renovar QR / Reconectar'}</button>
          <button class="btn btn-outline" id="wa-restart">Reiniciar instância</button>
          <button class="btn btn-danger" id="wa-disconnect">Desconectar</button>
        </div>

        ${
          waitingPairing
            ? `<div style="border:1px solid var(--green-500);border-radius:12px;padding:16px"><h4>Código de pareamento</h4><p style="font-size:1.8rem;font-weight:700;letter-spacing:3px;overflow-wrap:anywhere">${esc(pairingCode.slice(0,4)+'-'+pairingCode.slice(4))}</p><button type="button" class="btn btn-outline btn-sm" id="wa-copy-pair">Copiar código</button><ol style="padding-left:20px;line-height:1.8"><li>Abra o WhatsApp do número informado.</li><li>Entre em Aparelhos conectados → Conectar um aparelho.</li><li>Escolha conectar com número de telefone.</li><li>Digite o código acima.</li></ol><p class="form-hint">Não compartilhe este código. Se expirar, solicite outro. A conexão será verificada automaticamente.</p></div>`
            : waitingQr
            ? `<div data-wa-qr style="display:flex;gap:20px;flex-wrap:wrap;align-items:center">
                <div style="border:2px solid var(--green-500);border-radius:14px;padding:12px;background:#fff">
                  ${renderQrImage(cfg)}
                </div>
                <div style="flex:1;min-width:240px">
                  <h4 style="font-size:1rem;color:var(--navy-900);margin-bottom:6px">Leia o QR Code no WhatsApp</h4>
                  <ol style="font-size:0.88rem;color:var(--text-muted);padding-left:18px;line-height:1.9">
                    <li>Abra o WhatsApp no celular do número que será conectado</li>
                    <li>Toque em <strong>Dispositivos conectados</strong></li>
                    <li>Toque em <strong>Conectar dispositivo</strong></li>
                    <li>Aponte a câmera para este QR Code</li>
                  </ol>
                  <p class="form-hint" style="margin-top:10px">Este QR foi gerado pela Evolution API e expira em cerca de 40 segundos. A renovação é automática; se demorar, use “Renovar QR”.</p>
                  <p class="form-hint">QR atualizado em: ${esc(cfg.whatsapp_qr_updated_at ? dateTimeBR(cfg.whatsapp_qr_updated_at) : '—')}</p>
                </div>
              </div>`
            : isConnected
              ? `<div style="background:var(--green-50);border:1px solid var(--green-500);border-radius:12px;padding:16px">
                  <strong style="color:var(--green-600)">✅ WhatsApp conectado</strong>
                  <p class="form-hint" style="margin-top:4px">Número: ${esc(cfg.whatsapp_connected_number || '—')}. As notificações de novas entregas são enviadas imediatamente.</p>
                </div>`
              : `<div style="background:#fffbeb;border:1px solid var(--status-pending-border);border-radius:12px;padding:16px">
                  <strong style="color:#b45309">⚠️ ${
                    status === 'NAO_CONFIGURADO'
                      ? 'Evolution API não configurada'
                      : 'WhatsApp desconectado'
                  }</strong>
                  <p class="form-hint" style="margin-top:4px">${
                    status === 'NAO_CONFIGURADO'
                      ? 'Preencha a URL e a API Key da Evolution API e clique em “Conectar WhatsApp” para gerar o QR Code real.'
                      : 'As solicitações de entrega não são perdidas: ficam na fila persistente e são reenviadas automaticamente após a reconexão.'
                  }</p>
                </div>`
        }
      </div>
    </div>

    <div class="card">
      <div class="card-header"><div class="card-title">🔔 Notificações Push (VAPID)</div></div>
      <div class="card-body">
        <div class="form-grid">
          <div class="form-group">
            <label class="form-label">Estado do serviço</label>
            <div style="display:flex;gap:8px;align-items:center;margin-top:6px">
              <span class="status-badge status-${pushData.enabled ? 'CONECTADO' : 'DESCONECTADO'}">${pushData.enabled ? 'Ativo' : 'Desativado'}</span>
              <button class="btn btn-outline btn-sm" id="push-toggle">${pushData.enabled ? 'Desativar' : 'Ativar'}</button>
            </div>
            <span class="form-hint">As chaves VAPID são geradas e guardadas no servidor; a chave privada nunca é enviada ao navegador.</span>
          </div>
          <div class="form-group">
            <label class="form-label">Este dispositivo</label>
            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px">
              <button class="btn btn-accent btn-sm" id="push-enable">🔔 Ativar notificações aqui</button>
              <button class="btn btn-outline btn-sm" id="push-disable">Desativar neste aparelho</button>
              <button class="btn btn-outline btn-sm" id="push-test">Enviar teste</button>
            </div>
            <span class="form-hint">${(pushData.my_devices || []).length} dispositivo(s) registrado(s) para este usuário.</span>
          </div>
        </div>
        <div id="push-history" style="margin-top:14px"></div>
      </div>
    </div>

    <div class="card">
      <div class="card-header"><div class="card-title">✏️ Modelo da mensagem de nova entrega</div></div>
      <div class="card-body">
        <div class="form-group">
          <textarea class="form-textarea" id="wa-template" rows="12" style="font-family:ui-monospace,Menlo,monospace;font-size:0.86rem">${esc(
            cfg.whatsapp_message_template || ''
          )}</textarea>
          <span class="form-hint">Variáveis disponíveis (clique para inserir):</span>
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">
            ${(data.available_variables || [])
              .map(
                (v) =>
                  `<button class="btn btn-outline btn-sm" data-var="${esc(v)}" style="font-family:monospace">${esc(v)}</button>`
              )
              .join('')}
          </div>
        </div>
        <button class="btn btn-accent" style="margin-top:14px" id="wa-template-save">💾 Salvar modelo</button>
        <p class="form-hint" style="margin-top:10px">
          Não inclua informações sobre medicamentos, prescrições ou tratamentos (LGPD).
          Para contratos mensais, {{valor_entrega}} é substituído automaticamente por “Inclusa na mensalidade”.
        </p>
      </div>
    </div>

    <div class="card">
      <div class="card-header"><div class="card-title">📤 Fila persistente de notificações</div></div>
      <div class="card-body table-responsive">
        ${
          queue.length
            ? `<table class="data-table"><thead><tr><th>Tipo</th><th>Destinatário</th><th>Status</th><th>Tentativas</th><th>Mensagem</th><th>Criada</th><th>Erro</th><th></th></tr></thead>
              <tbody>${queue
                .map(
                  (q) => `<tr><td>${esc(q.notification_type)}</td><td>${esc(q.recipient_number || '—')}</td>
                  <td>${esc(QUEUE_LABELS[q.status] || q.status)}</td><td>${q.attempts}/${q.max_attempts}</td>
                  <td><small>${esc(String(q.message_body).slice(0, 90))}${String(q.message_body).length > 90 ? '…' : ''}</small></td>
                  <td>${esc(dateTimeBR(q.created_at))}</td><td><small style="color:#b91c1c">${esc(q.last_error || '')}</small></td>
                  <td>${
                    q.notification_type==='BOAS_VINDAS_CLIENTE' ? (['PENDING','FAILED'].includes(q.status)&&q.last_error!=='Cadastro excluído' ? `<button class="btn btn-outline btn-sm" data-review-welcome data-retry="${q.id}">Reenviar</button>` : '—') : ['PENDING', 'FAILED', 'SENT'].includes(q.status)
                      ? `<button class="btn btn-outline btn-sm" data-retry="${q.id}">Reenviar</button>`
                      : '—'
                  }</td></tr>`
                )
                .join('')}</tbody></table>`
            : emptyState('Fila vazia.')
        }
      </div>
    </div>

    <div class="card">
      <div class="card-header"><div class="card-title">📋 Histórico de mensagens e erros</div></div>
      <div class="card-body table-responsive">
        ${
          logs.length
            ? `<table class="data-table"><thead><tr><th>Data</th><th>Tipo</th><th>Destinatário</th><th>Status</th><th>Erro</th></tr></thead>
              <tbody>${logs
                .map(
                  (l) => `<tr><td>${esc(dateTimeBR(l.created_at))}</td><td>${esc(l.notification_type)}</td>
                  <td>${esc(l.recipient_number)}</td><td>${esc(QUEUE_LABELS[l.status] || l.status)}</td>
                  <td><small style="color:#b91c1c">${esc(l.error_message || '')}</small></td></tr>`
                )
                .join('')}</tbody></table>`
            : emptyState('Nenhuma mensagem processada ainda.')
        }
      </div>
    </div>`;

  const saveConfig = async () => {
    try {
      const body = {
        evolution_api_url: val('wa-url'),
        evolution_instance_name: val('wa-instance'),
        admin_whatsapp_number: val('wa-number'),
        public_base_url: val('wa-public-url'),
        whatsapp_message_template: document.getElementById('wa-template').value
      };
      const key = val('wa-key');
      if (key) body.evolution_api_key = key;
      await api('/api/whatsapp/config', { method: 'PUT', body });
      toast('Configuração do WhatsApp salva.');
      render(root);
    } catch (err) {
      toast(err.message, 'error', 7000);
    }
  };

  document.getElementById('wa-save').onclick = saveConfig;
  document.getElementById('wa-template-save').onclick = saveConfig;

  root.querySelectorAll('[data-var]').forEach((b) => {
    b.onclick = () => {
      const ta = document.getElementById('wa-template');
      const pos = ta.selectionStart || ta.value.length;
      ta.value = ta.value.slice(0, pos) + b.dataset.var + ta.value.slice(pos);
      ta.focus();
      ta.selectionStart = ta.selectionEnd = pos + b.dataset.var.length;
    };
  });

  const callAction = async (path, okMessage, btn, body={}) => {
    if (btn) {
      btn.disabled = true;
      btn.dataset.label = btn.textContent;
      btn.textContent = 'Aguarde...';
    }
    try {
      const res = await api(path, { method: 'POST', body });
      if (res.instructions) toast(res.instructions, 'success', 8000);
      else if (res.message) toast(res.message, 'success', 6000);
      else toast(okMessage);
      await render(root);
    } catch (err) {
      toast(err.message, 'error', 9000);
      if (btn) {
        btn.disabled = false;
        btn.textContent = btn.dataset.label || 'Tentar novamente';
      }
    }
  };

  const methodInput=document.getElementById('wa-connect-method'),numberInput=document.getElementById('wa-pair-number');
  methodInput.onchange=()=>{connectionMethod=methodInput.value;const qr=root.querySelector('[data-wa-qr]');if(qr)qr.style.display=connectionMethod==='number'?'none':'flex';document.getElementById('wa-pair-number-wrap').hidden=connectionMethod!=='number';document.getElementById('wa-connect').textContent=connectionMethod==='number'?'Gerar código de conexão':'Conectar por QR Code';document.getElementById('wa-reconnect').textContent=connectionMethod==='number'?'Gerar novo código':'Renovar QR / Reconectar';};
  numberInput.oninput=()=>{pairingNumber=numberInput.value};
  const connect=(path,btn)=>{const method=methodInput.value,number=numberInput.value.replace(/[\s()+-]/g,'');if(method==='number'&&!/^[1-9]\d{9,14}$/.test(number)){toast('Informe o número completo com DDI e DDD.','error');numberInput.focus();return;}clearTimers();return callAction(path,'Conexão solicitada.',btn,{method,number:method==='number'?number:''});};
  document.getElementById('wa-connect').onclick=e=>connect('/api/whatsapp/connect',e.target);
  document.getElementById('wa-reconnect').onclick=e=>connect('/api/whatsapp/reconnect',e.target);
  const copyPair=document.getElementById('wa-copy-pair');if(copyPair)copyPair.onclick=async()=>{try{await navigator.clipboard.writeText(pairingCode);toast('Código copiado.')}catch{toast('Copie o código exibido manualmente.','error')}};
  document.getElementById('wa-restart').onclick = (e) =>
    callAction('/api/whatsapp/restart', 'Instância reiniciada.', e.target);
  document.getElementById('wa-disconnect').onclick = (e) =>
    callAction('/api/whatsapp/disconnect', 'WhatsApp desconectado.', e.target);
  document.getElementById('wa-queue-process').onclick = (e) =>
    callAction('/api/whatsapp/process-queue', 'Fila processada.', e.target);

  document.getElementById('wa-refresh').onclick = async (e) => {
    const btn = e.target;
    btn.disabled = true;
    try {
      const live = await api('/api/whatsapp/connection-state');
      toast(`Estado real informado pela API: ${STATUS_LABELS[live.status] || live.status}`, 'success', 6000);
      await render(root);
    } catch (err) {
      toast(err.message, 'error', 8000);
      btn.disabled = false;
    }
  };

  document.getElementById('wa-test').onclick = async (e) => {
    const btn = e.target;
    const courierId = Number(val('wa-test-courier'));
    if(!courierId){toast('Selecione o entregador que receberá o teste.','error');return;}
    btn.disabled = true;
    btn.textContent = 'Enviando...';
    try {
      const res = await api('/api/whatsapp/test-send', { method: 'POST', body: {courier_id:courierId} });
      toast(res.ok ? 'Mensagem de teste aceita pela Evolution API.' : 'Envio não confirmado — veja a fila abaixo.', res.ok ? 'success' : 'error', 8000);
      await render(root);
    } catch (err) {
      toast(err.message, 'error', 6500);
      btn.disabled = false;
      btn.textContent = '🧪 Testar envio ao entregador';
    }
  };

  root.querySelectorAll('[data-retry]').forEach((b) => {
    b.onclick = async () => {
      if(b.hasAttribute('data-review-welcome')&&!confirm('Confira a conversa no WhatsApp. Confirma que as boas-vindas ainda não chegaram e deseja reenviar?'))return;
      b.disabled = true;
      try {
        const res = await api(`/api/whatsapp/queue/${b.dataset.retry}/retry`, { method: 'POST', body: {} });
        toast(res.ok ? 'Mensagem aceita pela API.' : 'Falha no reenvio — item mantido na fila.', res.ok ? 'success' : 'error', 7000);
        await render(root);
      } catch (err) {
        toast(err.message, 'error', 7000);
        b.disabled = false;
      }
    };
  });

  // ---------------------------------------------------------------------------
  // PUSH
  // ---------------------------------------------------------------------------
  const push = await import('./push-client.js');

  document.getElementById('push-toggle').onclick = async (e) => {
    const btn = e.target;
    btn.disabled = true;
    try {
      await api('/api/push/toggle', { method: 'PUT', body: { enabled: !pushData.enabled } });
      toast(!pushData.enabled ? 'Push ativado.' : 'Push desativado.', 'success');
      await render(root);
    } catch (err) {
      toast(err.message, 'error', 7000);
      btn.disabled = false;
    }
  };

  document.getElementById('push-enable').onclick = async (e) => {
    const btn = e.target;
    btn.disabled = true;
    try {
      await push.enablePushNotifications();
      toast('Notificações ativadas neste dispositivo.', 'success', 7000);
      await render(root);
    } catch (err) {
      toast(err.message, 'error', 9000);
      btn.disabled = false;
    }
  };

  document.getElementById('push-disable').onclick = async (e) => {
    const btn = e.target;
    btn.disabled = true;
    try {
      await push.disablePushNotifications();
      toast('Notificações desativadas neste dispositivo.', 'success');
      await render(root);
    } catch (err) {
      toast(err.message, 'error', 7000);
      btn.disabled = false;
    }
  };

  document.getElementById('push-test').onclick = async (e) => {
    const btn = e.target;
    btn.disabled = true;
    try {
      const res = await api('/api/push/test', { method: 'POST', body: {} });
      toast(res.ok ? `Push enviado para ${res.sent} dispositivo(s).` : res.note || 'Nenhum dispositivo inscrito.', res.ok ? 'success' : 'error', 8000);
      await loadPushHistory();
    } catch (err) {
      toast(err.message, 'error', 7000);
    } finally {
      btn.disabled = false;
    }
  };

  async function loadPushHistory() {
    const el = document.getElementById('push-history');
    if (!el) return;
    try {
      const hist = await api('/api/push/history');
      const rows = hist.logs || [];
      el.innerHTML = rows.length
        ? `<h4 style="font-size:0.92rem;margin-bottom:8px;color:var(--navy-900)">Histórico de envios push</h4>
           <div class="table-responsive"><table class="data-table"><thead><tr><th>Data</th><th>Tipo</th><th>Dispositivo</th><th>Status</th><th>HTTP</th><th>Erro</th></tr></thead><tbody>
           ${rows
             .map(
               (l) =>
                 `<tr><td>${esc(dateTimeBR(l.created_at))}</td><td>${esc(l.notification_type)}</td>
                  <td>${esc(l.device_label || '—')}</td><td>${esc(l.status)}</td><td>${esc(l.http_status || '—')}</td>
                  <td><small style="color:#b91c1c">${esc(l.error_message || '')}</small></td></tr>`
             )
             .join('')}</tbody></table></div>`
        : `<p class="form-hint">Nenhum envio push registrado ainda.</p>`;
    } catch {
      el.innerHTML = '';
    }
  }
  await loadPushHistory();

  // ---------------------------------------------------------------------------
  // Atualização automática do estado real da conexão e renovação do QR expirado
  // ---------------------------------------------------------------------------
  const qrStartedAt = Date.now();
  statusTimer = setInterval(async () => {
    if(!root.isConnected||!root.querySelector('#wa-connect-method')){clearTimers();return;}
    try {
      const live = await api('/api/whatsapp/connection-state');
      if (live.status === 'CONECTADO') {
        clearTimers();
        toast('WhatsApp conectado com sucesso!', 'success', 7000);
        render(root);
        return;
      }
      if (waitingQr && connectionMethod==='qr' && Date.now() - qrStartedAt > 35000) {
        clearTimers();
        try {
          await api('/api/whatsapp/connect', { method: 'POST', body: {} });
        } catch {
          /* o painel mostrará o erro no próximo carregamento */
        }
        render(root);
      }
    } catch {
      /* rede instável: tenta no próximo ciclo */
    }
  }, 8000);
}
