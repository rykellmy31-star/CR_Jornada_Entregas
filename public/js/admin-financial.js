// =============================================================================
// CR JORNADA ENTREGAS — ABA FINANCEIRO (RECEITAS, DESPESAS, RESULTADOS)
// =============================================================================

import {
  api,
  barChart,
  closeModal,
  confirmDialog,
  dateBR,
  dateTimeBR,
  dec,
  emptyState,
  esc,
  field,
  modal,
  money,
  numInput,
  toast,
  val,
  PAYMENT_LABELS
} from './core.js';
import { printBrandedPdf } from './core.js';

const filters = { period: 'mes', startDate: '', endDate: '', pharmacyId: '' };

const EXPENSE_CATEGORIES = {
  COMBUSTIVEL: 'Combustível',
  OLEO: 'Óleo',
  PNEUS: 'Pneus',
  RELACAO: 'Relação',
  MANUTENCAO: 'Manutenção',
  INTERNET: 'Internet',
  OUTRAS: 'Outras despesas operacionais'
};

const REVENUE_CATEGORIES = {
  CONTRATO_MENSAL: 'Contrato mensal',
  POR_ENTREGA: 'Receita por entrega',
  POR_KM: 'Receita por quilômetro',
  RECEBIMENTO: 'Recebimento',
  OUTRA_RECEITA: 'Outra receita'
};

export async function render(root) {
  const [summary, pharmData] = await Promise.all([
    api(
      `/api/financial/summary?period=${filters.period}&startDate=${filters.startDate}&endDate=${filters.endDate}&pharmacyId=${filters.pharmacyId}`
    ),
    api('/api/pharmacies')
  ]);
  const pharmacies = pharmData.pharmacies || [];
  const t = summary.financial_totals;
  const m = summary.motorcycle_metrics;

  const chartItems = [
    { label: 'Faturado', value: t.billed_amount, display: money(t.billed_amount) },
    { label: 'Recebido', value: t.received_amount, display: money(t.received_amount) },
    { label: 'Pendente', value: t.pending_amount, display: money(t.pending_amount) },
    { label: 'Despesas reais', value: t.real_expenses, display: money(t.real_expenses) },
    { label: 'Custos estim.', value: t.estimated_operational_costs, display: money(t.estimated_operational_costs) },
    { label: 'Lucro estim.', value: t.estimated_operational_profit, display: money(t.estimated_operational_profit) }
  ];

  root.innerHTML = `
    <div class="card">
      <div class="card-header">
        <div class="card-title">💰 Resultado financeiro</div>
        <button class="btn btn-outline btn-sm" id="fin-print">🖨️ Gerar PDF do resumo</button>
      </div>
      <div class="card-body">
        <div class="form-grid" style="margin-bottom:16px">
          ${field('Período', 'fin-period', {
            options: [
              { value: 'dia', label: 'Dia' },
              { value: 'semana', label: 'Semana' },
              { value: 'quinzena', label: 'Quinzena' },
              { value: 'mes', label: 'Mês' },
              { value: 'ano', label: 'Ano' },
              { value: 'personalizado', label: 'Período personalizado' }
            ],
            value: filters.period
          })}
          ${field('Data inicial', 'fin-start', { type: 'date', value: filters.startDate })}
          ${field('Data final', 'fin-end', { type: 'date', value: filters.endDate })}
          ${field('Farmácia', 'fin-pharmacy', {
            options: [{ value: '', label: 'Todas as farmácias' }, ...pharmacies.map((p) => ({ value: p.id, label: p.trade_name }))],
            value: filters.pharmacyId
          })}
        </div>
        <p class="form-hint" style="margin-bottom:14px">Período analisado: <strong>${esc(
          dateBR(summary.period.startDate)
        )} a ${esc(dateBR(summary.period.endDate))}</strong></p>

        <div class="kpi-grid">
          <div class="kpi-card"><div class="kpi-label">Valores contratados</div><div class="kpi-value">${money(t.contracted_amount)}</div></div>
          <div class="kpi-card kpi-green"><div class="kpi-label">Faturado</div><div class="kpi-value">${money(t.billed_amount)}</div></div>
          <div class="kpi-card kpi-green"><div class="kpi-label">Recebido</div><div class="kpi-value">${money(t.received_amount)}</div></div>
          <div class="kpi-card kpi-yellow"><div class="kpi-label">Pendente</div><div class="kpi-value">${money(t.pending_amount)}</div></div>
          <div class="kpi-card kpi-red"><div class="kpi-label">Despesas reais</div><div class="kpi-value">${money(t.real_expenses)}</div></div>
          <div class="kpi-card kpi-red"><div class="kpi-label">Custos estimados</div><div class="kpi-value">${money(t.estimated_operational_costs)}</div></div>
          <div class="kpi-card kpi-green"><div class="kpi-label">Lucro operacional estimado</div><div class="kpi-value">${money(t.estimated_operational_profit)}</div></div>
          <div class="kpi-card"><div class="kpi-label">Resultado efetivo (caixa)</div><div class="kpi-value">${money(t.effective_financial_result)}</div></div>
          <div class="kpi-card"><div class="kpi-label">Margem de lucro</div><div class="kpi-value">${dec(t.profit_margin_pct, 1)}%</div></div>
          <div class="kpi-card"><div class="kpi-label">Receita média / entrega</div><div class="kpi-value">${money(t.avg_revenue_per_delivery)}</div></div>
          <div class="kpi-card"><div class="kpi-label">Custo médio / entrega</div><div class="kpi-value">${money(t.avg_cost_per_delivery)}</div></div>
          <div class="kpi-card"><div class="kpi-label">Custo operacional / km</div><div class="kpi-value">${money(m.operational_cost_per_km)}</div></div>
        </div>

        <div class="card" style="margin-top:8px">
          <div class="card-header"><div class="card-title">📊 Faturamento, despesas e lucro</div></div>
          <div class="card-body">
            ${barChart(chartItems, { height: 210, colorFn: (i) => (i.label.includes('Despesas') ? '#ef4444' : i.label.includes('Lucro') ? '#10b981' : i.label.includes('Pendente') ? '#f59e0b' : '#1e3a8a') })}
            <p class="form-hint" style="margin-top:8px">
              Entregas no período: ${summary.deliveries_summary.total} · concluídas ${summary.deliveries_summary.completed} ·
              canceladas ${summary.deliveries_summary.cancelled} · km cobrado ${dec(summary.deliveries_summary.billed_distance_km, 1)} ·
              km real (hodômetro) ${dec(summary.deliveries_summary.real_odometer_km, 1)}.
              Os valores de mercadoria recebidos dos clientes <strong>não</strong> são contabilizados como receita de serviço.
            </p>
          </div>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <div class="card-title">📈 Receitas registradas no período</div>
        <button class="btn btn-accent btn-sm" id="new-revenue">➕ Nova receita</button>
      </div>
      <div class="card-body table-responsive">
        ${summary.revenues.length
          ? `<table class="data-table"><thead><tr><th>Descrição</th><th>Farmácia</th><th>Categoria</th><th>Contratado</th><th>Faturado</th><th>Recebido</th><th>Pendente</th><th>Competência</th><th>Situação</th><th></th></tr></thead>
            <tbody>${summary.revenues
              .map(
                (r) => `<tr>
                  <td>${esc(r.description)}</td>
                  <td>${esc(r.pharmacy_id ? pharmacies.find((p) => p.id === r.pharmacy_id)?.trade_name || `#${r.pharmacy_id}` : '—')}</td>
                  <td><small>${esc(REVENUE_CATEGORIES[r.category] || r.category)}</small></td>
                  <td>${money(r.contracted_amount)}</td><td>${money(r.billed_amount)}</td>
                  <td>${money(r.received_amount)}</td><td>${money(r.pending_amount)}</td>
                  <td>${esc(dateBR(r.competence_date))}</td>
                  <td><span class="status-badge status-${esc(r.status)}">${esc(r.status)}</span></td>
                  <td><button class="btn btn-outline btn-sm" data-del-rev="${r.id}">Excluir</button></td>
                </tr>`
              )
              .join('')}</tbody></table>`
          : emptyState('Nenhuma receita manual registrada. Receitas de entregas e mensalidades entram automaticamente pelos fechamentos.')}
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <div class="card-title">📉 Despesas operacionais do período</div>
        <button class="btn btn-accent btn-sm" id="new-expense">➕ Nova despesa</button>
      </div>
      <div class="card-body table-responsive">
        ${summary.expenses.length
          ? `<table class="data-table"><thead><tr><th>Descrição</th><th>Categoria</th><th>Valor</th><th>Data</th><th>Pagamento</th><th>Situação</th><th></th></tr></thead>
            <tbody>${summary.expenses
              .map(
                (e) => `<tr><td>${esc(e.description)}</td><td>${esc(EXPENSE_CATEGORIES[e.category] || e.category)}</td>
                  <td><strong>${money(e.amount)}</strong></td><td>${esc(dateBR(e.expense_date))}</td>
                  <td>${esc(PAYMENT_LABELS[e.payment_method] || e.payment_method)}</td>
                  <td><span class="status-badge status-${esc(e.status)}">${esc(e.status)}</span></td>
                  <td><button class="btn btn-outline btn-sm" data-del-exp="${e.id}">Excluir</button></td></tr>`
              )
              .join('')}</tbody></table>`
          : emptyState('Nenhuma despesa registrada no período.')}
      </div>
    </div>

    <div class="card">
      <div class="card-header"><div class="card-title">🏥 Rentabilidade por farmácia (estimada)</div></div>
      <div class="card-body">
        ${summary.pharmacy_profitability.length
          ? `<div class="table-responsive"><table class="data-table">
              <thead><tr><th>Farmácia</th><th>Modalidade</th><th>Entregas</th><th>Km cobrado</th><th>Km rateado</th><th>Receita</th>
              <th>Combustível</th><th>Óleo</th><th>Pneus</th><th>Relação</th><th>Custo total</th><th>Lucro</th><th>Margem</th></tr></thead>
              <tbody>${summary.pharmacy_profitability
                .map(
                  (p) => `<tr>
                    <td><strong>${esc(p.pharmacy_name)}</strong><br><small style="color:var(--text-light)">${esc(p.allocation_criterion_label)}</small></td>
                    <td><small>${esc(p.billing_mode)}</small></td>
                    <td>${p.completed_deliveries}</td>
                    <td>${dec(p.billed_distance_km, 1)}</td>
                    <td>${dec(p.allocated_km, 1)}</td>
                    <td>${money(p.total_revenue)}</td>
                    <td>${money(p.estimated_fuel_cost)}</td>
                    <td>${money(p.estimated_oil_wear)}</td>
                    <td>${money(p.estimated_tires_wear)}</td>
                    <td>${money(p.estimated_drivetrain_wear)}</td>
                    <td>${money(p.estimated_operational_cost)}</td>
                    <td><strong style="color:${p.estimated_monthly_profit >= 0 ? 'var(--green-600)' : '#b91c1c'}">${money(p.estimated_monthly_profit)}</strong></td>
                    <td>${dec(p.profit_margin_pct, 1)}%</td>
                  </tr>`
                )
                .join('')}</tbody></table></div>
            <p class="form-hint" style="margin-top:10px">
              Rentabilidade apenas estimada: custos da motocicleta rateados conforme o critério de cada farmácia.
              Despesas reais e provisões estimadas são controladas separadamente para evitar contabilização duplicada.
            </p>`
          : emptyState('Sem dados de rentabilidade para o período.')}
      </div>
    </div>`;

  ['fin-period', 'fin-start', 'fin-end', 'fin-pharmacy'].forEach((id) => {
    document.getElementById(id).addEventListener('change', () => {
      filters.period = val('fin-period');
      filters.startDate = val('fin-start');
      filters.endDate = val('fin-end');
      filters.pharmacyId = val('fin-pharmacy');
      render(root);
    });
  });

  document.getElementById('new-revenue').onclick = () => openRevenueModal(pharmacies, root);
  document.getElementById('new-expense').onclick = () => openExpenseModal(root);

  root.querySelectorAll('[data-del-rev]').forEach((b) => {
    b.onclick = () =>
      confirmDialog('Excluir esta receita manual?', async () => {
        try {
          await api(`/api/financial/revenues/${b.dataset.delRev}`, { method: 'DELETE' });
          toast('Receita excluída.');
          render(root);
        } catch (err) {
          toast(err.message, 'error');
        }
      }, { danger: true, title: 'Excluir receita' });
  });
  root.querySelectorAll('[data-del-exp]').forEach((b) => {
    b.onclick = () =>
      confirmDialog('Excluir esta despesa?', async () => {
        try {
          await api(`/api/financial/expenses/${b.dataset.delExp}`, { method: 'DELETE' });
          toast('Despesa excluída.');
          render(root);
        } catch (err) {
          toast(err.message, 'error');
        }
      }, { danger: true, title: 'Excluir despesa' });
  });

  document.getElementById('fin-print').onclick = () => {
    printBrandedPdf(
      'Resumo financeiro',
      `Período: ${dateBR(summary.period.startDate)} a ${dateBR(summary.period.endDate)}`,
      `<div class="grid">
        <div class="box"><small>Faturado</small><b>${money(t.billed_amount)}</b></div>
        <div class="box"><small>Recebido</small><b>${money(t.received_amount)}</b></div>
        <div class="box"><small>Pendente</small><b>${money(t.pending_amount)}</b></div>
        <div class="box"><small>Despesas reais</small><b>${money(t.real_expenses)}</b></div>
        <div class="box"><small>Custos estimados</small><b>${money(t.estimated_operational_costs)}</b></div>
        <div class="box"><small>Lucro estimado</small><b>${money(t.estimated_operational_profit)}</b></div>
        <div class="box"><small>Margem</small><b>${dec(t.profit_margin_pct, 1)}%</b></div>
      </div>
      <table><thead><tr><th>Farmácia</th><th>Entregas</th><th>Receita</th><th>Custo estimado</th><th>Lucro</th><th>Margem</th></tr></thead>
      <tbody>${summary.pharmacy_profitability
        .map(
          (p) => `<tr><td>${esc(p.pharmacy_name)}</td><td>${p.completed_deliveries}</td><td>${money(p.total_revenue)}</td>
          <td>${money(p.estimated_operational_cost)}</td><td>${money(p.estimated_monthly_profit)}</td><td>${dec(p.profit_margin_pct, 1)}%</td></tr>`
        )
        .join('')}</tbody></table>`
    );
  };
}

function openRevenueModal(pharmacies, root) {
  modal({
    title: '➕ Nova receita manual',
    body: `<div class="form-grid">
      ${field('Descrição *', 'rv-desc', { required: true })}
      ${field('Farmácia', 'rv-pharmacy', {
        options: [{ value: '', label: 'Sem farmácia vinculada' }, ...pharmacies.map((p) => ({ value: p.id, label: p.trade_name }))]
      })}
      ${field('Categoria', 'rv-category', {
        options: Object.entries(REVENUE_CATEGORIES).map(([value, label]) => ({ value, label })),
        value: 'OUTRA_RECEITA'
      })}
      ${field('Valor contratado (R$)', 'rv-contracted', { type: 'num' })}
      ${field('Valor faturado (R$)', 'rv-billed', { type: 'num' })}
      ${field('Valor recebido (R$)', 'rv-received', { type: 'num' })}
      ${field('Data de competência', 'rv-date', { type: 'date' })}
      ${field('Forma de pagamento', 'rv-method', {
        options: Object.entries(PAYMENT_LABELS).map(([value, label]) => ({ value, label })),
        value: 'PIX'
      })}
      ${field('Observações', 'rv-notes', { type: 'textarea', full: true })}
    </div>`,
    footer: `<button class="btn btn-outline" id="rv-cancel">Cancelar</button>
             <button class="btn btn-accent" id="rv-save">Salvar receita</button>`
  });
  document.getElementById('rv-cancel').onclick = closeModal;
  document.getElementById('rv-save').onclick = async () => {
    try {
      await api('/api/financial/revenues', {
        method: 'POST',
        body: {
          description: val('rv-desc'),
          pharmacy_id: val('rv-pharmacy') || null,
          category: val('rv-category'),
          contracted_amount: val('rv-contracted'),
          billed_amount: val('rv-billed'),
          received_amount: val('rv-received'),
          competence_date: val('rv-date') || undefined,
          payment_method: val('rv-method'),
          notes: val('rv-notes')
        }
      });
      toast('Receita registrada.');
      closeModal();
      render(root);
    } catch (err) {
      toast(err.message, 'error', 6000);
    }
  };
}

function openExpenseModal(root) {
  modal({
    title: '➕ Nova despesa operacional',
    body: `<div class="form-grid">
      ${field('Descrição *', 'ex-desc', { required: true })}
      ${field('Categoria', 'ex-category', {
        options: Object.entries(EXPENSE_CATEGORIES).map(([value, label]) => ({ value, label })),
        value: 'OUTRAS'
      })}
      ${field('Valor (R$)', 'ex-amount', { type: 'num' })}
      ${field('Data', 'ex-date', { type: 'date' })}
      ${field('Forma de pagamento', 'ex-method', {
        options: Object.entries(PAYMENT_LABELS).map(([value, label]) => ({ value, label })),
        value: 'PIX'
      })}
      ${field('Observações', 'ex-notes', { type: 'textarea', full: true })}
    </div>`,
    footer: `<button class="btn btn-outline" id="ex-cancel">Cancelar</button>
             <button class="btn btn-accent" id="ex-save">Salvar despesa</button>`
  });
  document.getElementById('ex-cancel').onclick = closeModal;
  document.getElementById('ex-save').onclick = async () => {
    try {
      await api('/api/financial/expenses', {
        method: 'POST',
        body: {
          description: val('ex-desc'),
          category: val('ex-category'),
          amount: val('ex-amount'),
          expense_date: val('ex-date') || undefined,
          payment_method: val('ex-method'),
          notes: val('ex-notes')
        }
      });
      toast('Despesa registrada.');
      closeModal();
      render(root);
    } catch (err) {
      toast(err.message, 'error', 6000);
    }
  };
}
