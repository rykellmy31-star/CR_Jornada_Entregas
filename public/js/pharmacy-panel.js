import {getServiceStatus,serviceBanner} from './service-status.js?v=2.4.77';
// =============================================================================
// CR JORNADA ENTREGAS — PAINEL OPERACIONAL DA ESTABELECIMENTO
// Solicitação rápida de entregas, acompanhamento e fechamentos da próprio estabelecimento
// =============================================================================

import {
  api,
  closeModal,
  dateBR,
  dateTimeBR,
  dec,
  emptyState,
  esc,
  field,
  modal,
  money,
  payBadge,
  playChime,
  state,
  statusBadge,
  toast,
  val,
  BILLING_LABELS,
  PAYMENT_LABELS,
  STATUS_LABELS
} from './core.js';
import { mountDeliveryForm } from './delivery-form.js';

const listFilters = { status: '', startDate: '', endDate: '' };

export async function render(root, ctx = {}) {
  const view = ctx.view || 'request';
  if (view === 'request') return renderRequest(root);
  if (view === 'deliveries') return renderDeliveries(root);
  if (view === 'closings') return renderClosings(root);
  return renderSettings(root);
}

async function renderRequest(root) {
  const service=await getServiceStatus();if(!root.isConnected)return;if(service.enabled===false){root.innerHTML='<div class="card"><div class="card-body">'+serviceBanner(service)+'<button id="pharm-service-refresh" class="btn btn-outline">Atualizar disponibilidade</button></div></div>';root.querySelector('#pharm-service-refresh').onclick=()=>renderRequest(root);return;}
  const pharm = state.user?.pharmacy;
  if (!pharm) {
    root.innerHTML = `<div class="card"><div class="card-body">Estabelecimento não identificada. Contate o administrador.</div></div>`;
    return;
  }

  const modalityText =
    pharm.billing_mode === 'MONTHLY'
      ? `Mensalidade fixa — <strong>entrega inclusa na mensalidade</strong> (${money(pharm.monthly_fee)}/mês)`
      : pharm.billing_mode === 'FIXED_PER_DELIVERY'
        ? `Valor fixo por entrega: <strong>${money(pharm.fixed_delivery_fee)}</strong>`
        : `Cobrança por quilômetro: <strong>${money(pharm.km_rate)}/km</strong>${
            Number(pharm.min_delivery_fee) > 0 ? ` · mínimo ${money(pharm.min_delivery_fee)}` : ''
          }${Number(pharm.additional_fee) > 0 ? ` · taxa ${money(pharm.additional_fee)}` : ''}${
            Number(pharm.round_trip) ? ' · ida e volta' : ' · somente ida'
          }`;

  root.innerHTML = `
    <div class="kpi-grid">
      <div class="kpi-card kpi-blue"><div class="kpi-label">Estabelecimento</div><div class="kpi-value" style="font-size:1.05rem">${esc(pharm.trade_name)}</div>
        <div class="kpi-sub">${esc(pharm.street || '')}${pharm.address_number ? ', ' + esc(pharm.address_number) : ''}</div></div>
      <div class="kpi-card"><div class="kpi-label">Modalidade de cobrança</div><div class="kpi-value" style="font-size:1rem">${esc(
        BILLING_LABELS[pharm.billing_mode] || pharm.billing_mode
      )}</div><div class="kpi-sub">${Number(pharm.round_trip) ? 'Ida e volta' : 'Somente ida'}</div></div>
      <div class="kpi-card kpi-green"><div class="kpi-label">Condições contratadas</div>
        <div class="kpi-value" style="font-size:0.92rem;line-height:1.45">${modalityText}</div></div>
    </div>

    <div id="pharmacy-delivery-form"></div>`;

  mountDeliveryForm(document.getElementById('pharmacy-delivery-form'), {
    pharmacy: pharm,
    onCreated: () => {
      setTimeout(() => {
        const { switchTab } = window.__crj || {};
        if (switchTab) switchTab('deliveries');
      }, 900);
    }
  });
}

async function renderDeliveries(root) {
  const data = await api(
    `/api/deliveries?status=${encodeURIComponent(listFilters.status)}&startDate=${listFilters.startDate}&endDate=${listFilters.endDate}`
  );
  const list = data.deliveries || [];

  root.innerHTML = `
    <div class="card">
      <div class="card-header">
        <div class="card-title">📦 Minhas entregas</div>
        <button class="btn btn-outline btn-sm" id="ph-refresh">↻ Atualizar</button>
      </div>
      <div class="card-body">
        <div class="form-grid" style="margin-bottom:16px">
          ${field('Status', 'ph-status', {
            options: [
              { value: '', label: 'Todos os status' },
              ...Object.entries(STATUS_LABELS).map(([value, label]) => ({ value, label }))
            ],
            value: listFilters.status
          })}
          ${field('Data inicial', 'ph-start', { type: 'date', value: listFilters.startDate })}
          ${field('Data final', 'ph-end', { type: 'date', value: listFilters.endDate })}
        </div>

        <div class="table-responsive">
          ${list.length
            ? `<table class="data-table"><thead><tr>
                <th>Pedido</th><th>Cliente</th><th>Endereço</th><th>Distância</th><th>Valor da entrega</th>
                <th>Mercadoria</th><th>Status</th><th>Solicitado por</th><th>Ações</th>
              </tr></thead>
              <tbody>${list
                .map(
                  (d) => `<tr class="${d.status === 'AGUARDANDO_ATENDIMENTO' ? 'row-pending-highlight' : ''}">
                    <td><strong>${esc(d.order_code)}</strong><br><small style="color:var(--text-light)">${esc(dateTimeBR(d.created_at))}</small></td>
                    <td>${esc(d.customer_name)}<br><small style="color:var(--text-light)">${esc(d.customer_phone || '—')}</small></td>
                    <td>${esc(d.street)}, ${esc(d.address_number)}<br><small style="color:var(--text-light)">${esc(d.neighborhood || '')}</small></td>
                    <td>${dec(d.billed_distance_km, 2)} km</td>
                    <td>${d.is_included_in_monthly ? '<span class="status-badge status-ENTREGUE">Entrega inclusa na mensalidade</span>' : `<strong>${money(d.final_delivery_fee)}</strong>`}</td>
                    <td>${money(d.merchandise_value)}<br><small style="color:var(--text-light)">${esc(PAYMENT_LABELS[d.payment_method] || d.payment_method)}</small></td>
                    <td>${statusBadge(d.status)}</td>
                    <td><small>${esc(d.requested_by_name || '—')}</small></td>
                    <td>
                      <div style="display:flex;gap:6px;flex-wrap:wrap">
                        <button class="btn btn-outline btn-sm" data-detail="${d.id}">Detalhes</button>
                        ${d.status === 'AGUARDANDO_ATENDIMENTO'
                          ? `<button class="btn btn-danger btn-sm" data-cancel="${d.id}">Cancelar</button>`
                          : ''}
                      </div>
                    </td>
                  </tr>`
                )
                .join('')}</tbody></table>`
            : emptyState('Nenhuma entrega registrada ainda. Use a aba “Nova entrega” para solicitar.')}
        </div>
        <p class="form-hint" style="margin-top:12px">
          A estabelecimento pode editar ou cancelar solicitações somente enquanto estiverem <strong>aguardando atendimento</strong>.
          Após a aceitação, alterações dependem da autorização do administrador.
        </p>
      </div>
    </div>`;

  ['ph-status', 'ph-start', 'ph-end'].forEach((id) => {
    document.getElementById(id).addEventListener('change', () => {
      listFilters.status = val('ph-status');
      listFilters.startDate = val('ph-start');
      listFilters.endDate = val('ph-end');
      renderDeliveries(root);
    });
  });
  document.getElementById('ph-refresh').onclick = () => renderDeliveries(root);

  root.querySelectorAll('[data-detail]').forEach((b) => {
    b.onclick = () => pharmacyDeliveryDetail(Number(b.dataset.detail), list.find((d) => d.id === Number(b.dataset.detail)), root);
  });
  root.querySelectorAll('[data-cancel]').forEach((b) => {
    b.onclick = () => cancelDelivery(Number(b.dataset.cancel), root);
  });
}

function pharmacyDeliveryDetail(id, summary, root) {
  api(`/api/deliveries/${id}`)
    .then((data) => {
      const d = data.delivery;
      const history = data.status_history || [];
      modal({
        title: `Pedido ${esc(d.order_code)}`,
        size: 'lg',
        body: `
          <div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:14px">
            ${statusBadge(d.status)}
            <span class="status-badge status-ENTREGA_ACEITA">${esc(BILLING_LABELS[d.billing_mode] || d.billing_mode)}</span>
            <span class="status-badge status-${d.is_included_in_monthly ? 'ENTREGUE' : 'PEDIDO_COLETADO'}">
              ${d.is_included_in_monthly ? 'Entrega inclusa na mensalidade' : money(d.final_delivery_fee)}
            </span>
          </div>
          <div class="form-grid">
            <div><div class="kpi-label">Cliente</div><div style="font-weight:700">${esc(d.customer_name)}</div>
              <div class="form-hint">${esc(d.customer_phone || '—')}</div></div>
            <div><div class="kpi-label">Endereço</div><div style="font-weight:700">${esc(d.street)}, ${esc(d.address_number)}</div>
              <div class="form-hint">${esc(d.neighborhood || '')} — ${esc(d.city)}/${esc(d.state)}</div></div>
            <div><div class="kpi-label">Distância / tempo</div><div style="font-weight:700">${dec(d.billed_distance_km, 2)} km</div>
              <div class="form-hint">${dec(d.estimated_duration_minutes, 0)} min</div></div>
            <div><div class="kpi-label">Mercadoria a receber</div><div style="font-weight:700">${money(d.merchandise_value)}</div>
              <div class="form-hint">${esc(PAYMENT_LABELS[d.payment_method] || d.payment_method)}${
                Number(d.change_needed) > 0 ? ` · troco ${money(d.change_needed)}` : ''
              }</div></div>
            <div><div class="kpi-label">Valor do serviço</div><div style="font-weight:700">${
              d.is_included_in_monthly ? 'Inclusa na mensalidade' : money(d.final_delivery_fee)
            }</div><div class="form-hint">tarifa ${money(d.applied_rate)}</div></div>
            <div><div class="kpi-label">Solicitado por</div><div style="font-weight:700">${esc(d.requested_by_name || '—')}</div>
              <div class="form-hint">${esc(dateTimeBR(d.created_at))}</div></div>
          </div>
          ${d.notes ? `<p style="margin-top:12px"><strong>Observações:</strong> ${esc(d.notes)}</p>` : ''}
          <div class="card" style="margin-top:14px">
            <div class="card-header"><div class="card-title">Histórico</div></div>
            <div class="card-body">
              ${history.length
                ? `<table class="data-table"><thead><tr><th>Status</th><th>Data/Hora</th><th>Observação</th></tr></thead>
                  <tbody>${history
                    .map(
                      (h) => `<tr><td>${statusBadge(h.new_status)}</td><td>${esc(dateTimeBR(h.created_at))}</td>
                      <td><small>${esc(h.notes || '')}</small></td></tr>`
                    )
                    .join('')}</tbody></table>`
                : emptyState('Sem histórico.')}
            </div>
          </div>`,
        footer: `<button class="btn btn-outline" onclick="document.getElementById('modal-root').innerHTML=''">Fechar</button>`
      });
    })
    .catch((err) => toast(err.message, 'error'));
}

function cancelDelivery(id, root) {
  modal({
    title: 'Cancelar solicitação',
    body: `${field('Motivo do cancelamento', 'pc-reason', { type: 'textarea', full: true })}`,
    footer: `<button class="btn btn-outline" id="pc-no">Voltar</button>
             <button class="btn btn-danger" id="pc-yes">Confirmar cancelamento</button>`
  });
  document.getElementById('pc-no').onclick = closeModal;
  document.getElementById('pc-yes').onclick = async () => {
    try {
      await api(`/api/deliveries/${id}/status`, {
        method: 'PATCH',
        body: { status: 'CANCELADA', cancel_reason: val('pc-reason') }
      });
      toast('Solicitação cancelada.');
      closeModal();
      renderDeliveries(root);
    } catch (err) {
      toast(err.message, 'error', 6500);
    }
  };
}

async function renderClosings(root) {
  const data = await api('/api/closings');
  const closings = data.closings || [];
  const pending = closings.reduce((a, c) => a + (Number(c.balance_due) || 0), 0);
  const paid = closings.reduce((a, c) => a + (Number(c.amount_paid) || 0), 0);

  root.innerHTML = `
    <div class="kpi-grid">
      <div class="kpi-card kpi-green"><div class="kpi-label">Total pago</div><div class="kpi-value">${money(paid)}</div></div>
      <div class="kpi-card kpi-yellow"><div class="kpi-label">Saldo pendente</div><div class="kpi-value">${money(pending)}</div></div>
      <div class="kpi-card"><div class="kpi-label">Fechamentos</div><div class="kpi-value">${closings.length}</div></div>
      <div class="kpi-card"><div class="kpi-label">Entregas faturadas</div>
        <div class="kpi-value">${closings.reduce((a, c) => a + (Number(c.completed_deliveries_count) || 0), 0)}</div></div>
    </div>

    <div class="card">
      <div class="card-header"><div class="card-title">🧾 Meus fechamentos financeiros</div></div>
      <div class="card-body table-responsive">
        ${closings.length
          ? `<table class="data-table"><thead><tr><th>Código</th><th>Período</th><th>Modalidade</th><th>Entregas</th>
              <th>Km</th><th>Valor</th><th>Pago</th><th>Saldo</th><th>Vencimento</th><th>Situação</th></tr></thead>
            <tbody>${closings
              .map(
                (c) => `<tr><td><strong>${esc(c.closing_code)}</strong></td>
                  <td>${esc(dateBR(c.period_start))} — ${esc(dateBR(c.period_end))}</td>
                  <td><small>${esc(BILLING_LABELS[c.billing_mode] || c.billing_mode)}</small></td>
                  <td>${c.completed_deliveries_count}</td><td>${dec(c.total_distance_km, 1)} km</td>
                  <td><strong>${money(c.total_amount)}</strong></td><td>${money(c.amount_paid)}</td>
                  <td>${money(c.balance_due)}</td><td>${esc(dateBR(c.due_date))}</td><td>${payBadge(c.status)}</td></tr>
                  ${c.payments?.length
                    ? `<tr><td colspan="10" style="background:#f8fafc;font-size:0.8rem;padding:6px 14px">
                        Pagamentos: ${c.payments
                          .map((p) => `${esc(dateBR(p.payment_date))} — ${money(p.amount)}`)
                          .join(' · ')}</td></tr>`
                    : ''}`
              )
              .join('')}</tbody></table>`
          : emptyState('Nenhum fechamento disponível ainda.')}
        <p class="form-hint" style="margin-top:12px">
          Os valores de mercadoria recebidos dos clientes não fazem parte da fatura do serviço de entrega.
        </p>
      </div>
    </div>`;
}

async function renderSettings(root) {
  const pharm = state.user?.pharmacy || {};
  root.innerHTML = `
    <div class="card">
      <div class="card-header"><div class="card-title">🏥 Dados do estabelecimento</div></div>
      <div class="card-body">
        <div class="form-grid">
          <div><div class="kpi-label">Nome comercial</div><div style="font-weight:700">${esc(pharm.trade_name || '—')}</div></div>
          <div><div class="kpi-label">CNPJ / CPF</div><div style="font-weight:700">${esc(pharm.document || '—')}</div></div>
          <div><div class="kpi-label">Telefone</div><div style="font-weight:700">${esc(pharm.phone || '—')}</div></div>
          <div><div class="kpi-label">Endereço</div><div style="font-weight:700">${esc(pharm.street || '—')}, ${esc(pharm.address_number || '')}</div></div>
          <div><div class="kpi-label">Cidade / UF</div><div style="font-weight:700">${esc(pharm.city || '—')}/${esc(pharm.state || '')}</div></div>
          <div><div class="kpi-label">Modalidade</div><div style="font-weight:700">${esc(BILLING_LABELS[pharm.billing_mode] || '—')}</div></div>
          <div><div class="kpi-label">Vencimento</div><div style="font-weight:700">Dia ${esc(pharm.due_day || '—')}</div></div>
          <div><div class="kpi-label">Usuário logado</div><div style="font-weight:700">${esc(state.user?.name || '')}</div></div>
        </div>
        <p class="form-hint" style="margin-top:14px">
          Alterações cadastrais e de tarifas são realizadas exclusivamente pelo administrador do serviço.
          Solicite ao proprietário caso precise atualizar algum dado.
        </p>
      </div>
    </div>

    <div class="card">
      <div class="card-header"><div class="card-title">🔔 Notificações e alertas</div></div>
      <div class="card-body">
        <div style="display:flex;gap:10px;flex-wrap:wrap">
          <button class="btn btn-outline" id="phph-test-sound">🔊 Testar aviso sonoro</button>
          <button class="btn btn-outline" id="phph-test-push">📲 Ativar notificações push</button>
        </div>
        <div style="background:#eff6ff;border:1px solid #93c5fd;border-radius:10px;padding:12px 14px;margin-top:14px">
          <strong style="font-size:0.9rem;color:#1d4ed8">📱 Instalar no iPhone</strong>
          <p class="form-hint" style="margin-top:4px">
            No Safari do iPhone: toque em Compartilhar → “Adicionar à Tela de Início”. Abra o app instalado e autorize as notificações.
          </p>
          <button class="btn btn-blue btn-sm" style="margin-top:8px" id="phph-install">📲 Instalar aplicativo</button>
        </div>
      </div>
    </div>`;

  document.getElementById('phph-test-sound').onclick = () => {
    playChime(2);
    toast('Som de teste executado.');
  };
  document.getElementById('phph-test-push').onclick = async () => {
    const { requestPushPermission } = await import('../app.js');
    const granted = await requestPushPermission();
    if (granted) toast('Notificações push autorizadas.');
    else toast('Permissão não concedida pelo navegador.', 'error');
  };
  document.getElementById('phph-install').onclick = async () => {
    const { promptInstall } = await import('../app.js');
    promptInstall();
  };
}
