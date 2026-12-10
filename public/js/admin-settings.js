// =============================================================================
// CR JORNADA ENTREGAS — ABA CONFIGURAÇÕES (SEGURANÇA, LGPD, BACKUP, PWA)
// =============================================================================

import { api, checked, dateTimeBR, downloadText, emptyState, esc, field, playChime, state, toast, val } from './core.js';
import {enablePushNotifications} from './push-client.js';

export async function render(root) {
  const [audit, settings, push, native] = await Promise.all([
    api('/api/system/audit-logs'),
    api('/api/notifications'),
    api('/api/push/config'),
    api('/api/admin/couriers/native-config')
  ]);

  const nc=native.config, profiles=[['standard','Padrão'],['gentle','Suave'],['strong','Intenso']];
  const profile=(key,label)=>'<div class="form-group"><label class="form-label">'+label+'</label><select class="form-input" data-native="'+key+'">'+profiles.map(([v,l])=>'<option value="'+v+'" '+(nc[key]===v?'selected':'')+'>'+l+'</option>').join('')+'</select></div>';
  const nf=(key,label,type,min,max)=>'<div class="form-group"><label class="form-label">'+label+'</label><input class="form-input" data-native="'+key+'" type="'+type+'" value="'+esc(nc[key])+'" '+(type==='number'?'min="'+min+'" max="'+max+'" step="1"':type==='text'?'maxlength="'+max+'"':'')+'></div>';
  root.innerHTML = `
    <div class="card">
      <div class="card-header"><div class="card-title">📱 Aplicativo do entregador — configuração remota</div></div>
      <div class="card-body">
       <p class="form-hint">Disponível no APK 1.0.5 ou posterior. As alterações chegam com a próxima consulta do aplicativo. Permissões, modo silencioso e Não Perturbe são respeitados.</p>
       <div class="form-grid">${profile('tone','Toque de oferta')}${profile('vibration','Vibração')}${nf('online_color','Bolinha online','color')}${nf('offline_color','Bolinha offline','color')}${nf('bubble_top','Texto superior','text',0,10)}${nf('bubble_bottom','Texto inferior','text',0,10)}${nf('offer_title','Título do alerta','text',0,40)}${nf('gps_capture_seconds','Captura GPS (5–30 s)','number',5,30)}${nf('gps_moving_seconds','Envio em movimento (10–30 s)','number',10,30)}${nf('gps_stopped_seconds','Envio parado (30–60 s)','number',30,60)}</div>
       <button class="btn btn-accent" id="st-native-save">Salvar configuração</button> <button class="btn btn-outline" id="st-native-reset">Restaurar padrão</button>
       <p class="form-hint">Os três perfis de toque são incorporados no APK; não há upload de áudio externo.</p>
      </div>
    </div>
    <div class="card">
      <div class="card-header"><div class="card-title">🔔 Notificações Push (app fechado)</div></div>
      <div class="card-body">
        <p><strong>${push.enabled&&push.has_keys?'Ativado':push.has_keys?'Desativado':'Não configurado'}</strong></p>
        <p class="form-hint">Chaves VAPID: ${push.has_keys?'Configuradas':'Ainda não geradas'} · Meus dispositivos: ${push.my_devices?.length||0}</p>
        <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:12px">
         <button class="btn btn-accent" id="st-real-push-enable">${push.has_keys?(push.enabled?'Desativar serviço Push':'Ativar serviço Push'):'Ativar Push e gerar chaves'}</button>
         <button class="btn btn-outline" id="st-real-push-device" ${push.enabled&&push.has_keys?'':'disabled'}>Ativar neste aparelho</button>
         <button class="btn btn-outline" id="st-real-push-test" ${push.enabled&&push.has_keys?'':'disabled'}>Testar envio real</button>
        </div>
        <p class="form-hint" style="margin-top:10px">Ative o serviço uma única vez. Depois, cada entregador autoriza notificações no próprio celular. No iPhone, abra o app instalado na tela de início.</p>
      </div>
    </div>
    <div class="card">
      <div class="card-header"><div class="card-title">🔔 Notificações internas e som</div></div>
      <div class="card-body">
        <div class="form-grid">
          <div class="form-group"><label class="form-label">Aviso sonoro de nova entrega</label>
            <label style="display:flex;align-items:center;gap:8px;padding:8px 0">
              <input type="checkbox" id="st-sound" ${settings.sound_alerts_enabled ? 'checked' : ''} style="width:18px;height:18px" />
              <span style="font-size:0.9rem">Tocar campainha quando o painel estiver aberto</span>
            </label>
          </div>
          <div class="form-group"><label class="form-label">Notificações push</label>
            <label style="display:flex;align-items:center;gap:8px;padding:8px 0">
              <input type="checkbox" id="st-push" ${settings.push_notifications_enabled ? 'checked' : ''} style="width:18px;height:18px" />
              <span style="font-size:0.9rem">Enviar push do navegador (requer autorização)</span>
            </label>
          </div>
        </div>
        <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:12px">
          <button class="btn btn-accent" id="st-save-notif">💾 Salvar preferências</button>
          <button class="btn btn-outline" id="st-test-sound">🔊 Testar som</button>
          <button class="btn btn-outline" id="st-test-push">📲 Testar push</button>
        </div>
        <div style="background:#eff6ff;border:1px solid #93c5fd;border-radius:10px;padding:12px 14px;margin-top:16px">
          <strong style="font-size:0.9rem;color:#1d4ed8">📱 Instalação no iPhone (iOS/Safari)</strong>
          <ol style="font-size:0.84rem;color:var(--text-muted);padding-left:18px;line-height:1.8;margin-top:4px">
            <li>Abra este sistema no <strong>Safari</strong> do iPhone</li>
            <li>Toque no botão <strong>Compartilhar</strong></li>
            <li>Escolha <strong>Adicionar à Tela de Início</strong></li>
            <li>Abra o app instalado e autorize as notificações</li>
          </ol>
          <button class="btn btn-blue btn-sm" style="margin-top:8px" id="st-install">📲 Instalar aplicativo</button>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-header"><div class="card-title">🔐 Segurança da conta</div></div>
      <div class="card-body">
        <div class="form-grid">
          ${field('Nome', 'st-name', { value: state.user?.name || '' })}
          ${field('Usuário', 'st-username', { value: state.user?.username || '' })}
          ${field('E-mail', 'st-email', { type: 'email', value: state.user?.email || '' })}
          ${field('Nova senha (opcional)', 'st-pass', { type: 'password', hint: 'Mínimo 8 caracteres' })}
        </div>
        <button class="btn btn-accent" style="margin-top:14px" id="st-save-account">💾 Atualizar conta</button>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <div class="card-title">💾 Backup, LGPD e documentos</div>
      </div>
      <div class="card-body">
        <div style="display:flex;gap:10px;flex-wrap:wrap">
          <button class="btn btn-outline" id="st-backup">⬇️ Baixar backup completo (JSON)</button>
          <button class="btn btn-outline" id="st-privacy">📜 Política de Privacidade</button>
          <button class="btn btn-outline" id="st-terms">📃 Termos de Utilização</button>
          <button class="btn btn-danger" id="st-logout">Sair do sistema</button>
        </div>
        <p class="form-hint" style="margin-top:12px">
          O sistema coleta somente os dados necessários para a realização das entregas. Não armazenamos medicamentos,
          diagnósticos ou prescrições. Todas as operações relevantes são registradas em log de auditoria.
        </p>
      </div>
    </div>

    <div class="card">
      <div class="card-header"><div class="card-title">🧾 Registro de atividades (auditoria)</div></div>
      <div class="card-body table-responsive">
        ${audit.audit_logs?.length
          ? `<table class="data-table"><thead><tr><th>Data</th><th>Usuário</th><th>Perfil</th><th>Ação</th><th>Entidade</th><th>IP</th></tr></thead>
            <tbody>${audit.audit_logs
              .slice(0, 40)
              .map(
                (l) => `<tr><td>${esc(dateTimeBR(l.created_at))}</td><td>${esc(l.user_name || '—')}</td>
                <td>${esc(l.role || '—')}</td><td><strong>${esc(l.action)}</strong></td>
                <td>${esc(l.entity_type)} #${esc(l.entity_id || '')}</td><td><small>${esc(l.ip_address || '')}</small></td></tr>`
              )
              .join('')}</tbody></table>`
          : emptyState('Nenhum registro de auditoria.')}
      </div>
    </div>

    <div class="card">
      <div class="card-header"><div class="card-title">💵 Alterações financeiras registradas</div></div>
      <div class="card-body table-responsive">
        ${audit.financial_audit_logs?.length
          ? `<table class="data-table"><thead><tr><th>Data</th><th>Responsável</th><th>Ação</th><th>Entidade</th><th>Valor anterior</th><th>Novo valor</th></tr></thead>
            <tbody>${audit.financial_audit_logs
              .slice(0, 40)
              .map(
                (l) => `<tr><td>${esc(dateTimeBR(l.created_at))}</td><td>${esc(l.user_name || '—')}</td>
                <td><strong>${esc(l.action)}</strong></td><td>${esc(l.entity_type)} #${esc(l.entity_id || '')}</td>
                <td><small>${esc(String(l.previous_value_json || '').slice(0, 60))}</small></td>
                <td><small>${esc(String(l.new_value_json || '').slice(0, 60))}</small></td></tr>`
              )
              .join('')}</tbody></table>`
          : emptyState('Nenhuma alteração financeira registrada.')}
      </div>
    </div>`;

  document.getElementById('st-native-reset').onclick=()=>root.querySelectorAll('[data-native]').forEach(el=>el.value=native.defaults[el.dataset.native]);
  document.getElementById('st-native-save').onclick=async e=>{
   const btn=e.currentTarget,body={};for(const el of root.querySelectorAll('[data-native]')){if(!el.checkValidity()||!el.value.trim()){el.reportValidity();return toast('Confira os campos.','error')}body[el.dataset.native]=el.type==='number'?Number(el.value):el.value;}
   btn.disabled=true;try{await api('/api/admin/couriers/native-config',{method:'PUT',body});toast('Configuração do aplicativo salva.');}catch(err){toast(err.message,'error')}finally{btn.disabled=false}
  };
  document.getElementById('st-real-push-enable').onclick=async e=>{
    const btn=e.currentTarget,enable=!(push.enabled&&push.has_keys);
    if(!enable&&!window.confirm('Desativar as notificações Push para todos os dispositivos?'))return;
    btn.disabled=true;
    try{await api('/api/push/toggle',{method:'PUT',body:{enabled:enable}});toast(enable?'Serviço Push ativado.':'Serviço Push desativado.');await render(root)}
    catch(err){toast(err.message,'error');btn.disabled=false}
  };
  document.getElementById('st-real-push-device').onclick=async e=>{
    const btn=e.currentTarget;btn.disabled=true;
    try{await enablePushNotifications();toast('Notificações ativadas neste aparelho.');await render(root)}
    catch(err){toast(err.message,'error',7000);btn.disabled=false}
  };
  document.getElementById('st-real-push-test').onclick=async e=>{
    const btn=e.currentTarget;btn.disabled=true;
    try{const result=await api('/api/push/test',{method:'POST'});if(!result.ok)throw Error(result.note||'Nenhum dispositivo recebeu o envio.');toast('Envio aceito pelo serviço Push. Confira a notificação no aparelho.')}
    catch(err){toast(err.message,'error',7000)}finally{btn.disabled=false}
  };
  document.getElementById('st-save-notif').onclick = async () => {
    try {
      await api('/api/notifications/settings', {
        method: 'PUT',
        body: { sound_alerts_enabled: checked('st-sound'), push_notifications_enabled: checked('st-push') }
      });
      state.notifications.sound = checked('st-sound');
      state.notifications.push = checked('st-push');
      toast('Preferências de notificação salvas.');
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  document.getElementById('st-test-sound').onclick = () => {
    playChime(2);
    toast('Som de teste executado.');
  };

  document.getElementById('st-test-push').onclick = async () => {
    const { requestPushPermission } = await import('../app.js');
    const granted = await requestPushPermission();
    if (!granted) {
      toast('Permissão de notificações não concedida pelo navegador.', 'error', 6000);
      return;
    }
    try {
      await api('/api/notifications/test', { method: 'POST' });
      if (navigator.serviceWorker) {
        const reg = await navigator.serviceWorker.getRegistration();
        reg?.showNotification('CR Jornada Entregas', {
          body: 'Notificação de teste — o sistema está configurado corretamente.',
          icon: '/icons/icon-192.png'
        });
      }
      toast('Notificação de teste enviada.');
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  document.getElementById('st-install').onclick = async () => {
    const { promptInstall } = await import('../app.js');
    promptInstall();
  };

  document.getElementById('st-save-account').onclick = async () => {
    try {
      await api(`/api/users/${state.user.id}`, {
        method: 'PUT',
        body: {
          name: val('st-name'),
          username: val('st-username'),
          email: val('st-email'),
          password: val('st-pass') || undefined
        }
      });
      state.user.name = val('st-name');
      toast('Conta atualizada com sucesso.');
      render(root);
    } catch (err) {
      toast(err.message, 'error', 6000);
    }
  };

  document.getElementById('st-backup').onclick = async () => {
    try {
      const data = await api('/api/system/backup');
      downloadText(
        `backup-cr-jornada-entregas-${new Date().toISOString().slice(0, 10)}.json`,
        JSON.stringify(data, null, 2),
        'application/json'
      );
      toast('Backup exportado.');
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  document.getElementById('st-privacy').onclick = () => {
    openDoc(
      'Política de Privacidade — LGPD',
      `<p><strong>1. Dados coletados.</strong> Coletamos apenas os dados necessários para a realização da entrega: nome do cliente, telefone, endereço, valor da mercadoria a receber, forma de pagamento e observações operacionais.</p>
       <p><strong>2. Dados não coletados.</strong> Não armazenamos informações sobre medicamentos, diagnósticos, prescrições médicas ou tratamentos de saúde. O sistema bloqueia esses conteúdos nos campos de observação.</p>
       <p><strong>3. Finalidade.</strong> Os dados são utilizados exclusivamente para execução do serviço de entrega, cobrança contratual e emissão de relatórios gerenciais.</p>
       <p><strong>4. Compartilhamento.</strong> Os dados não são vendidos nem compartilhados publicamente. O acesso é restrito à farmácia solicitante e ao administrador do serviço.</p>
       <p><strong>5. Segurança.</strong> Senhas são armazenadas com hash seguro e salt individual; sessões são autenticadas no servidor; acessos são registrados em log de auditoria.</p>
       <p><strong>6. Retenção e exclusão.</strong> Os dados são mantidos pelo período necessário ao cumprimento de obrigações contratuais e legais, podendo ser excluídos mediante solicitação do titular.</p>
       <p><strong>7. Direitos do titular.</strong> O titular pode solicitar confirmação de tratamento, acesso, correção ou eliminação de seus dados, conforme a Lei nº 13.709/2018 (LGPD).</p>`
    );
  };

  document.getElementById('st-terms').onclick = () => {
    openDoc(
      'Termos de Utilização',
      `<p><strong>1. Objeto.</strong> O CR Jornada Entregas é um sistema de gestão de entregas terceirizadas para farmácias, operado pelo proprietário do serviço de entrega.</p>
       <p><strong>2. Acesso.</strong> O acesso é pessoal e intransferível. Cada farmácia visualiza exclusivamente seus próprios dados.</p>
       <p><strong>3. Tarifas.</strong> As tarifas são definidas exclusivamente pelo administrador. A farmácia não pode alterar valores nem informar distâncias livremente.</p>
       <p><strong>4. Distâncias.</strong> As distâncias são calculadas por roteamento em vias urbanas. Distâncias em linha reta não são utilizadas para cobrança. Em caso de indisponibilidade da API de rotas, somente o administrador pode confirmar a distância, com registro em histórico.</p>
       <p><strong>5. Mercadorias.</strong> Os valores de mercadoria recebidos dos clientes pertencem à farmácia e não integram a receita do serviço de entrega.</p>
       <p><strong>6. Pagamentos.</strong> Os fechamentos financeiros seguem a periodicidade contratada, admitindo pagamentos parciais, com controle de saldo devedor.</p>
       <p><strong>7. Responsabilidades.</strong> A farmácia é responsável pela exatidão dos dados informados. O administrador é responsável pela execução da entrega no prazo informado.</p>
       <p><strong>8. Cancelamentos.</strong> Entregas canceladas não geram cobrança automática.</p>`
    );
  };

  document.getElementById('st-logout').onclick = async () => {
    try {
      await api('/api/auth/logout', { method: 'POST' });
    } catch {
      /* ignora */
    }
    localStorage.removeItem('crj_session_token');
    location.reload();
  };
}

function openDoc(title, html) {
  const root = document.getElementById('modal-root');
  root.innerHTML = `
    <div class="modal-backdrop" id="doc-backdrop">
      <div class="modal-content" style="max-width:760px">
        <div class="card-header">
          <div class="card-title">${esc(title)}</div>
          <button class="btn btn-outline btn-sm" id="doc-close">✕ Fechar</button>
        </div>
        <div class="card-body" style="font-size:0.9rem;line-height:1.7;color:var(--text-muted)">${html}</div>
      </div>
    </div>`;
  document.getElementById('doc-close').onclick = () => {
    root.innerHTML = '';
  };
  document.getElementById('doc-backdrop').addEventListener('click', (e) => {
    if (e.target.id === 'doc-backdrop') root.innerHTML = '';
  });
}
