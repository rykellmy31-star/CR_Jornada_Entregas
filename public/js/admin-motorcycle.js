// =============================================================================
// CR JORNADA ENTREGAS — ABA MINHA MOTOCICLETA (CONFIGURAÇÃO E CUSTOS/KM)
// =============================================================================

import {
  api,
  dateBR,
  dec,
  emptyState,
  esc,
  field,
  money,
  numInput,
  toast,
  val,
  checked
} from './core.js';

export async function render(root) {
  const data = await api('/api/motorcycle');
  const c = data.config || {};
  const m = data.metrics || {};
  const odo = data.odometer_logs || [];

  const num = (id, label, value, hint = '') => field(label, id, { type: 'num', value: numInput(value), hint });

  root.innerHTML = `
    <div class="kpi-grid">
      <div class="kpi-card kpi-red"><div class="kpi-label">Custo operacional / km</div><div class="kpi-value">${money(m.operational_cost_per_km)}</div>
        <div class="kpi-sub">${esc(m.status_message || '')}</div></div>
      <div class="kpi-card"><div class="kpi-label">Combustível / km</div><div class="kpi-value">${money(m.fuel_cost_per_km)}</div></div>
      <div class="kpi-card"><div class="kpi-label">Óleo / km</div><div class="kpi-value">${money(m.oil_cost_per_km)}</div></div>
      <div class="kpi-card"><div class="kpi-label">Pneus / km</div><div class="kpi-value">${money(m.tires_cost_per_km)}</div></div>
      <div class="kpi-card"><div class="kpi-label">Relação / km</div><div class="kpi-value">${money(m.drivetrain_cost_per_km)}</div></div>
      <div class="kpi-card"><div class="kpi-label">Gasto diário com combustível</div><div class="kpi-value">${money(m.estimated_daily_fuel_cost)}</div>
        <div class="kpi-sub">${dec(m.estimated_daily_fuel_liters, 2)} litros/dia</div></div>
      <div class="kpi-card"><div class="kpi-label">Gasto semanal</div><div class="kpi-value">${money(m.estimated_weekly_fuel_cost)}</div></div>
      <div class="kpi-card"><div class="kpi-label">Gasto mensal estimado</div><div class="kpi-value">${money(m.estimated_monthly_fuel_cost)}</div>
        <div class="kpi-sub">${m.estimated_monthly_work_days} dias trabalhados/mês</div></div>
      <div class="kpi-card kpi-green"><div class="kpi-label">Receita média / entrega</div><div class="kpi-value">${money(m.avg_revenue_per_delivery)}</div>
        <div class="kpi-sub">${m.completed_deliveries} entregas no mês</div></div>
      <div class="kpi-card kpi-red"><div class="kpi-label">Custo médio / entrega</div><div class="kpi-value">${money(m.avg_cost_per_delivery)}</div></div>
      <div class="kpi-card kpi-green"><div class="kpi-label">Lucro estimado por entrega</div><div class="kpi-value">${money(m.estimated_profit_per_delivery)}</div></div>
      <div class="kpi-card kpi-green"><div class="kpi-label">Margem de lucro estimada</div><div class="kpi-value">${dec(m.profit_margin_pct, 1)}%</div>
        <div class="kpi-sub">Lucro mensal: ${money(m.estimated_profit)}</div></div>
    </div>

    ${!m.is_complete
      ? `<div class="card" style="border-left:4px solid var(--status-pending-border);background:#fffbeb">
          <div class="card-body" style="padding:14px 18px">
            <strong style="color:#b45309">Cálculo incompleto</strong>
            <p class="form-hint" style="margin-top:4px">Informe: ${esc((m.incomplete_params || []).join(', '))}</p>
          </div>
        </div>`
      : ''}

    <div class="card">
      <div class="card-header">
        <div class="card-title">🏍️ Configuração da motocicleta</div>
        <button class="btn btn-accent btn-sm" id="moto-save">💾 Salvar configurações</button>
      </div>
      <div class="card-body">
        <h4 style="margin-bottom:10px;font-size:0.93rem;color:var(--navy-900)">Dados gerais</h4>
        <div class="form-grid">
          ${field('Modelo', 'mt-model', { value: c.model || '' })}
          ${field('Placa (opcional)', 'mt-plate', { value: c.license_plate || '' })}
          ${field('Tipo de combustível', 'mt-fuel-type', { value: c.fuel_type || 'Gasolina' })}
          ${num('mt-fuel-price', 'Preço do litro (R$)', c.fuel_price_per_liter, 'Ex.: 7,09')}
          ${num('mt-consumption', 'Consumo médio (km/l)', c.avg_consumption_kml, 'Ex.: 26')}
          ${num('mt-daily-km', 'Quilometragem média diária (km)', c.avg_daily_km)}
          ${num('mt-odometer', 'Quilometragem atual (km)', c.current_odometer_km)}
          ${num('mt-work-days', 'Dias trabalhados por semana', c.work_days_per_week, 'Segunda a sábado = 6')}
        </div>

        <h4 style="margin:22px 0 10px;font-size:0.93rem;color:var(--navy-900)">Troca de óleo</h4>
        <div class="form-grid">
          ${num('mt-oil-price', 'Valor do litro de óleo (R$)', c.oil_price_per_liter)}
          ${num('mt-oil-liters', 'Quantidade de óleo (litros)', c.oil_liters_per_change)}
          ${num('mt-oil-labor', 'Mão de obra (R$)', c.oil_labor_cost)}
          ${num('mt-oil-total', 'Valor total da troca (R$)', c.oil_total_cost, 'Deixe vazio para calcular automaticamente')}
          ${num('mt-oil-interval', 'Intervalo entre trocas (km)', c.oil_change_interval_km)}
          ${num('mt-last-oil', 'Km da última troca', c.last_oil_change_km)}
        </div>

        <h4 style="margin:22px 0 10px;font-size:0.93rem;color:var(--navy-900)">Pneus e relação</h4>
        <div class="form-grid">
          ${num('mt-front-cost', 'Valor do pneu dianteiro (R$)', c.front_tire_cost)}
          ${num('mt-front-life', 'Vida útil do pneu dianteiro (km)', c.front_tire_lifespan_km)}
          ${num('mt-last-front', 'Km da última troca (dianteiro)', c.last_front_tire_change_km)}
          ${num('mt-rear-cost', 'Valor do pneu traseiro (R$)', c.rear_tire_cost)}
          ${num('mt-rear-life', 'Vida útil do pneu traseiro (km)', c.rear_tire_lifespan_km)}
          ${num('mt-last-rear', 'Km da última troca (traseiro)', c.last_rear_tire_change_km)}
          ${num('mt-drive-cost', 'Valor do kit de relação (R$)', c.drivetrain_cost)}
          ${num('mt-drive-life', 'Vida útil da relação (km)', c.drivetrain_lifespan_km)}
          ${num('mt-last-drive', 'Km da última troca (relação)', c.last_drivetrain_change_km)}
          ${num('mt-other-cost', 'Outras despesas de manutenção (R$)', c.other_maintenance_cost)}
          ${num('mt-other-interval', 'Intervalo das outras manutenções (km)', c.other_maintenance_interval_km)}
        </div>

        <h4 style="margin:22px 0 10px;font-size:0.93rem;color:var(--navy-900)">Alertas e critérios</h4>
        <div class="form-grid">
          ${num('mt-alert-km', 'Antecedência do alerta de manutenção (km)', c.maintenance_alert_km_before, 'Ex.: 100')}
          <div class="form-group"><label class="form-label">Alertas preventivos no WhatsApp</label>
            <label style="display:flex;align-items:center;gap:8px;padding:10px 0">
              <input type="checkbox" id="mt-wa-alerts" ${c.whatsapp_alerts_enabled ? 'checked' : ''} style="width:18px;height:18px" />
              <span style="font-size:0.9rem">Enviar alerta sem repetição do mesmo ciclo</span>
            </label>
          </div>
          ${field('Critério padrão de rateio de custos', 'mt-alloc', {
            options: [
              { value: 'PROPORCIONAL_KM_COBRADO', label: 'Proporcional à quilometragem cobrada' },
              { value: 'PROPORCIONAL_ENTREGAS', label: 'Proporcional às entregas concluídas' }
            ],
            value: c.cost_allocation_criterion || 'PROPORCIONAL_KM_COBRADO'
          })}
        </div>
        <p class="form-hint" style="margin-top:12px">
          Os campos numéricos aceitam vírgula decimal e podem ser totalmente apagados antes de digitar.
          As projeções são recalculadas automaticamente; despesas reais já registradas não são alteradas retroativamente.
        </p>
      </div>
    </div>

    <div class="card">
      <div class="card-header"><div class="card-title">📝 Registrar quilometragem / abastecimento do dia</div></div>
      <div class="card-body">
        <div class="form-grid">
          ${field('Data', 'od-date', { type: 'date' })}
          ${num('od-initial', 'Quilometragem inicial', '')}
          ${num('od-final', 'Quilometragem final', '')}
          ${num('od-liters', 'Litros abastecidos', '')}
          ${num('od-cost', 'Valor gasto com combustível (R$)', '')}
          ${field('Observações', 'od-notes', { value: '' })}
        </div>
        <button class="btn btn-accent" style="margin-top:14px" id="od-save">Registrar dia</button>
        <p class="form-hint" style="margin-top:8px">
          A quilometragem percorrida é calculada automaticamente (final − inicial). O abastecimento é lançado como despesa real de combustível.
        </p>
      </div>
    </div>

    <div class="card">
      <div class="card-header"><div class="card-title">📅 Registros recentes</div></div>
      <div class="card-body table-responsive">
        ${odo.length
          ? `<table class="data-table"><thead><tr><th>Data</th><th>Km inicial</th><th>Km final</th><th>Percorrido</th><th>Litros</th><th>Combustível</th><th>R$/litro</th><th>Obs.</th></tr></thead>
            <tbody>${odo
              .map(
                (o) => `<tr><td>${esc(dateBR(o.log_date))}</td><td>${dec(o.initial_km, 0)}</td><td>${dec(o.final_km, 0)}</td>
                <td><strong>${dec(o.distance_km, 0)} km</strong></td><td>${dec(o.liters_fueled, 2)}</td>
                <td>${money(o.fuel_cost)}</td><td>${money(o.fuel_price_per_liter)}</td><td><small>${esc(o.notes || '')}</small></td></tr>`
              )
              .join('')}</tbody></table>`
          : emptyState('Nenhum registro diário. Registre a quilometragem para separar a distância real da distância cobrada.')}
      </div>
    </div>`;

  document.getElementById('moto-save').onclick = async () => {
    const btn = document.getElementById('moto-save');
    btn.disabled = true;
    btn.textContent = 'Salvando...';
    try {
      await api('/api/motorcycle', {
        method: 'PUT',
        body: {
          model: val('mt-model'),
          license_plate: val('mt-plate'),
          fuel_type: val('mt-fuel-type'),
          fuel_price_per_liter: val('mt-fuel-price'),
          avg_consumption_kml: val('mt-consumption'),
          avg_daily_km: val('mt-daily-km'),
          current_odometer_km: val('mt-odometer'),
          work_days_per_week: val('mt-work-days'),
          oil_price_per_liter: val('mt-oil-price'),
          oil_liters_per_change: val('mt-oil-liters'),
          oil_labor_cost: val('mt-oil-labor'),
          oil_total_cost: val('mt-oil-total'),
          oil_change_interval_km: val('mt-oil-interval'),
          last_oil_change_km: val('mt-last-oil'),
          front_tire_cost: val('mt-front-cost'),
          front_tire_lifespan_km: val('mt-front-life'),
          last_front_tire_change_km: val('mt-last-front'),
          rear_tire_cost: val('mt-rear-cost'),
          rear_tire_lifespan_km: val('mt-rear-life'),
          last_rear_tire_change_km: val('mt-last-rear'),
          drivetrain_cost: val('mt-drive-cost'),
          drivetrain_lifespan_km: val('mt-drive-life'),
          last_drivetrain_change_km: val('mt-last-drive'),
          other_maintenance_cost: val('mt-other-cost'),
          other_maintenance_interval_km: val('mt-other-interval'),
          maintenance_alert_km_before: val('mt-alert-km'),
          whatsapp_alerts_enabled: checked('mt-wa-alerts'),
          cost_allocation_criterion: val('mt-alloc')
        }
      });
      toast('Configurações salvas e projeções atualizadas.');
      render(root);
    } catch (err) {
      toast(err.message, 'error', 6500);
      btn.disabled = false;
      btn.textContent = '💾 Salvar configurações';
    }
  };

  document.getElementById('od-save').onclick = async () => {
    const btn = document.getElementById('od-save');
    btn.disabled = true;
    btn.textContent = 'Registrando...';
    try {
      const res = await api('/api/motorcycle/odometer-logs', {
        method: 'POST',
        body: {
          log_date: val('od-date') || undefined,
          initial_km: val('od-initial'),
          final_km: val('od-final'),
          liters_fueled: val('od-liters'),
          fuel_cost: val('od-cost'),
          notes: val('od-notes')
        }
      });
      toast('Registro salvo.');
      if (res.alert_check?.sent) toast('Alerta preventivo de manutenção enfileirado no WhatsApp.', 'success', 6000);
      render(root);
    } catch (err) {
      toast(err.message, 'error', 6500);
      btn.disabled = false;
      btn.textContent = 'Registrar dia';
    }
  };
}
