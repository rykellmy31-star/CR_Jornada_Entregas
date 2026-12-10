// =============================================================================
// CR JORNADA ENTREGAS — ABA FECHAMENTO FINANCEIRO POR FARMÁCIA
// =============================================================================

import {
  api,
  closeModal,
  dateBR,
  dateTimeBR,
  dec,
  downloadText,
  downloadFromServer,
  emptyState,
  esc,
  field,
  modal,
  money,
  numInput,
  payBadge,
  printBrandedPdf,
  toast,
  val,
  BILLING_LABELS,
  PAYMENT_LABELS
} from './core.js';

const f = { pharmacyId: '' };

export async function render(root) {
  const [data, pharmData] = await Promise.all([api(`/api/closings?pharmacyId=${f.pharmacyId}`), api('/api/pharmacies')]);
  const closings = data.closings || [];
  const pharmacies = pharmData.pharmacies || [];
  const totalPending = closings.reduce((a, c) => a + (Number(c.balance_due) || 0), 0);
  const totalPaid = closings.reduce((a, c) => a + (Number(c.amount_paid) || 0), 0);

  root.innerHTML = `
    <div class="kpi-grid">
      <div class="kpi-card kpi-blue"><div class="kpi-label">Fechamentos gerados</div><div class="kpi-value">${closings.length}</div></div>
      <div class="kpi-card kpi-green"><div class="kpi-label">Total recebido</div><div class="kpi-value">${money(totalPaid)}</div></div>
      <div class="kpi-card kpi-yellow"><div class="kpi-label">Saldo pendente</div><div class="kpi-value">${money(totalPending)}</div></div>
      <div class="kpi-card"><div class="kpi-label">Fechamentos pagos</div><div class="kpi-value">${closings.filter((c) => c.status === 'PAGO').length}</div></div>
    </div>

    <div class="card">
      <div class="card-header">
        <div class="card-title">🧾 Gerar novo fechamento</div>
      </div>
      <div class="card-body">
        <div class="form-grid">
          ${field('Farmácia *', 'cl-pharmacy', {
            options: [{ value: '', label: 'Selecione a farmácia' }, ...pharmacies.map((p) => ({ value: p.id, label: `${p.trade_name} — ${BILLING_LABELS[p.billing_mode]}` }))]
          })}
          ${field('Data inicial *', 'cl-start', { type: 'date' })}
          ${field('Data final *', 'cl-end', { type: 'date' })}
          ${field('Vencimento (opcional)', 'cl-due', { type: 'date', hint: 'Padrão: dia de vencimento do contrato' })}
        </div>
        <button class="btn btn-accent" style="margin-top:14px" id="cl-generate">Gerar fechamento</button>
        <p class="form-hint" style="margin-top:10px">
          Cada entrega entra em um único fechamento. Entregas canceladas não geram cobrança.
          Para mensalidade fixa, o valor do fechamento é a mensalidade contratada do ciclo.
        </p>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <div class="card-title">Histórico de fechamentos</div>
        <div style="display:flex;gap:8px;align-items:center">
          <select class="form-select" id="cl-filter" style="min-width:210px">
            <option value="">Todas as farmácias</option>
            ${pharmacies.map((p) => `<option value="${p.id}" ${String(p.id) === String(f.pharmacyId) ? 'selected' : ''}>${esc(p.trade_name)}</option>`).join('')}
          </select>
        </div>
      </div>
      <div class="card-body table-responsive">
        ${closings.length
          ? `<table class="data-table">
              <thead><tr><th>Código</th><th>Farmácia</th><th>Modalidade</th><th>Período</th><th>Entregas</th>
              <th>Km total</th><th>Valor</th><th>Recebido</th><th>Saldo</th><th>Vencimento</th><th>Situação</th><th>Ações</th></tr></thead>
              <tbody>${closings
                .map(
                  (c) => `<tr>
                    <td><strong>${esc(c.closing_code)}</strong><br><small style="color:var(--text-light)">${esc(dateTimeBR(c.created_at))}</small></td>
                    <td>${esc(c.pharmacy_name)}</td>
                    <td><small>${esc(BILLING_LABELS[c.billing_mode] || c.billing_mode)}</small></td>
                    <td>${esc(dateBR(c.period_start))} — ${esc(dateBR(c.period_end))}</td>
                    <td>${c.completed_deliveries_count} concl.${Number(c.cancelled_deliveries_count) ? `<br><small style="color:#b91c1c">${c.cancelled_deliveries_count} canc.</small>` : ''}</td>
                    <td>${dec(c.total_distance_km, 1)} km</td>
                    <td><strong>${money(c.total_amount)}</strong></td>
                    <td>${money(c.amount_paid)}</td>
                    <td>${money(c.balance_due)}</td>
                    <td>${esc(dateBR(c.due_date))}</td>
                    <td>${payBadge(c.status)}</td>
                    <td>
                      <div style="display:flex;gap:6px;flex-wrap:wrap">
                        <button class="btn btn-accent btn-sm" data-pay="${c.id}" ${Number(c.balance_due) <= 0 ? 'disabled' : ''}>💰 Pagamento</button>
                        <button class="btn btn-outline btn-sm" data-pdf="${c.id}">PDF</button>
                        <button class="btn btn-outline btn-sm" data-csv="${c.id}">CSV</button>
                        <button class="btn btn-outline btn-sm" data-wa="${c.id}">💬 Enviar</button>
                      </div>
                    </td>
                  </tr>
                  ${c.payments?.length
                    ? `<tr><td colspan="12" style="background:#f8fafc;font-size:0.82rem;padding:8px 14px">
                        <strong>Pagamentos:</strong> ${c.payments
                          .map(
                            (p) => `${esc(dateBR(p.payment_date))} — ${money(p.amount)} (${esc(PAYMENT_LABELS[p.payment_method] || p.payment_method)})`
                          )
                          .join(' · ')}
                      </td></tr>`
                    : ''}`
                )
                .join('')}</tbody></table>`
          : emptyState('Nenhum fechamento gerado. Use o formulário acima para gerar o primeiro.')}
      </div>
    </div>`;

  document.getElementById('cl-filter').onchange = (e) => {
    f.pharmacyId = e.target.value;
    render(root);
  };

  document.getElementById('cl-generate').onclick = async () => {
    const btn = document.getElementById('cl-generate');
    btn.disabled = true;
    btn.textContent = 'Gerando...';
    try {
      const res = await api('/api/closings/generate', {
        method: 'POST',
        body: {
          pharmacy_id: val('cl-pharmacy'),
          period_start: val('cl-start'),
          period_end: val('cl-end'),
          due_date: val('cl-due') || undefined
        }
      });
      toast(`Fechamento ${res.closing.closing_code} gerado: ${money(res.closing.total_amount)}.`);
      render(root);
    } catch (err) {
      toast(err.message, 'error', 7000);
      btn.disabled = false;
      btn.textContent = 'Gerar fechamento';
    }
  };

  root.querySelectorAll('[data-pay]').forEach((b) => {
    b.onclick = () => openPaymentModal(closings.find((c) => c.id === Number(b.dataset.pay)), root);
  });
  root.querySelectorAll('[data-pdf]').forEach((b) => {
    b.onclick = async () => {
      const btn = b;
      btn.disabled = true;
      try {
        const filename = await downloadFromServer(
          `/api/closings/${b.dataset.pdf}/export/pdf`,
          `fechamento-${b.dataset.pdf}.pdf`
        );
        toast(`PDF gerado pelo servidor: ${filename}`, 'success', 6000);
      } catch (err) {
        toast(err.message, 'error', 7000);
      } finally {
        btn.disabled = false;
      }
    };
  });
  root.querySelectorAll('[data-csv]').forEach((b) => {
    b.onclick = async () => {
      const btn = b;
      btn.disabled = true;
      try {
        const filename = await downloadFromServer(
          `/api/closings/${b.dataset.csv}/export/csv`,
          `fechamento-${b.dataset.csv}.csv`
        );
        toast(`CSV gerado pelo servidor: ${filename}`, 'success', 6000);
      } catch (err) {
        toast(err.message, 'error', 7000);
      } finally {
        btn.disabled = false;
      }
    };
  });
  root.querySelectorAll('[data-wa]').forEach((b) => {
    b.onclick = async () => {
      try {
        const res = await api(`/api/closings/${b.dataset.wa}/send-whatsapp`, { method: 'POST', body: {} });
        toast(
          res.whatsapp_result?.status === 'PENDING'
            ? 'Demonstrativo enfileirado para envio pelo WhatsApp.'
            : 'Demonstrativo processado pelo WhatsApp.',
          'success',
          6000
        );
        render(root);
      } catch (err) {
        toast(err.message, 'error', 6500);
      }
    };
  });
}

async function closingDeliveries(closing) {
  try {
    const data = await api(
      `/api/deliveries?pharmacyId=${closing.pharmacy_id}&startDate=${closing.period_start}&endDate=${closing.period_end}`
    );
    return (data.deliveries || []).filter((d) => Number(d.closing_id) === Number(closing.id));
  } catch {
    return [];
  }
}

function closingHtml(c, deliveries) {
  return `
    <div class="grid">
      <div class="box"><small>Entregas concluídas</small><b>${c.completed_deliveries_count}</b></div>
      <div class="box"><small>Canceladas</small><b>${c.cancelled_deliveries_count}</b></div>
      <div class="box"><small>Quilometragem</small><b>${dec(c.total_distance_km, 2)} km</b></div>
      <div class="box"><small>Valor total</small><b>${money(c.total_amount)}</b></div>
      <div class="box"><small>Recebido</small><b>${money(c.amount_paid)}</b></div>
      <div class="box"><small>Saldo pendente</small><b>${money(c.balance_due)}</b></div>
      <div class="box"><small>Vencimento</small><b>${dateBR(c.due_date)}</b></div>
      <div class="box"><small>Situação</small><b>${esc(c.status)}</b></div>
    </div>
    <table><thead><tr><th>Pedido</th><th>Data</th><th>Endereço</th><th>Distância</th><th>Valor</th><th>Status</th></tr></thead>
    <tbody>${deliveries
      .map(
        (d) => `<tr><td>${esc(d.order_code)}</td><td>${esc(dateBR(d.created_at))}</td>
        <td>${esc(`${d.street}, ${d.address_number} — ${d.neighborhood || ''}`)}</td>
        <td>${dec(d.billed_distance_km, 2)} km</td><td>${money(d.final_delivery_fee)}</td><td>${esc(d.status)}</td></tr>`
      )
      .join('')}</tbody></table>
    <p style="font-size:10px;color:#475569">Demonstrativo de fechamento do serviço de entrega. Valores de mercadoria recebidos dos clientes não integram a receita de serviço.</p>`;
}

function openPaymentModal(closing, root) {
  if (!closing) return;
  modal({
    title: `Registrar pagamento — ${esc(closing.closing_code)}`,
    body: `
      <p class="form-hint" style="margin-bottom:12px">
        Saldo pendente: <strong>${money(closing.balance_due)}</strong> de ${money(closing.total_amount)}.
        Pagamentos parciais são permitidos.
      </p>
      <div class="form-grid">
        ${field('Valor do pagamento (R$)', 'pm-amount', { type: 'num', value: numInput(closing.balance_due), required: true })}
        ${field('Data do pagamento', 'pm-date', { type: 'date' })}
        ${field('Forma de pagamento', 'pm-method', {
          options: Object.entries(PAYMENT_LABELS).map(([value, label]) => ({ value, label })),
          value: 'PIX'
        })}
        ${field('Observações', 'pm-notes', { type: 'textarea', full: true })}
      </div>`,
    footer: `<button class="btn btn-outline" id="pm-cancel">Cancelar</button>
             <button class="btn btn-accent" id="pm-save">Registrar pagamento</button>`
  });
  document.getElementById('pm-cancel').onclick = closeModal;
  document.getElementById('pm-save').onclick = async () => {
    try {
      await api(`/api/closings/${closing.id}/payments`, {
        method: 'POST',
        body: {
          amount: val('pm-amount'),
          payment_date: val('pm-date') || undefined,
          payment_method: val('pm-method'),
          notes: val('pm-notes')
        }
      });
      toast('Pagamento registrado.');
      closeModal();
      render(root);
    } catch (err) {
      toast(err.message, 'error', 6000);
    }
  };
}
