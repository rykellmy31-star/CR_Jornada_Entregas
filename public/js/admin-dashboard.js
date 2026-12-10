// =============================================================================
// CR JORNADA ENTREGAS — ABA DASHBOARD (17 INDICADORES REAIS DO BANCO DE DADOS)
// =============================================================================

import { api, barChart, dateTimeBR, dec, emptyState, esc, money, statusBadge } from './core.js';

export async function render(root) {
  const data = await api('/api/admin/dashboard');
  const k = data.indicators;
  const m = data.maintenance_status || {};
  const profitability = data.pharmacy_profitability || [];

  const kpi = (label, value, sub = '', tone = '') => `
    <div class="kpi-card ${tone}">
      <div>
        <div class="kpi-label">${esc(label)}</div>
        <div class="kpi-value">${value}</div>
      </div>
      ${sub ? `<div class="kpi-sub">${sub}</div>` : ''}
    </div>`;

  root.innerHTML = `
    <div class="kpi-grid">
      ${kpi('Entregas hoje', k.entregas_hoje, 'Solicitações registradas hoje', 'kpi-blue')}
      ${kpi('Entregas pendentes', k.entregas_pendentes, 'Aguardando atendimento (FIFO)', 'kpi-yellow')}
      ${kpi('Entregas aceitas', k.entregas_aceitas, 'Aceitas e não coletadas', 'kpi-blue')}
      ${kpi('Em andamento', k.entregas_em_andamento, 'Coletadas / saíram para entrega', 'kpi-blue')}
      ${kpi('Concluídas', k.entregas_concluidas, 'Total de entregas finalizadas', 'kpi-green')}
      ${kpi('Canceladas', k.entregas_canceladas, 'Não geram cobrança automática', 'kpi-red')}
      ${kpi('Farmácias ativas', k.farmacias_ativas, 'Estabelecimentos em operação', 'kpi-green')}
      ${kpi('Faturamento diário', money(k.faturamento_diario), 'Serviço de entrega de hoje')}
      ${kpi('Faturamento mensal', money(k.faturamento_mensal), 'Faturado no mês corrente')}
      ${kpi('Valores a receber', money(k.valores_a_receber), 'Pendentes de recebimento', 'kpi-yellow')}
      ${kpi('Valores recebidos', money(k.valores_recebidos), 'Efetivamente recebidos', 'kpi-green')}
      ${kpi('Despesas operacionais', money(k.despesas_operacionais), 'Reais + custos estimados', 'kpi-red')}
      ${kpi('Lucro líquido estimado', money(k.lucro_liquido_estimado), 'Receita − custos operacionais', 'kpi-green')}
      ${kpi('Margem de lucro', `${dec(k.margem_de_lucro, 1)}%`, 'Sobre o faturamento do mês', 'kpi-green')}
      ${kpi('Quilometragem percorrida', `${dec(k.quilometragem_percorrida, 1)} km`, `Cobrada: ${dec(k.quilometragem_cobrada, 1)} km`, 'kpi-blue')}
      ${kpi('Custo médio por entrega', money(k.custo_medio_por_entrega), 'Custo operacional do mês', 'kpi-red')}
      ${kpi('Receita média por entrega', money(k.receita_media_por_entrega), 'Faturamento ÷ entregas concluídas', 'kpi-green')}
    </div>

    ${m.model ? `
    <div class="card">
      <div class="card-header">
        <div class="card-title">🏍️ Manutenção preventiva — ${esc(m.model)}</div>
        <span class="status-badge status-${esc(m.oil_status)}">${esc(m.oil_status_label)}</span>
      </div>
      <div class="card-body">
        <div class="delivery-preview-grid">
          <div><div class="preview-item-label">Quilometragem atual</div><div class="preview-item-val" style="color:var(--navy-900)">${dec(m.current_odometer_km, 0)} km</div></div>
          <div><div class="preview-item-label">Próxima troca de óleo</div><div class="preview-item-val" style="color:var(--navy-900)">${dec(m.next_oil_change_km, 0)} km</div></div>
          <div><div class="preview-item-label">Faltam para a troca</div><div class="preview-item-val" style="color:var(--navy-900)">${dec(m.km_remaining_oil, 0)} km</div></div>
          <div><div class="preview-item-label">Pneu dianteiro</div><div class="preview-item-val" style="color:var(--navy-900)">${dec(m.front_tire?.km_remaining, 0)} km</div></div>
          <div><div class="preview-item-label">Pneu traseiro</div><div class="preview-item-val" style="color:var(--navy-900)">${dec(m.rear_tire?.km_remaining, 0)} km</div></div>
          <div><div class="preview-item-label">Kit de relação</div><div class="preview-item-val" style="color:var(--navy-900)">${dec(m.drivetrain?.km_remaining, 0)} km</div></div>
        </div>
      </div>
    </div>` : ''}

    ${data.overdue_closings?.length ? `
    <div class="card" style="border-left:4px solid var(--status-cancelled-border)">
      <div class="card-header"><div class="card-title">⚠️ Fechamentos em atraso</div></div>
      <div class="card-body table-responsive">
        <table class="data-table">
          <thead><tr><th>Farmácia</th><th>Período</th><th>Vencimento</th><th>Saldo</th><th>Situação</th></tr></thead>
          <tbody>${data.overdue_closings
            .map(
              (c) => `<tr><td>${esc(c.pharmacy_name)}</td><td>${esc(c.period_start)} a ${esc(c.period_end)}</td>
              <td>${esc(c.due_date)}</td><td><strong>${money(c.balance_due)}</strong></td><td><span class="status-badge status-VENCIDA">ATRASADO</span></td></tr>`
            )
            .join('')}</tbody>
        </table>
      </div>
    </div>` : ''}

    <div class="card">
      <div class="card-header">
        <div class="card-title">📦 Entregas recentes</div>
        <button class="btn btn-accent btn-sm" id="go-deliveries">Ver todas as entregas</button>
      </div>
      <div class="card-body table-responsive">
        ${data.recent_deliveries?.length ? `
        <table class="data-table">
          <thead><tr><th>Pedido</th><th>Farmácia</th><th>Cliente</th><th>Distância</th><th>Valor entrega</th><th>Status</th><th>Recebida em</th></tr></thead>
          <tbody>${data.recent_deliveries
            .map(
              (d) => `<tr class="${d.status === 'AGUARDANDO_ATENDIMENTO' ? 'row-pending-highlight' : ''}">
                <td><strong>${esc(d.order_code)}</strong></td>
                <td>${esc(d.pharmacy_name)}</td>
                <td>${esc(d.customer_name)}</td>
                <td>${dec(d.billed_distance_km, 1)} km</td>
                <td>${d.is_included_in_monthly ? '<span class="status-badge status-ENTREGUE">Inclusa</span>' : money(d.final_delivery_fee)}</td>
                <td>${statusBadge(d.status)}</td>
                <td>${esc(dateTimeBR(d.created_at))}</td>
              </tr>`
            )
            .join('')}</tbody>
        </table>` : emptyState('Nenhuma entrega registrada até o momento.')}
      </div>
    </div>

    <div class="card">
      <div class="card-header"><div class="card-title">📊 Faturamento e lucro por farmácia (mês corrente)</div></div>
      <div class="card-body">
        ${profitability.length
          ? `<div class="table-responsive"><table class="data-table">
              <thead><tr><th>Farmácia</th><th>Modalidade</th><th>Concluídas</th><th>Receita</th><th>Custo estimado</th><th>Lucro estimado</th><th>Margem</th></tr></thead>
              <tbody>${profitability
                .map(
                  (p) => `<tr><td>${esc(p.pharmacy_name)}</td><td>${esc(p.billing_mode)}</td>
                  <td>${p.completed_deliveries}</td><td>${money(p.total_revenue)}</td>
                  <td>${money(p.estimated_operational_cost)}</td><td>${money(p.estimated_monthly_profit)}</td>
                  <td>${dec(p.profit_margin_pct, 1)}%</td></tr>`
                )
                .join('')}</tbody></table></div>
             <p class="form-hint" style="margin-top:10px">Rentabilidade estimada com rateio: ${esc(
               profitability[0]?.allocation_criterion_label || 'proporcional à quilometragem cobrada'
             )}.</p>
             ${barChart(
               profitability.slice(0, 8).map((p) => ({
                 label: p.pharmacy_name.slice(0, 12),
                 value: p.total_revenue,
                 display: money(p.total_revenue)
               }))
             )}`
          : emptyState('Cadastre farmácias e registre entregas para visualizar a rentabilidade.')}
      </div>
    </div>

    <div class="card">
      <div class="card-header"><div class="card-title">💡 Composição do resultado do mês</div></div>
      <div class="card-body">
        <div class="table-responsive"><table class="data-table">
          <tbody>
            <tr><td>Despesas reais registradas</td><td><strong>${money(k.despesas_reais_mes)}</strong></td></tr>
            <tr><td>Custos operacionais estimados</td><td><strong>${money(k.custos_operacionais_estimados_mes)}</strong></td></tr>
            <tr><td>Resultado financeiro efetivo (caixa)</td><td><strong>${money(k.resultado_financeiro_efetivo)}</strong></td></tr>
            <tr><td>Quilometragem real registrada no hodômetro</td><td><strong>${dec(k.quilometragem_real_hodometro, 1)} km</strong></td></tr>
          </tbody>
        </table></div>
      </div>
    </div>`;

  document.getElementById('go-deliveries')?.addEventListener('click', async () => {
    const { switchTab } = await import('../app.js');
    switchTab('deliveries');
  });
}
