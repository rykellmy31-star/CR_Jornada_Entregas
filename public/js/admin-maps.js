// =============================================================================
// CR JORNADA ENTREGAS — ABA MAPAS E ROTAS (PROVEDOR, QUOTAS, ERROS E CACHE)
// =============================================================================

import {
  api,
  dateTimeBR,
  dec,
  emptyState,
  esc,
  field,
  numInput,
  toast,
  val
} from './core.js';
import { createPickerMap } from './maps-ui.js?v=2.4.38';
import { mountStreetEditor } from './admin-streets.js?v=2.4.38';

import {mountLearnedAddresses} from './admin-learned-addresses.js?v=2.4.38';
export async function render(root) {
  const data = await api('/api/admin/maps-config');
  const c = data.config || {};

  root.innerHTML = `
    <div class="card"><div class="card-header"><div class="card-title">🗺️ CR Jornada Maps — Editor de ruas</div></div><div class="card-body" id="cr-street-editor"></div></div>
    <div class="card"><div class="card-header"><div class="card-title">📍 Endereços aprendidos</div></div><div class="card-body" id="cr-learned-addresses">Carregando…</div></div>
    <div class="kpi-grid">
      <div class="kpi-card ${c.near_limit_alert ? 'kpi-yellow' : 'kpi-green'}">
        <div class="kpi-label">Consultas hoje</div>
        <div class="kpi-value">${c.maps_requests_today} / ${c.maps_daily_limit}</div>
        <div class="kpi-sub">${dec(c.daily_usage_pct, 1)}% do limite diário gratuito</div>
      </div>
      <div class="kpi-card"><div class="kpi-label">Consultas no mês</div><div class="kpi-value">${c.maps_requests_month} / ${c.maps_monthly_limit}</div></div>
      <div class="kpi-card kpi-green"><div class="kpi-label">Cache aproveitado</div><div class="kpi-value">${c.maps_cache_hits}</div>
        <div class="kpi-sub">${c.routes_cached_count} rotas em cache</div></div>
      <div class="kpi-card"><div class="kpi-label">Status da integração</div><div class="kpi-value" style="font-size:1rem">${esc(c.maps_status)}</div>
        <div class="kpi-sub">Testado em ${esc(c.maps_last_tested_at ? dateTimeBR(c.maps_last_tested_at) : '—')}</div></div>
    </div>

    ${c.near_limit_alert
      ? `<div class="card" style="border-left:4px solid var(--status-pending-border);background:#fffbeb">
          <div class="card-body" style="padding:14px 18px">
            <strong style="color:#b45309">⚠️ Aproximando-se do limite gratuito diário</strong>
            <p class="form-hint" style="margin-top:4px">As rotas em cache continuam funcionando e o administrador pode confirmar manualmente a distância quando necessário.</p>
          </div>
        </div>`
      : ''}

    <div class="card">
      <div class="card-header"><div class="card-title">🗺️ Provedor de mapas e rotas</div></div>
      <div class="card-body">
        <div class="form-grid">
          ${field('Provedor', 'mp-provider', {
            options: [
              { value: 'osrm', label: 'OSRM — gratuito, código aberto (recomendado)' },
              { value: 'openrouteservice_or_osrm', label: 'OpenRouteService e, se falhar, OSRM' },
              { value: 'openrouteservice', label: 'Somente OpenRouteService (requer chave)' },
              { value: 'manual_only', label: 'Somente manual (administrador informa a distância)' }
            ],
            value: c.maps_provider
          })}
          ${field('Chave da API (OpenRouteService ou OSRM próprio)', 'mp-key', {
            value: '',
            attrs: 'placeholder="Deixe em branco para manter"',
            hint: c.has_api_key ? `Chave atual: ${c.masked_api_key}` : 'Para OSRM próprio, use a chave gerada na VPS'
          })}
          ${field('URL base OpenRouteService', 'mp-ors-url', { value: c.maps_base_url })}
          ${field('URL base OSRM', 'mp-osrm-url', { value: c.osrm_base_url })}
          ${field('Limite diário gratuito', 'mp-daily', { type: 'num', value: numInput(c.maps_daily_limit) })}
          ${field('Limite mensal gratuito', 'mp-monthly', { type: 'num', value: numInput(c.maps_monthly_limit) })}
          ${field('Alerta ao atingir (%)', 'mp-threshold', { type: 'num', value: numInput(c.maps_alert_threshold_pct) })}
          ${field('Cidade padrão', 'mp-city', { value: c.city_default })}
          ${field('UF padrão', 'mp-state', { value: c.state_default })}
          ${field('Latitude central', 'mp-lat', { type: 'num', value: numInput(c.default_lat) })}
          ${field('Longitude central', 'mp-lng', { type: 'num', value: numInput(c.default_lng) })}
        </div>
        <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:14px">
          <button class="btn btn-accent" id="mp-save">💾 Salvar configuração</button>
          <button class="btn btn-blue" id="mp-test">🔍 Testar conexão</button>
          <button class="btn btn-outline" id="mp-clear-cache">🧹 Limpar cache de rotas</button>
        </div>
        <p class="form-hint" style="margin-top:12px">${esc(data.commercial_terms_notice || '')}</p>
      </div>
    </div>

    <div class="card">
      <div class="card-header"><div class="card-title">📍 Região padrão de atendimento</div></div>
      <div class="card-body">
        <div class="map-box" id="mp-map"></div>
        <p class="form-hint" style="margin-top:8px">Arraste o marcador para ajustar o centro padrão do mapa (Itanhém — Bahia por padrão).</p>
      </div>
    </div>

    <div class="card">
      <div class="card-header"><div class="card-title">🚨 Histórico de erros de mapas</div></div>
      <div class="card-body table-responsive">
        ${data.error_logs?.length
          ? `<table class="data-table"><thead><tr><th>Data</th><th>Provedor</th><th>Endpoint</th><th>Erro</th></tr></thead>
            <tbody>${data.error_logs
              .map(
                (e) => `<tr><td>${esc(dateTimeBR(e.created_at))}</td><td>${esc(e.provider)}</td>
                <td><small>${esc(e.endpoint)}</small></td><td><small style="color:#b91c1c">${esc(e.error_message)}</small></td></tr>`
              )
              .join('')}</tbody></table>`
          : emptyState('Nenhum erro registrado.')}
      </div>
    </div>`;

  mountStreetEditor(root);
  mountLearnedAddresses(root);
  const picker = createPickerMap('mp-map', {
    lat: Number(c.default_lat),
    lng: Number(c.default_lng),
    zoom: 14,
    onPick: (lat, lng) => {
      document.getElementById('mp-lat').value = numInput(lat);
      document.getElementById('mp-lng').value = numInput(lng);
    }
  });

  document.getElementById('mp-save').onclick = async () => {
    try {
      const body = {
        maps_provider: val('mp-provider'),
        maps_base_url: val('mp-ors-url'),
        osrm_base_url: val('mp-osrm-url'),
        maps_daily_limit: val('mp-daily'),
        maps_monthly_limit: val('mp-monthly'),
        maps_alert_threshold_pct: val('mp-threshold'),
        city_default: val('mp-city'),
        state_default: val('mp-state'),
        default_lat: val('mp-lat'),
        default_lng: val('mp-lng')
      };
      const key = val('mp-key');
      if (key) body.maps_api_key = key;
      await api('/api/admin/maps-config', { method: 'PUT', body });
      toast('Configuração de mapas salva.');
      render(root);
    } catch (err) {
      toast(err.message, 'error', 6000);
    }
  };

  document.getElementById('mp-test').onclick = async (e) => {
    const btn = e.target;
    btn.disabled = true;
    btn.textContent = 'Testando...';
    try {
      const res = await api('/api/admin/maps-config/test', { method: 'POST', body: {} });
      const detail = Object.entries(res.providers || {})
        .map(([name, info]) =>
          info.ok
            ? `${name}: OK (${(Number(info.distance_meters) / 1000).toFixed(2).replace('.', ',')} km reais)`
            : `${name}: falhou (${info.error})`
        )
        .join(' · ');
      if (res.ok) {
        toast(`Conexão OK — ${detail}`, 'success', 9000);
      } else {
        toast(`Sem resposta dos provedores de rota. ${detail}`, 'error', 9000);
      }
      render(root);
    } catch (err) {
      toast(err.message, 'error', 7000);
      btn.disabled = false;
      btn.textContent = '🔍 Testar conexão';
    }
  };

  document.getElementById('mp-clear-cache').onclick = async () => {
    try {
      await api('/api/admin/maps-config/clear-cache', { method: 'POST', body: {} });
      toast('Cache de rotas e endereços limpo.');
      render(root);
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  if (picker) {
    picker.marker.on('dragend', () => {
      const p = picker.getPosition();
      document.getElementById('mp-lat').value = numInput(p.lat);
      document.getElementById('mp-lng').value = numInput(p.lng);
    });
  }
}
