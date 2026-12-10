// =============================================================================
// CR JORNADA ENTREGAS — ABA ESTABELECIMENTOS (CADASTRO, TARIFAS, USUÁRIOS E PERMISSÕES)
// =============================================================================

import {
  api,
  closeModal,
  confirmDialog,
  dateBR,
  dec,
  emptyState,
  esc,
  field,
  modal,
  money,
  numInput,
  statusBadge,
  toast,
  val,
  checked,
  BILLING_LABELS,
  PAYMENT_LABELS
} from './core.js';
import { createPickerMap } from './maps-ui.js';

export async function render(root) {
  const data = await api('/api/pharmacies');
  const list = (data.pharmacies || []).filter(p=>!p.internal_private_group);

  root.innerHTML = `
    <div class="card">
      <div class="card-header">
        <div class="card-title">🏥 Estabelecimentos cadastradas</div>
        <button class="btn btn-accent btn-sm" id="new-pharmacy">➕ Cadastrar estabelecimento</button>
      </div>
      <div class="card-body">
        <div class="table-responsive">
          ${list.length
            ? `<table class="data-table">
                <thead><tr>
                  <th>Estabelecimento</th><th>Contato</th><th>Modalidade</th><th>Tarifas</th>
                  <th>Contrato</th><th>Usuários</th><th>Entregas</th><th>Situação</th><th>Ações</th>
                </tr></thead>
                <tbody>${list
                  .map(
                    (p) => `<tr>
                      <td><strong>${esc(p.trade_name)}</strong><br>
                        <small style="color:var(--text-light)">${esc(p.document || 'CPF/CNPJ não informado')}</small><br>
                        <small style="color:var(--text-light)">${esc(p.street || '')}${p.address_number ? ', ' + esc(p.address_number) : ''} — ${esc(p.city)}/${esc(p.state)}</small>
                      </td>
                      <td>${esc(p.phone || '—')}<br><small style="color:var(--text-light)">${esc(p.whatsapp || '')}</small></td>
                      <td><span class="status-badge status-ENTREGA_ACEITA">${esc(BILLING_LABELS[p.billing_mode] || p.billing_mode)}</span></td>
                      <td style="font-size:0.82rem">
                        ${p.billing_mode === 'MONTHLY' ? `Mensalidade: <strong>${money(p.monthly_fee)}</strong>` : ''}
                        ${p.billing_mode === 'FIXED_PER_DELIVERY' ? `Por entrega: <strong>${money(p.fixed_delivery_fee)}</strong>` : ''}
                        ${p.billing_mode === 'PER_KM'
                          ? `<strong>${money(p.km_rate)}/km</strong><br>
                             ${Number(p.additional_fee) > 0 ? `Taxa: ${money(p.additional_fee)}<br>` : ''}
                             ${Number(p.min_delivery_fee) > 0 ? `Mínimo: ${money(p.min_delivery_fee)}<br>` : ''}
                             ${Number(p.round_trip) ? 'Ida e volta' : 'Somente ida'}`
                          : ''}
                      </td>
                      <td style="font-size:0.82rem">${esc(p.contract_status || 'ATIVO')}<br>
                        <small style="color:var(--text-light)">Venc. dia ${esc(p.due_day)} · ${esc(p.billing_cycle || 'MENSAL')}</small></td>
                      <td>${p.users_count ?? 0}</td>
                      <td>${p.completed_deliveries_count ?? 0} concluídas<br>
                        <small style="color:var(--text-light)">${p.pending_deliveries_count ?? 0} pendentes</small></td>
                      <td>${p.is_active ? '<span class="status-badge status-ATIVO">ATIVA</span>' : '<span class="status-badge status-CANCELADA">DESATIVADA</span>'}</td>
                      <td>
                        <div style="display:flex;gap:6px;flex-wrap:wrap">
                          <button class="btn btn-outline btn-sm" data-edit="${p.id}">Editar</button>
                          <button class="btn btn-outline btn-sm" data-users="${p.id}">Usuários</button>
                          <button class="btn btn-outline btn-sm" data-history="${p.id}">Histórico</button>
                          <button class="btn ${p.is_active ? 'btn-danger' : 'btn-accent'} btn-sm" data-toggle="${p.id}">
                            ${p.is_active ? 'Desativar' : 'Ativar'}
                          </button>
                        </div>
                      </td>
                    </tr>`
                  )
                  .join('')}</tbody>
              </table>`
            : emptyState('Nenhum estabelecimento cadastrado. Clique em “Cadastrar estabelecimento” para começar.')}
        </div>
      </div>
    </div>`;

  document.getElementById('new-pharmacy').onclick = () => openPharmacyModal(null, root);
  root.querySelectorAll('[data-edit]').forEach((b) => {
    b.onclick = () => openPharmacyModal(list.find((p) => p.id === Number(b.dataset.edit)), root);
  });
  root.querySelectorAll('[data-users]').forEach((b) => {
    b.onclick = () => openUsersModal(list.find((p) => p.id === Number(b.dataset.users)), root);
  });
  root.querySelectorAll('[data-history]').forEach((b) => {
    b.onclick = () => openHistoryModal(Number(b.dataset.history));
  });
  root.querySelectorAll('[data-toggle]').forEach((b) => {
    b.onclick = () => {
      const p = list.find((x) => x.id === Number(b.dataset.toggle));
      confirmDialog(
        p.is_active
          ? `Desativar o estabelecimento ${p.trade_name}? Os usuários perderão acesso imediatamente.`
          : `Ativar o estabelecimento ${p.trade_name}?`,
        async () => {
          try {
            await api(`/api/pharmacies/${p.id}`, { method: 'PUT', body: { is_active: !p.is_active } });
            toast('Situação atualizada.');
            render(root);
          } catch (err) {
            toast(err.message, 'error');
          }
        },
        { danger: p.is_active, title: p.is_active ? 'Desativar estabelecimento' : 'Ativar estabelecimento' }
      );
    };
  });
}

export function openPharmacyModal(pharmacy, root) {
  const isEdit = Boolean(pharmacy);
  const p = pharmacy || {
    billing_mode: 'PER_KM',
    km_rate: 3,
    due_day: 10,
    billing_cycle: 'MENSAL',
    payment_method: 'PIX',
    contract_status: 'ATIVO',
    is_active: 1,
    city: 'Itanhém',
    state: 'BA',
    latitude: -17.1653,
    longitude: -40.3306,
    cost_allocation_mode: 'PROPORCIONAL_KM_COBRADO'
  };

  modal({
    title: isEdit ? `Editar estabelecimento — ${esc(p.trade_name)}` : 'Cadastrar estabelecimento',
    size: 'lg',
    body: `
      <form id="pharm-form">
        <h4 style="margin-bottom:10px;font-size:0.95rem;color:var(--navy-900)">Dados cadastrais</h4>
        <div class="form-grid">
          ${field('Nome comercial *', 'pf-trade', { value: p.trade_name || '', required: true })}
          ${field('Razão social', 'pf-legal', { value: p.legal_name || '' })}
          ${field('CPF ou CNPJ', 'pf-document', { value: p.document || '' })}
          ${field('URL da logomarca', 'pf-logo', { value: p.logo_url || '', hint: 'Link público da imagem' })}
          ${field('Telefone', 'pf-phone', { value: p.phone || '', attrs: 'inputmode="tel"' })}
          ${field('WhatsApp', 'pf-whatsapp', { value: p.whatsapp || '', attrs: 'inputmode="tel"' })}
          ${field('Endereço / Rua', 'pf-street', { value: p.street || '' })}
          ${field('Número', 'pf-number', { value: p.address_number || '' })}
          ${field('Bairro', 'pf-neighborhood', { value: p.neighborhood || '' })}
          ${field('Complemento', 'pf-complement', { value: p.complement || '' })}
          ${field('Ponto de referência', 'pf-reference', { value: p.reference_point || '' })}
          ${field('CEP', 'pf-postal', { value: p.postal_code || '45970-000' })}
          ${field('Cidade', 'pf-city', { value: p.city || 'Itanhém' })}
          ${field('Estado', 'pf-state', { value: p.state || 'BA' })}
          <div class="form-group"><label class="form-label">Estabelecimento ativo</label>
            <label style="display:flex;align-items:center;gap:8px;padding:10px 0">
              <input type="checkbox" id="pf-active" ${p.is_active ? 'checked' : ''} style="width:18px;height:18px" />
              <span style="font-size:0.9rem">Permitir acesso e solicitações</span>
            </label>
          </div>
        </div>

        <h4 style="margin:22px 0 10px;font-size:0.95rem;color:var(--navy-900)">Localização exata no mapa</h4>
        <div class="map-box" id="pf-map" style="margin-bottom:10px"></div>
        <div class="form-grid">
          ${field('Latitude', 'pf-lat', { type: 'num', value: numInput(p.latitude) })}
          ${field('Longitude', 'pf-lng', { type: 'num', value: numInput(p.longitude) })}
        </div>

        <h4 style="margin:22px 0 10px;font-size:0.95rem;color:var(--navy-900)">Modalidade de cobrança</h4>
        <div class="form-grid">
          ${field('Modalidade', 'pf-billing', {
            options: Object.entries(BILLING_LABELS).map(([value, label]) => ({ value, label })),
            value: p.billing_mode
          })}
          <div class="form-group" id="pf-monthly-wrap"><label class="form-label" for="pf-monthly">Valor mensal do contrato (R$)</label>
            <input class="form-input" type="text" inputmode="decimal" id="pf-monthly" value="${esc(numInput(p.monthly_fee))}" data-numeric="1" />
            <span class="form-hint">Entregas ilimitadas — sem cobrança individual</span></div>
          <div class="form-group" id="pf-fixed-wrap"><label class="form-label" for="pf-fixed">Valor fixo por entrega (R$)</label>
            <input class="form-input" type="text" inputmode="decimal" id="pf-fixed" value="${esc(numInput(p.fixed_delivery_fee))}" data-numeric="1" />
            <span class="form-hint">Independente da distância percorrida</span></div>
          <div class="form-group" id="pf-km-wrap"><label class="form-label" for="pf-km">Valor por quilômetro (R$)</label>
            <input class="form-input" type="text" inputmode="decimal" id="pf-km" value="${esc(numInput(p.km_rate))}" data-numeric="1" /></div>
          <div class="form-group" id="pf-min-wrap"><label class="form-label" for="pf-min">Valor mínimo por entrega (R$) — opcional</label>
            <input class="form-input" type="text" inputmode="decimal" id="pf-min" value="${esc(numInput(p.min_delivery_fee))}" data-numeric="1" /></div>
          <div class="form-group" id="pf-add-wrap"><label class="form-label" for="pf-add">Taxa adicional fixa (R$) — opcional</label>
            <input class="form-input" type="text" inputmode="decimal" id="pf-add" value="${esc(numInput(p.additional_fee))}" data-numeric="1" /></div>
          <div class="form-group" id="pf-round-wrap"><label class="form-label">Cobrança de ida e volta</label>
            <label style="display:flex;align-items:center;gap:8px;padding:10px 0">
              <input type="checkbox" id="pf-round" ${Number(p.round_trip) ? 'checked' : ''} style="width:18px;height:18px" />
              <span style="font-size:0.9rem">Calcular ida e volta separadamente pelas ruas</span>
            </label>
          </div>
        </div>

        <h4 style="margin:22px 0 10px;font-size:0.95rem;color:var(--navy-900)">Contrato e vencimento</h4>
        <div class="form-grid">
          ${field('Data de início', 'pf-start', { type: 'date', value: (p.contract_start_date || '').slice(0, 10) })}
          ${field('Dia de vencimento', 'pf-dueday', { type: 'num', value: numInput(p.due_day || 10) })}
          ${field('Periodicidade de cobrança', 'pf-cycle', {
            options: [
              { value: 'DIARIA', label: 'Diária' },
              { value: 'SEMANAL', label: 'Semanal' },
              { value: 'QUINZENAL', label: 'Quinzenal' },
              { value: 'MENSAL', label: 'Mensal' }
            ],
            value: p.billing_cycle || 'MENSAL'
          })}
          ${field('Forma de pagamento', 'pf-paymethod', {
            options: Object.entries(PAYMENT_LABELS).map(([value, label]) => ({ value, label })),
            value: p.payment_method || 'PIX'
          })}
          ${field('Situação do contrato', 'pf-cstatus', {
            options: [
              { value: 'ATIVO', label: 'Ativo' },
              { value: 'SUSPENSO', label: 'Suspenso' },
              { value: 'ENCERRADO', label: 'Encerrado' },
              { value: 'PENDENTE', label: 'Pendente' }
            ],
            value: p.contract_status || 'ATIVO'
          })}
          ${field('Critério de rateio de custos', 'pf-alloc', {
            options: [
              { value: 'PROPORCIONAL_KM_COBRADO', label: 'Proporcional à quilometragem cobrada' },
              { value: 'PROPORCIONAL_ENTREGAS', label: 'Proporcional às entregas concluídas' },
              { value: 'DIRETO', label: 'Custo direto atribuído ao estabelecimento' }
            ],
            value: p.cost_allocation_mode || 'PROPORCIONAL_KM_COBRADO'
          })}
          ${field('Custo direto mensal (R$)', 'pf-directcost', {
            type: 'num',
            value: numInput(p.direct_allocated_cost),
            hint: 'Usado apenas no critério “custo direto”'
          })}
          ${field('Observações contratuais', 'pf-notes', { type: 'textarea', value: p.contract_notes || '', full: true })}
        </div>

        ${isEdit
          ? ''
          : `<h4 style="margin:22px 0 10px;font-size:0.95rem;color:var(--navy-900)">Primeiro usuário do estabelecimento (opcional)</h4>
             <div class="form-grid">
               ${field('Nome do responsável', 'pf-username-name', { value: '' })}
               ${field('Login de acesso', 'pf-username-login', { value: '' })}
               ${field('Senha inicial', 'pf-username-pass', { type: 'password', hint: 'Mínimo de 6 caracteres' })}
               ${field('E-mail', 'pf-username-email', { type: 'email' })}
             </div>`}
      </form>`,
    footer: `<button class="btn btn-outline" id="pf-cancel">Cancelar</button>
             <button class="btn btn-accent" id="pf-save">${isEdit ? 'Salvar alterações' : 'Cadastrar estabelecimento'}</button>`
  });

  const picker = createPickerMap('pf-map', {
    lat: Number(p.latitude),
    lng: Number(p.longitude),
    onPick: (lat, lng) => {
      document.getElementById('pf-lat').value = numInput(lat);
      document.getElementById('pf-lng').value = numInput(lng);
    }
  });

  const toggleBilling = () => {
    const mode = val('pf-billing');
    const show = (id, visible) => {
      const el = document.getElementById(id);
      if (el) el.style.display = visible ? '' : 'none';
    };
    show('pf-monthly-wrap', mode === 'MONTHLY');
    show('pf-fixed-wrap', mode === 'FIXED_PER_DELIVERY');
    show('pf-km-wrap', mode === 'PER_KM');
    show('pf-min-wrap', mode === 'PER_KM');
    show('pf-add-wrap', mode === 'PER_KM');
    show('pf-round-wrap', mode === 'PER_KM');
  };
  document.getElementById('pf-billing').addEventListener('change', toggleBilling);
  toggleBilling();

  document.getElementById('pf-cancel').onclick = closeModal;
  document.getElementById('pf-save').onclick = async () => {
    const btn = document.getElementById('pf-save');
    btn.disabled = true;
    btn.textContent = 'Salvando...';
    const lat = document.getElementById('pf-lat').value;
    const lng = document.getElementById('pf-lng').value;
    const body = {
      trade_name: val('pf-trade'),
      legal_name: val('pf-legal'),
      document: val('pf-document'),
      logo_url: val('pf-logo'),
      phone: val('pf-phone'),
      whatsapp: val('pf-whatsapp'),
      street: val('pf-street'),
      address_number: val('pf-number'),
      neighborhood: val('pf-neighborhood'),
      complement: val('pf-complement'),
      reference_point: val('pf-reference'),
      postal_code: val('pf-postal'),
      city: val('pf-city'),
      state: val('pf-state'),
      is_active: checked('pf-active'),
      latitude: lat,
      longitude: lng,
      billing_mode: val('pf-billing'),
      monthly_fee: val('pf-monthly'),
      fixed_delivery_fee: val('pf-fixed'),
      km_rate: val('pf-km'),
      min_delivery_fee: val('pf-min'),
      additional_fee: val('pf-add'),
      round_trip: checked('pf-round'),
      contract_start_date: val('pf-start'),
      due_day: val('pf-dueday'),
      billing_cycle: val('pf-cycle'),
      payment_method: val('pf-paymethod'),
      contract_status: val('pf-cstatus'),
      cost_allocation_mode: val('pf-alloc'),
      direct_allocated_cost: val('pf-directcost'),
      contract_notes: val('pf-notes')
    };
    if (!isEdit) {
      body.initial_user_name = val('pf-username-name');
      body.initial_username = val('pf-username-login');
      body.initial_password = val('pf-username-pass');
      body.initial_email = val('pf-username-email');
    }
    try {
      if (isEdit) await api(`/api/pharmacies/${p.id}`, { method: 'PUT', body });
      else await api('/api/pharmacies', { method: 'POST', body });
      toast(isEdit ? 'Estabelecimento e tarifas atualizadas.' : 'Estabelecimento cadastrada com sucesso.');
      closeModal();
      render(root);
    } catch (err) {
      toast(err.message, 'error', 6500);
      btn.disabled = false;
      btn.textContent = isEdit ? 'Salvar alterações' : 'Cadastrar estabelecimento';
    }
  };

  if (picker) {
    picker.marker.on('dragend', () => {
      const pos = picker.getPosition();
      document.getElementById('pf-lat').value = numInput(pos.lat);
      document.getElementById('pf-lng').value = numInput(pos.lng);
    });
  }
}

async function openUsersModal(pharmacy, root) {
  const data = await api(`/api/pharmacies/${pharmacy.id}/users`);
  const users = data.users || [];

  const renderUsers = () => {
    document.getElementById('users-list').innerHTML = users.length
      ? `<table class="data-table"><thead><tr><th>Nome</th><th>Login</th><th>E-mail</th><th>Situação</th><th>Último acesso</th><th>Ações</th></tr></thead>
        <tbody>${users
          .map(
            (u) => `<tr>
              <td>${esc(u.name)}</td><td><strong>${esc(u.username)}</strong></td><td>${esc(u.email || '—')}</td>
              <td>${u.is_active ? '<span class="status-badge status-ATIVO">ATIVO</span>' : '<span class="status-badge status-CANCELADA">INATIVO</span>'}</td>
              <td>${esc(u.last_login_at ? dateBR(u.last_login_at) : 'Nunca acessou')}</td>
              <td><button class="btn btn-outline btn-sm" data-edit-user="${u.id}">Editar / senha</button></td>
            </tr>`
          )
          .join('')}</tbody></table>`
      : emptyState('Nenhum usuário cadastrado para esto estabelecimento.');
    document.querySelectorAll('[data-edit-user]').forEach((b) => {
      b.onclick = () => openEditUserModal(pharmacy, users.find((u) => u.id === Number(b.dataset.editUser)), async () => {
        const fresh = await api(`/api/pharmacies/${pharmacy.id}/users`);
        users.length = 0;
        users.push(...(fresh.users || []));
        renderUsers();
      });
    });
  };

  modal({
    title: `Usuários — ${esc(pharmacy.trade_name)}`,
    size: 'lg',
    body: `
      <div id="users-list" style="margin-bottom:18px"></div>
      <h4 style="margin-bottom:10px;font-size:0.95rem;color:var(--navy-900)">Novo usuário</h4>
      <div class="form-grid">
        ${field('Nome', 'nu-name', { value: '' })}
        ${field('Login', 'nu-login', { value: '' })}
        ${field('E-mail', 'nu-email', { type: 'email' })}
        ${field('Senha inicial', 'nu-pass', { type: 'password', hint: 'Mínimo 6 caracteres' })}
      </div>
      <div style="margin-top:12px;display:flex;gap:14px;flex-wrap:wrap">
        <label style="display:flex;align-items:center;gap:6px;font-size:0.86rem"><input type="checkbox" id="nu-p1" checked /> Solicitar entrega</label>
        <label style="display:flex;align-items:center;gap:6px;font-size:0.86rem"><input type="checkbox" id="nu-p2" checked /> Cancelar pendente</label>
        <label style="display:flex;align-items:center;gap:6px;font-size:0.86rem"><input type="checkbox" id="nu-p3" checked /> Editar pendente</label>
        <label style="display:flex;align-items:center;gap:6px;font-size:0.86rem"><input type="checkbox" id="nu-p4" checked /> Ver histórico</label>
        <label style="display:flex;align-items:center;gap:6px;font-size:0.86rem"><input type="checkbox" id="nu-p5" checked /> Ver financeiro</label>
      </div>
      <button class="btn btn-accent" style="margin-top:14px" id="nu-create">➕ Criar usuário</button>`,
    footer: `<button class="btn btn-outline" onclick="document.getElementById('modal-root').innerHTML=''">Fechar</button>`
  });

  renderUsers();

  document.getElementById('nu-create').onclick = async () => {
    try {
      await api(`/api/pharmacies/${pharmacy.id}/users`, {
        method: 'POST',
        body: {
          name: val('nu-name'),
          username: val('nu-login'),
          email: val('nu-email'),
          password: val('nu-pass'),
          permissions: {
            can_request_delivery: checked('nu-p1'),
            can_cancel_pending: checked('nu-p2'),
            can_edit_pending: checked('nu-p3'),
            can_view_history: checked('nu-p4'),
            can_view_financial: checked('nu-p5')
          }
        }
      });
      toast('Usuário criado com sucesso.');
      const fresh = await api(`/api/pharmacies/${pharmacy.id}/users`);
      users.length = 0;
      users.push(...(fresh.users || []));
      renderUsers();
      document.getElementById('nu-name').value = '';
      document.getElementById('nu-login').value = '';
      document.getElementById('nu-pass').value = '';
      document.getElementById('nu-email').value = '';
      if (root) render(root);
    } catch (err) {
      toast(err.message, 'error', 6000);
    }
  };
}

function openEditUserModal(pharmacy, user, onSaved) {
  let perms = {};
  try {
    perms = JSON.parse(user.permissions_json || '{}');
  } catch {
    perms = {};
  }
  modal({
    title: `Editar usuário — ${esc(user.name)}`,
    body: `
      <div class="form-grid">
        ${field('Nome', 'eu-name', { value: user.name })}
        ${field('Login', 'eu-login', { value: user.username })}
        ${field('E-mail', 'eu-email', { type: 'email', value: user.email || '' })}
        ${field('Nova senha (opcional)', 'eu-pass', { type: 'password', hint: 'Deixe em branco para manter' })}
      </div>
      <div style="margin-top:12px;display:flex;gap:14px;flex-wrap:wrap">
        <label style="display:flex;align-items:center;gap:6px;font-size:0.86rem"><input type="checkbox" id="eu-p1" ${perms.can_request_delivery !== false ? 'checked' : ''} /> Solicitar entrega</label>
        <label style="display:flex;align-items:center;gap:6px;font-size:0.86rem"><input type="checkbox" id="eu-p2" ${perms.can_cancel_pending !== false ? 'checked' : ''} /> Cancelar pendente</label>
        <label style="display:flex;align-items:center;gap:6px;font-size:0.86rem"><input type="checkbox" id="eu-p3" ${perms.can_edit_pending !== false ? 'checked' : ''} /> Editar pendente</label>
        <label style="display:flex;align-items:center;gap:6px;font-size:0.86rem"><input type="checkbox" id="eu-p4" ${perms.can_view_history !== false ? 'checked' : ''} /> Ver histórico</label>
        <label style="display:flex;align-items:center;gap:6px;font-size:0.86rem"><input type="checkbox" id="eu-p5" ${perms.can_view_financial !== false ? 'checked' : ''} /> Ver financeiro</label>
        <label style="display:flex;align-items:center;gap:6px;font-size:0.86rem"><input type="checkbox" id="eu-active" ${user.is_active ? 'checked' : ''} /> Usuário ativo</label>
      </div>`,
    footer: `<button class="btn btn-outline" id="eu-cancel">Cancelar</button>
             <button class="btn btn-accent" id="eu-save">Salvar</button>`
  });
  document.getElementById('eu-cancel').onclick = closeModal;
  document.getElementById('eu-save').onclick = async () => {
    try {
      await api(`/api/users/${user.id}`, {
        method: 'PUT',
        body: {
          name: val('eu-name'),
          username: val('eu-login'),
          email: val('eu-email'),
          password: val('eu-pass') || undefined,
          is_active: checked('eu-active'),
          permissions: {
            can_request_delivery: checked('eu-p1'),
            can_cancel_pending: checked('eu-p2'),
            can_edit_pending: checked('eu-p3'),
            can_view_history: checked('eu-p4'),
            can_view_financial: checked('eu-p5')
          }
        }
      });
      toast('Usuário atualizado.');
      closeModal();
      if (onSaved) await onSaved();
    } catch (err) {
      toast(err.message, 'error', 6000);
    }
  };
}

async function openHistoryModal(pharmacyId) {
  try {
    const data = await api(`/api/pharmacies/${pharmacyId}`);
    const p = data.pharmacy;
    const deliveries = data.deliveries || [];
    const payments = data.payments || [];
    const history = data.contract_history || [];
    modal({
      title: `Histórico — ${esc(p.trade_name)}`,
      size: 'lg',
      body: `
        <h4 style="margin-bottom:8px;font-size:0.92rem">Últimas entregas (${deliveries.length})</h4>
        <div class="table-responsive" style="margin-bottom:18px">
          ${deliveries.length
            ? `<table class="data-table"><thead><tr><th>Pedido</th><th>Data</th><th>Cliente</th><th>Distância</th><th>Valor</th><th>Status</th></tr></thead>
              <tbody>${deliveries
                .slice(0, 25)
                .map(
                  (d) => `<tr><td>${esc(d.order_code)}</td><td>${esc(dateBR(d.created_at))}</td><td>${esc(d.customer_name)}</td>
                  <td>${dec(d.billed_distance_km, 2)} km</td><td>${money(d.final_delivery_fee)}</td>
                  <td>${statusBadge(d.status)}</td></tr>`
                )
                .join('')}</tbody></table>`
            : emptyState('Sem entregas registradas.')}
        </div>
        <h4 style="margin-bottom:8px;font-size:0.92rem">Histórico de pagamentos (${payments.length})</h4>
        <div class="table-responsive" style="margin-bottom:18px">
          ${payments.length
            ? `<table class="data-table"><thead><tr><th>Fechamento</th><th>Pagamento</th><th>Valor</th><th>Forma</th></tr></thead>
              <tbody>${payments
                .map(
                  (pay) => `<tr><td>${esc(pay.closing_code)}</td><td>${esc(dateBR(pay.payment_date))}</td>
                  <td>${money(pay.amount)}</td><td>${esc(PAYMENT_LABELS[pay.payment_method] || pay.payment_method)}</td></tr>`
                )
                .join('')}</tbody></table>`
            : emptyState('Nenhum pagamento registrado.')}
        </div>
        <h4 style="margin-bottom:8px;font-size:0.92rem">Histórico de alterações contratuais (${history.length})</h4>
        <div class="table-responsive">
          ${history.length
            ? `<table class="data-table"><thead><tr><th>Data</th><th>Responsável</th><th>Resumo</th></tr></thead>
              <tbody>${history
                .map(
                  (h) => `<tr><td>${esc(dateBR(h.created_at))}</td><td>${esc(h.changed_by_name || '—')}</td>
                  <td><small>${esc(h.change_summary || '')}</small></td></tr>`
                )
                .join('')}</tbody></table>`
            : emptyState('Nenhuma alteração registrada.')}
        </div>`,
      footer: `<button class="btn btn-outline" onclick="document.getElementById('modal-root').innerHTML=''">Fechar</button>`
    });
  } catch (err) {
    toast(err.message, 'error');
  }
}
