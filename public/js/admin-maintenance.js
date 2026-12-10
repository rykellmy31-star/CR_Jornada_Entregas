// =============================================================================
// CR JORNADA ENTREGAS — ABA MANUTENÇÃO (PREVENTIVA, ÓLEO, PNEUS E RELAÇÃO)
// =============================================================================

import { api, dateBR, dec, emptyState, esc, field, money, numInput, toast, val } from './core.js';

const TYPE_LABELS = {
  TROCA_OLEO: 'Troca de óleo',
  PNEU_DIANTEIRO: 'Pneu dianteiro',
  PNEU_TRASEIRO: 'Pneu traseiro',
  KIT_RELACAO: 'Kit de relação',
  OUTRA: 'Outra manutenção'
};

export async function render(root) {
  const data = await api('/api/motorcycle');
  const s = data.maintenance_status || {};
  const logs = data.maintenance_logs || [];
  const config = data.config || {};

  const remainingBadge = (km) => {
    const n = Number(km);
    if (n <= 0) return '<span class="status-badge status-VENCIDA">VENCIDO</span>';
    if (n <= (Number(config.maintenance_alert_km_before) || 100)) return '<span class="status-badge status-ALERTA_PREVENTIVO">ATENÇÃO</span>';
    return '<span class="status-badge status-EM_DIA">EM DIA</span>';
  };

  root.innerHTML = `
    <div class="kpi-grid">
      <div class="kpi-card kpi-blue"><div class="kpi-label">Quilometragem atual</div><div class="kpi-value">${dec(s.current_odometer_km, 0)} km</div>
        <div class="kpi-sub">${esc(s.model)}</div></div>
      <div class="kpi-card"><div class="kpi-label">Última troca de óleo</div><div class="kpi-value">${dec(s.last_oil_change_km, 0)} km</div></div>
      <div class="kpi-card"><div class="kpi-label">Próxima troca de óleo</div><div class="kpi-value">${dec(s.next_oil_change_km, 0)} km</div></div>
      <div class="kpi-card kpi-yellow"><div class="kpi-label">Quilômetros restantes</div><div class="kpi-value">${dec(s.km_remaining_oil, 0)} km</div>
        <div class="kpi-sub">${esc(s.oil_status_label)}</div></div>
      <div class="kpi-card"><div class="kpi-label">Situação da manutenção</div><div class="kpi-value" style="font-size:1rem">${remainingBadge(s.km_remaining_oil)}</div></div>
    </div>

    <div class="card">
      <div class="card-header"><div class="card-title">🔮 Previsão de desgaste</div></div>
      <div class="card-body">
        <div class="table-responsive"><table class="data-table">
          <thead><tr><th>Item</th><th>Última troca</th><th>Vida útil</th><th>Próxima troca</th><th>Faltam</th><th>Situação</th></tr></thead>
          <tbody>
            <tr><td><strong>Pneu dianteiro</strong></td><td>${dec(s.front_tire?.last_change_km, 0)} km</td>
              <td>${dec(s.front_tire?.lifespan_km, 0)} km</td><td>${dec(s.front_tire?.next_change_km, 0)} km</td>
              <td>${dec(s.front_tire?.km_remaining, 0)} km</td><td>${remainingBadge(s.front_tire?.km_remaining)}</td></tr>
            <tr><td><strong>Pneu traseiro</strong></td><td>${dec(s.rear_tire?.last_change_km, 0)} km</td>
              <td>${dec(s.rear_tire?.lifespan_km, 0)} km</td><td>${dec(s.rear_tire?.next_change_km, 0)} km</td>
              <td>${dec(s.rear_tire?.km_remaining, 0)} km</td><td>${remainingBadge(s.rear_tire?.km_remaining)}</td></tr>
            <tr><td><strong>Kit de relação</strong></td><td>${dec(s.drivetrain?.last_change_km, 0)} km</td>
              <td>${dec(s.drivetrain?.lifespan_km, 0)} km</td><td>${dec(s.drivetrain?.next_change_km, 0)} km</td>
              <td>${dec(s.drivetrain?.km_remaining, 0)} km</td><td>${remainingBadge(s.drivetrain?.km_remaining)}</td></tr>
          </tbody>
        </table></div>
        <p class="form-hint" style="margin-top:10px">
          A antecedência do alerta preventivo está configurada em ${dec(s.alert_km_before, 0)} km na aba Minha motocicleta.
          Alertas de WhatsApp não são reenviados para o mesmo ciclo de manutenção.
        </p>
      </div>
    </div>

    <div class="card">
      <div class="card-header"><div class="card-title">🛢️ Registrar troca de óleo</div></div>
      <div class="card-body">
        <div class="form-grid">
          ${field('Data', 'mn-date', { type: 'date' })}
          ${field('Quilometragem', 'mn-odometer', { type: 'num', value: numInput(s.current_odometer_km) })}
          ${field('Valor do óleo (R$)', 'mn-oil-price', { type: 'num', value: numInput(config.oil_price_per_liter) })}
          ${field('Quantidade utilizada (litros)', 'mn-liters', { type: 'num', value: numInput(config.oil_liters_per_change) })}
          ${field('Valor da mão de obra (R$)', 'mn-labor', { type: 'num', value: numInput(config.oil_labor_cost) })}
          ${field('Observações', 'mn-notes', { value: '' })}
        </div>
        <button class="btn btn-accent" style="margin-top:14px" id="mn-oil-save">Registrar troca de óleo</button>
        <p class="form-hint" style="margin-top:8px">A próxima troca é calculada automaticamente pelo intervalo configurado e lançada como despesa real.</p>
      </div>
    </div>

    <div class="card">
      <div class="card-header"><div class="card-title">🔧 Registrar outra manutenção</div></div>
      <div class="card-body">
        <div class="form-grid">
          ${field('Tipo', 'om-type', {
            options: Object.entries(TYPE_LABELS).map(([value, label]) => ({ value, label })),
            value: 'PNEU_DIANTEIRO'
          })}
          ${field('Data', 'om-date', { type: 'date' })}
          ${field('Quilometragem', 'om-odometer', { type: 'num', value: numInput(s.current_odometer_km) })}
          ${field('Valor das peças (R$)', 'om-parts', { type: 'num' })}
          ${field('Mão de obra (R$)', 'om-labor', { type: 'num' })}
          ${field('Valor total (R$)', 'om-total', { type: 'num', hint: 'Deixe vazio para somar peças + mão de obra' })}
          ${field('Observações', 'om-notes', { value: '' })}
        </div>
        <button class="btn btn-accent" style="margin-top:14px" id="om-save">Registrar manutenção</button>
      </div>
    </div>

    <div class="card">
      <div class="card-header"><div class="card-title">🕐 Histórico de manutenções</div></div>
      <div class="card-body table-responsive">
        ${logs.length
          ? `<table class="data-table"><thead><tr><th>Data</th><th>Tipo</th><th>Km</th><th>Próxima</th><th>Peças</th><th>Mão de obra</th><th>Total</th><th>Obs.</th></tr></thead>
            <tbody>${logs
              .map(
                (l) => `<tr><td>${esc(dateBR(l.maintenance_date))}</td><td>${esc(TYPE_LABELS[l.maintenance_type] || l.maintenance_type)}</td>
                <td>${dec(l.odometer_km, 0)}</td><td>${Number(l.next_due_km) > 0 ? dec(l.next_due_km, 0) : '—'}</td>
                <td>${money(l.parts_cost)}</td><td>${money(l.labor_cost)}</td><td><strong>${money(l.total_cost)}</strong></td>
                <td><small>${esc(l.notes || '')}</small></td></tr>`
              )
              .join('')}</tbody></table>`
          : emptyState('Nenhuma manutenção registrada.')}
      </div>
    </div>`;

  document.getElementById('mn-oil-save').onclick = async () => {
    const btn = document.getElementById('mn-oil-save');
    btn.disabled = true;
    btn.textContent = 'Registrando...';
    try {
      await api('/api/maintenance/oil-change', {
        method: 'POST',
        body: {
          maintenance_date: val('mn-date') || undefined,
          odometer_km: val('mn-odometer'),
          oil_unit_price: val('mn-oil-price'),
          oil_liters: val('mn-liters'),
          labor_cost: val('mn-labor'),
          notes: val('mn-notes')
        }
      });
      toast('Troca de óleo registrada e próxima troca calculada.');
      render(root);
    } catch (err) {
      toast(err.message, 'error', 6500);
      btn.disabled = false;
      btn.textContent = 'Registrar troca de óleo';
    }
  };

  document.getElementById('om-save').onclick = async () => {
    const btn = document.getElementById('om-save');
    btn.disabled = true;
    btn.textContent = 'Registrando...';
    try {
      await api('/api/maintenance/other', {
        method: 'POST',
        body: {
          maintenance_type: val('om-type'),
          maintenance_date: val('om-date') || undefined,
          odometer_km: val('om-odometer'),
          parts_cost: val('om-parts'),
          labor_cost: val('om-labor'),
          total_cost: val('om-total') || undefined,
          notes: val('om-notes')
        }
      });
      toast('Manutenção registrada.');
      render(root);
    } catch (err) {
      toast(err.message, 'error', 6500);
      btn.disabled = false;
      btn.textContent = 'Registrar manutenção';
    }
  };
}
