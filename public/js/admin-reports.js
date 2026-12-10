// =============================================================================
// CR JORNADA ENTREGAS — ABA RELATÓRIOS (EXPORTAÇÃO PDF E CSV COM A MARCA)
// =============================================================================

import {
  api,
  barChart,
  dateBR,
  dec,
  downloadCsvFromApi,
  emptyState,
  esc,
  field,
  money,
  monthStartISO,
  printBrandedPdf,
  downloadFromServer,
  statusBadge,
  toast,
  todayISO,
  val,
  BILLING_LABELS
} from './core.js';

const f = { startDate: monthStartISO(), endDate: todayISO(), pharmacyId: '', billingMode: '' };

export async function render(root) {
  const [report, pharmData] = await Promise.all([
    api(
      `/api/reports?startDate=${f.startDate}&endDate=${f.endDate}&pharmacyId=${f.pharmacyId}&billingMode=${f.billingMode}`
    ),
    api('/api/pharmacies')
  ]);
  const pharmacies = pharmData.pharmacies || [];
  const m = report.metrics;
  const deliveries = report.deliveries || [];

  root.innerHTML = `
    <div class="card">
      <div class="card-header">
        <div class="card-title">📈 Relatórios gerenciais</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn btn-outline btn-sm" id="rp-csv">⬇️ Exportar CSV</button>
          <button class="btn btn-accent btn-sm" id="rp-pdf">⬇️ Gerar PDF</button>
          <button class="btn btn-outline btn-sm" id="rp-print">🖨️ Imprimir</button>
        </div>
      </div>
      <div class="card-body">
        <div class="form-grid" style="margin-bottom:16px">
          ${field('Data inicial', 'rp-start', { type: 'date', value: f.startDate })}
          ${field('Data final', 'rp-end', { type: 'date', value: f.endDate })}
          ${field('Farmácia', 'rp-pharmacy', {
            options: [{ value: '', label: 'Todas as farmácias' }, ...pharmacies.map((p) => ({ value: p.id, label: p.trade_name }))],
            value: f.pharmacyId
          })}
          ${field('Modalidade de cobrança', 'rp-mode', {
            options: [
              { value: '', label: 'Todas as modalidades' },
              ...Object.entries(BILLING_LABELS).map(([value, label]) => ({ value, label }))
            ],
            value: f.billingMode
          })}
        </div>

        <div class="kpi-grid">
          <div class="kpi-card"><div class="kpi-label">Total de entregas</div><div class="kpi-value">${m.total_deliveries}</div></div>
          <div class="kpi-card kpi-green"><div class="kpi-label">Concluídas</div><div class="kpi-value">${m.completed_deliveries}</div></div>
          <div class="kpi-card kpi-red"><div class="kpi-label">Canceladas</div><div class="kpi-value">${m.cancelled_deliveries}</div></div>
          <div class="kpi-card"><div class="kpi-label">Tempo médio de atendimento</div><div class="kpi-value">${dec(m.avg_attendance_minutes, 0)} min</div></div>
          <div class="kpi-card"><div class="kpi-label">Tempo médio de entrega</div><div class="kpi-value">${dec(m.avg_delivery_minutes, 0)} min</div></div>
          <div class="kpi-card kpi-blue"><div class="kpi-label">Km cobrado</div><div class="kpi-value">${dec(m.billed_distance_km, 1)}</div></div>
          <div class="kpi-card kpi-blue"><div class="kpi-label">Km real (hodômetro)</div><div class="kpi-value">${dec(m.real_odometer_km, 1)}</div></div>
          <div class="kpi-card kpi-green"><div class="kpi-label">Faturamento</div><div class="kpi-value">${money(m.billed_revenue)}</div></div>
          <div class="kpi-card kpi-green"><div class="kpi-label">Recebimentos</div><div class="kpi-value">${money(m.received_amount)}</div></div>
          <div class="kpi-card kpi-yellow"><div class="kpi-label">Valores pendentes</div><div class="kpi-value">${money(m.pending_amount)}</div></div>
          <div class="kpi-card kpi-red"><div class="kpi-label">Despesas</div><div class="kpi-value">${money(m.real_expenses)}</div></div>
          <div class="kpi-card kpi-green"><div class="kpi-label">Lucro estimado</div><div class="kpi-value">${money(m.estimated_profit)}</div></div>
          <div class="kpi-card"><div class="kpi-label">Custo por km</div><div class="kpi-value">${money(m.cost_per_km)}</div></div>
          <div class="kpi-card"><div class="kpi-label">Custo por entrega</div><div class="kpi-value">${money(m.cost_per_delivery)}</div></div>
          <div class="kpi-card"><div class="kpi-label">Receita por entrega</div><div class="kpi-value">${money(m.revenue_per_delivery)}</div></div>
        </div>

        <div class="card" style="margin-top:8px">
          <div class="card-header"><div class="card-title">Faturamento × Despesas × Lucro</div></div>
          <div class="card-body">
            ${barChart(
              [
                { label: 'Faturamento', value: m.billed_revenue, display: money(m.billed_revenue) },
                { label: 'Recebido', value: m.received_amount, display: money(m.received_amount) },
                { label: 'Despesas', value: m.real_expenses, display: money(m.real_expenses) },
                { label: 'Lucro', value: m.estimated_profit, display: money(m.estimated_profit) }
              ],
              { height: 190, colorFn: (i) => (i.label === 'Despesas' ? '#ef4444' : i.label === 'Lucro' ? '#10b981' : '#1e3a8a') }
            )}
          </div>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-header"><div class="card-title">🏥 Rentabilidade por farmácia</div></div>
      <div class="card-body table-responsive">
        ${report.pharmacy_profitability.length
          ? `<table class="data-table"><thead><tr><th>Farmácia</th><th>Modalidade</th><th>Entregas</th><th>Km</th><th>Receita</th><th>Custo estimado</th><th>Lucro</th><th>Margem</th><th>Critério de rateio</th></tr></thead>
            <tbody>${report.pharmacy_profitability
              .map(
                (p) => `<tr><td><strong>${esc(p.pharmacy_name)}</strong></td><td><small>${esc(BILLING_LABELS[p.billing_mode] || p.billing_mode)}</small></td>
                <td>${p.completed_deliveries}</td><td>${dec(p.billed_distance_km, 1)}</td><td>${money(p.total_revenue)}</td>
                <td>${money(p.estimated_operational_cost)}</td><td>${money(p.estimated_monthly_profit)}</td>
                <td>${dec(p.profit_margin_pct, 1)}%</td><td><small>${esc(p.allocation_criterion_label)}</small></td></tr>`
              )
              .join('')}</tbody></table>`
          : emptyState('Sem dados de rentabilidade no período selecionado.')}
      </div>
    </div>

    <div class="card">
      <div class="card-header"><div class="card-title">📦 Entregas do período (${deliveries.length})</div></div>
      <div class="card-body table-responsive">
        ${deliveries.length
          ? `<table class="data-table"><thead><tr><th>Pedido</th><th>Data</th><th>Farmácia</th><th>Cliente</th><th>Modalidade</th>
              <th>Km calculado</th><th>Km cobrado</th><th>Valor</th><th>Status</th></tr></thead>
            <tbody>${deliveries
              .slice(0, 120)
              .map(
                (d) => `<tr><td>${esc(d.order_code)}</td><td>${esc(dateBR(d.created_at))}</td><td>${esc(d.pharmacy_name)}</td>
                <td>${esc(d.customer_name)}</td><td><small>${esc(BILLING_LABELS[d.billing_mode] || d.billing_mode)}</small></td>
                <td>${dec(d.calculated_distance_km, 2)}</td><td>${dec(d.billed_distance_km, 2)}</td>
                <td>${money(d.final_delivery_fee)}</td><td>${statusBadge(d.status)}</td></tr>`
              )
              .join('')}</tbody></table>`
          : emptyState('Nenhuma entrega no período.')}
      </div>
    </div>

    <div class="card">
      <div class="card-header"><div class="card-title">🔧 Histórico de manutenção no período</div></div>
      <div class="card-body table-responsive">
        ${report.maintenance_history.length
          ? `<table class="data-table"><thead><tr><th>Data</th><th>Tipo</th><th>Km</th><th>Total</th><th>Obs.</th></tr></thead>
            <tbody>${report.maintenance_history
              .map(
                (l) => `<tr><td>${esc(dateBR(l.maintenance_date))}</td><td>${esc(l.maintenance_type)}</td>
                <td>${dec(l.odometer_km, 0)}</td><td>${money(l.total_cost)}</td><td><small>${esc(l.notes || '')}</small></td></tr>`
              )
              .join('')}</tbody></table>`
          : emptyState('Nenhuma manutenção registrada no período.')}
      </div>
    </div>`;

  ['rp-start', 'rp-end', 'rp-pharmacy', 'rp-mode'].forEach((id) => {
    document.getElementById(id).addEventListener('change', () => {
      f.startDate = val('rp-start');
      f.endDate = val('rp-end');
      f.pharmacyId = val('rp-pharmacy');
      f.billingMode = val('rp-mode');
      render(root);
    });
  });

  document.getElementById('rp-csv').onclick = async () => {
    try {
      await downloadCsvFromApi(
        `/api/reports/export-csv?startDate=${f.startDate}&endDate=${f.endDate}&pharmacyId=${f.pharmacyId}`,
        `relatorio-cr-jornada-${f.startDate}-a-${f.endDate}.csv`
      );
      toast('CSV exportado.');
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  document.getElementById('rp-pdf').onclick = async () => {
    const btn = document.getElementById('rp-pdf');
    btn.disabled = true;
    try {
      const filename = await downloadFromServer(
        `/api/reports/export-pdf?startDate=${f.startDate}&endDate=${f.endDate}&pharmacyId=${f.pharmacyId}`,
        `relatorio-${f.startDate}-a-${f.endDate}.pdf`
      );
      toast(`PDF gerado pelo servidor: ${filename}`, 'success', 6000);
    } catch (err) {
      toast(err.message, 'error', 7000);
    } finally {
      btn.disabled = false;
    }
  };

  document.getElementById('rp-print').onclick = () => {
    printBrandedPdf(
      'Relatório gerencial de entregas',
      `Período: ${dateBR(f.startDate)} a ${dateBR(f.endDate)}${
        f.pharmacyId ? ' · Farmácia: ' + (pharmacies.find((p) => String(p.id) === String(f.pharmacyId))?.trade_name || '') : ''
      }`,
      `<div class="grid">
        <div class="box"><small>Total de entregas</small><b>${m.total_deliveries}</b></div>
        <div class="box"><small>Concluídas</small><b>${m.completed_deliveries}</b></div>
        <div class="box"><small>Canceladas</small><b>${m.cancelled_deliveries}</b></div>
        <div class="box"><small>Tempo médio de entrega</small><b>${dec(m.avg_delivery_minutes, 0)} min</b></div>
        <div class="box"><small>Km cobrado</small><b>${dec(m.billed_distance_km, 1)}</b></div>
        <div class="box"><small>Km real</small><b>${dec(m.real_odometer_km, 1)}</b></div>
        <div class="box"><small>Faturamento</small><b>${money(m.billed_revenue)}</b></div>
        <div class="box"><small>Recebimentos</small><b>${money(m.received_amount)}</b></div>
        <div class="box"><small>Pendências</small><b>${money(m.pending_amount)}</b></div>
        <div class="box"><small>Despesas</small><b>${money(m.real_expenses)}</b></div>
        <div class="box"><small>Lucro estimado</small><b>${money(m.estimated_profit)}</b></div>
      </div>
      <table><thead><tr><th>Farmácia</th><th>Modalidade</th><th>Entregas</th><th>Receita</th><th>Custo estimado</th><th>Lucro</th><th>Margem</th></tr></thead>
      <tbody>${report.pharmacy_profitability
        .map(
          (p) => `<tr><td>${esc(p.pharmacy_name)}</td><td>${esc(p.billing_mode)}</td><td>${p.completed_deliveries}</td>
          <td>${money(p.total_revenue)}</td><td>${money(p.estimated_operational_cost)}</td>
          <td>${money(p.estimated_monthly_profit)}</td><td>${dec(p.profit_margin_pct, 1)}%</td></tr>`
        )
        .join('')}</tbody></table>
      <table><thead><tr><th>Pedido</th><th>Data</th><th>Farmácia</th><th>Distância</th><th>Valor</th><th>Status</th></tr></thead>
      <tbody>${deliveries
        .slice(0, 200)
        .map(
          (d) => `<tr><td>${esc(d.order_code)}</td><td>${esc(dateBR(d.created_at))}</td><td>${esc(d.pharmacy_name)}</td>
          <td>${dec(d.billed_distance_km, 2)} km</td><td>${money(d.final_delivery_fee)}</td><td>${esc(d.status)}</td></tr>`
        )
        .join('')}</tbody></table>`
    );
  };
}
