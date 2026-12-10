// =============================================================================
// CR JORNADA ENTREGAS — ABA CONTRATOS (TARIFAS, VENCIMENTOS E HISTÓRICO)
// =============================================================================

import {
  api,
  dateBR,
  dateTimeBR,
  emptyState,
  esc,
  money,
  numInput,
  toast,
  BILLING_LABELS,
  PAYMENT_LABELS
} from './core.js';
import { openPharmacyModal } from './admin-pharmacies.js';

export async function render(root) {
  const data = await api('/api/contracts');
  const contracts = data.contracts || [];
  const history = data.history || [];
  const nearDue = contracts.filter((c) => c.near_due_alert && c.contract_status === 'ATIVO');

  root.innerHTML = `
    ${nearDue.length
      ? `<div class="card" style="border-left:4px solid var(--status-pending-border);background:#fffbeb">
          <div class="card-body" style="padding:14px 18px">
            <strong style="color:#b45309">⚠️ ${nearDue.length} contrato(s) próximo(s) do vencimento</strong>
            <p class="form-hint" style="margin-top:4px">${nearDue
              .map((c) => `${esc(c.trade_name)} (dia ${esc(c.due_day)})`)
              .join(' · ')}</p>
          </div>
        </div>`
      : ''}

    <div class="card">
      <div class="card-header">
        <div class="card-title">📄 Contratos por farmácia</div>
        <span class="status-badge status-ENTREGA_ACEITA">${contracts.length} contratos cadastrados</span>
      </div>
      <div class="card-body table-responsive">
        ${contracts.length
          ? `<table class="data-table">
              <thead><tr>
                <th>Farmácia</th><th>Modalidade</th><th>Valores e tarifas</th><th>Início</th>
                <th>Vencimento</th><th>Ciclo</th><th>Forma</th><th>Situação</th><th>Ações</th>
              </tr></thead>
              <tbody>${contracts
                .map(
                  (c) => `<tr>
                    <td><strong>${esc(c.trade_name)}</strong><br><small style="color:var(--text-light)">${esc(c.document || '')}</small></td>
                    <td><span class="status-badge status-ENTREGA_ACEITA">${esc(BILLING_LABELS[c.billing_mode] || c.billing_mode)}</span></td>
                    <td style="font-size:0.82rem">
                      ${c.billing_mode === 'MONTHLY' ? `Mensalidade: <strong>${money(c.monthly_fee)}</strong>` : ''}
                      ${c.billing_mode === 'FIXED_PER_DELIVERY' ? `Por entrega: <strong>${money(c.fixed_delivery_fee)}</strong>` : ''}
                      ${c.billing_mode === 'PER_KM'
                        ? `<strong>${money(c.km_rate)}/km</strong>${Number(c.round_trip) ? ' (ida e volta)' : ' (ida)'}
                           ${Number(c.min_delivery_fee) ? `<br>Mínimo: ${money(c.min_delivery_fee)}` : ''}
                           ${Number(c.additional_fee) ? `<br>Taxa: ${money(c.additional_fee)}` : ''}`
                        : ''}
                    </td>
                    <td>${esc(dateBR(c.contract_start_date))}</td>
                    <td>Dia ${esc(c.due_day)}<br>
                      <small style="color:${c.near_due_alert ? '#b45309' : 'var(--text-light)'};font-weight:${c.near_due_alert ? '700' : '400'}">
                        ${c.days_until_due !== undefined ? `em ${c.days_until_due} dia(s)` : ''}
                      </small></td>
                    <td>${esc(c.billing_cycle || 'MENSAL')}</td>
                    <td>${esc(PAYMENT_LABELS[c.payment_method] || c.payment_method || '—')}</td>
                    <td>${esc(c.contract_status || 'ATIVO')}</td>
                    <td>
                      <div style="display:flex;gap:6px;flex-wrap:wrap">
                        <button class="btn btn-outline btn-sm" data-edit="${c.id}">Editar contrato</button>
                        <button class="btn btn-outline btn-sm" data-detail="${c.id}">Detalhes</button>
                      </div>
                    </td>
                  </tr>`
                )
                .join('')}</tbody>
            </table>`
          : emptyState('Nenhum contrato cadastrado. Cadastre uma farmácia para gerar o contrato inicial.')}
        <p class="form-hint" style="margin-top:12px">
          Alterações contratuais nunca modificam cobranças e entregas já realizadas — cada entrega mantém a tarifa congelada no momento da solicitação.
        </p>
      </div>
    </div>

    <div class="card">
      <div class="card-header"><div class="card-title">🕐 Histórico de alterações contratuais</div></div>
      <div class="card-body table-responsive">
        ${history.length
          ? `<table class="data-table">
              <thead><tr><th>Data</th><th>Farmácia</th><th>Responsável</th><th>Resumo da alteração</th></tr></thead>
              <tbody>${history
                .map(
                  (h) => `<tr><td>${esc(dateTimeBR(h.created_at))}</td><td>${esc(h.pharmacy_name || '—')}</td>
                  <td>${esc(h.changed_by_name || 'Sistema')}</td><td><small>${esc(h.change_summary || '')}</small></td></tr>`
                )
                .join('')}</tbody></table>`
          : emptyState('Nenhuma alteração contratual registrada.')}
      </div>
    </div>`;

  root.querySelectorAll('[data-edit]').forEach((b) => {
    b.onclick = () => {
      const c = contracts.find((x) => x.id === Number(b.dataset.edit));
      openPharmacyModal(c, root);
    };
  });
  root.querySelectorAll('[data-detail]').forEach((b) => {
    b.onclick = () => {
      const c = contracts.find((x) => x.id === Number(b.dataset.detail));
      toast(
        `${c.trade_name} — ${BILLING_LABELS[c.billing_mode]}: ${
          c.billing_mode === 'MONTHLY'
            ? money(c.monthly_fee) + '/mês'
            : c.billing_mode === 'FIXED_PER_DELIVERY'
              ? money(c.fixed_delivery_fee) + '/entrega'
              : money(c.km_rate) + '/km'
        } · Observações: ${c.contract_notes || 'sem observações'}`,
        'success',
        9000
      );
    };
  });
}
