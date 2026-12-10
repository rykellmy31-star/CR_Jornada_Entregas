// =============================================================================
// CR JORNADA ENTREGAS — FORMULÁRIO DE SOLICITAÇÃO DE ENTREGA (ADMIN E FARMÁCIA)
// Distância pelas ruas, prévia de tarifa, mapa com marcador ajustável
// =============================================================================

import { api, dec, esc, field, money, numInput, state, toast, val, BILLING_LABELS, PAYMENT_LABELS } from './core.js';
import { attachAddressSearch, calculateRoutePreview, createPickerMap } from './maps-ui.js';

let picker = null;

export function mountDeliveryForm(container, { pharmacy, pharmacies = [], onCreated }) {
  const isAdmin = state.user?.role === 'admin';
  const defaultPharmacy = pharmacy || pharmacies[0] || state.user?.pharmacy || null;

  container.innerHTML = `
    <div class="card">
      <div class="card-header">
        <div class="card-title">➕ Nova solicitação de entrega</div>
        <span class="status-badge status-AGUARDANDO_ATENDIMENTO">Preencha os dados do cliente</span>
      </div>
      <div class="card-body">
        <form id="delivery-form">
          <div class="form-grid">
            ${isAdmin && pharmacies.length && !pharmacy
              ? field('Farmácia solicitante', 'df-pharmacy', {
                  options: pharmacies.map((p) => ({ value: p.id, label: p.trade_name })),
                  required: true
                })
              : `<div class="form-group"><label class="form-label">Farmácia</label>
                  <div class="form-input" style="background:#f1f5f9;font-weight:700">${esc(
                    defaultPharmacy?.trade_name || '—'
                  )}</div>
                  <span class="form-hint">Modalidade: ${esc(BILLING_LABELS[defaultPharmacy?.billing_mode] || '—')}</span>
                </div>`}
            ${field('Nome do cliente', 'df-name', { required: true, attrs: 'placeholder="Nome do cliente"' })}
            ${field('Telefone / WhatsApp', 'df-phone', {
              attrs: 'placeholder="(73) 9 9999-9999" inputmode="tel"'
            })}
            ${field('Valor da mercadoria a receber (R$)', 'df-merchandise', {
              type: 'num',
              hint: 'Valor do produto — separado da receita de entrega',
              attrs: 'placeholder="0,00"'
            })}
            ${field('Forma de pagamento', 'df-payment', {
              options: Object.entries(PAYMENT_LABELS).map(([value, label]) => ({ value, label })),
              value: 'DINHEIRO'
            })}
            ${field('Troco necessário (R$)', 'df-change', { type: 'num', attrs: 'placeholder="0,00"' })}
          </div>

          <h4 style="margin:22px 0 10px;font-size:0.95rem;color:var(--navy-900)">Endereço de entrega</h4>
          <div class="form-grid">
            <div class="form-group autocomplete-wrapper" style="grid-column:1/-1">
              <label class="form-label" for="df-street">Endereço / Rua *</label>
              <input class="form-input" id="df-street" autocomplete="off" placeholder="Digite o endereço e selecione a sugestão" />
              <div class="autocomplete-list" id="df-street-list" style="display:none"></div>
              <span class="form-hint">Busca em OpenStreetMap + base local de Itanhém-BA. Se não encontrar, toque no mapa abaixo.</span>
            </div>
            ${field('Número', 'df-number', { attrs: 'placeholder="S/N"' })}
            ${field('Bairro', 'df-neighborhood')}
            ${field('Complemento', 'df-complement')}
            ${field('Ponto de referência', 'df-reference')}
            ${field('Cidade', 'df-city', { value: defaultPharmacy?.city || 'Itanhém' })}
            ${field('Estado', 'df-state', { value: defaultPharmacy?.state || 'BA' })}
            ${field('Observações adicionais', 'df-notes', {
              type: 'textarea',
              full: true,
              hint: 'Não informe medicamentos, prescrições ou diagnósticos (LGPD).'
            })}
          </div>

          <h4 style="margin:22px 0 10px;font-size:0.95rem;color:var(--navy-900)">Localização do cliente no mapa</h4>
          <div class="map-box" id="df-map" style="margin-bottom:8px"></div>
          <div class="form-grid" style="margin-top:10px">
            ${field('Latitude', 'df-lat', { type: 'num', attrs: 'placeholder="-17.165300"', hint: 'Preenchida pelo marcador' })}
            ${field('Longitude', 'df-lng', { type: 'num', attrs: 'placeholder="-40.330600"', hint: 'Preenchida pelo marcador' })}
          </div>

          ${isAdmin
            ? `<div class="form-grid" id="df-manual-wrap" style="display:none;margin-top:10px">
                ${field('Distância manual (km) — somente administrador', 'df-manual-km', {
                  type: 'num',
                  hint: 'Use apenas quando a API de rotas estiver indisponível. Fica registrado no histórico da entrega.'
                })}
                ${field('Justificativa da distância manual', 'df-manual-reason', {
                  attrs: 'placeholder="Ex.: API de rotas indisponível no momento"'
                })}
              </div>`
            : ''}

          <div class="delivery-preview-box" id="df-preview" style="margin-top:18px">
            <div class="delivery-preview-title">Prévia da entrega</div>
            <div class="delivery-preview-grid">
              <div><div class="preview-item-label">Origem</div><div class="preview-item-val" id="pv-origin">${esc(defaultPharmacy?.trade_name || '—')}</div></div>
              <div><div class="preview-item-label">Destino</div><div class="preview-item-val" id="pv-dest">Selecione o endereço</div></div>
              <div><div class="preview-item-label">Distância pelas ruas</div><div class="preview-item-val" id="pv-distance">—</div></div>
              <div><div class="preview-item-label">Tempo estimado</div><div class="preview-item-val" id="pv-time">—</div></div>
              <div><div class="preview-item-label">Tarifa / Modalidade</div><div class="preview-item-val" id="pv-rate">—</div></div>
              <div><div class="preview-item-label">Valor da entrega</div><div class="preview-item-val highlight-fee" id="pv-fee">—</div></div>
            </div>
            <p id="pv-note" class="form-hint" style="color:#cbd5e1;margin-top:10px"></p>
          </div>

          <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:18px">
            <button class="btn btn-accent btn-lg" type="submit" id="df-submit">Solicitar entrega</button>
            <button class="btn btn-outline btn-lg" type="button" id="df-locate">Usar minha localização atual</button>
            ${isAdmin ? '' : '<button class="btn btn-outline btn-lg" type="button" id="df-clear">Limpar formulário</button>'}
          </div>
        </form>
      </div>
    </div>`;

  const startLat = Number(defaultPharmacy?.latitude) || -17.1653;
  const startLng = Number(defaultPharmacy?.longitude) || -40.3306;

  picker = createPickerMap('df-map', {
    lat: startLat,
    lng: startLng,
    onPick: (lat, lng) => {
      document.getElementById('df-lat').value = numInput(lat);
      document.getElementById('df-lng').value = numInput(lng);
      schedulePreview();
    }
  });

  attachAddressSearch({
    inputId: 'df-street',
    listId: 'df-street-list',
    city: defaultPharmacy?.city || 'Itanhém',
    stateAbbr: defaultPharmacy?.state || 'BA',
    onSelect: (item) => {
      if (item.neighborhood) {
        const nb = document.getElementById('df-neighborhood');
        if (!nb.value) nb.value = item.neighborhood;
      }
      if (item.city) document.getElementById('df-city').value = item.city;
      if (item.state) document.getElementById('df-state').value = item.state;
      if (Number.isFinite(Number(item.lat)) && Number.isFinite(Number(item.lng))) {
        picker?.setPosition(item.lat, item.lng);
        document.getElementById('df-lat').value = numInput(item.lat);
        document.getElementById('df-lng').value = numInput(item.lng);
        schedulePreview();
      } else {
        toast('Sugestão sem coordenadas. Toque no mapa para marcar o local exato do cliente.', 'error', 6000);
      }
    }
  });

  let previewTimer = null;
  let lastPricing = null;

  function schedulePreview() {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(runPreview, 420);
  }

  function currentPharmacyId() {
    if (pharmacy) return pharmacy.id;
    const sel = document.getElementById('df-pharmacy');
    if (sel) return Number(sel.value);
    return defaultPharmacy?.id;
  }

  async function runPreview() {
    const lat = Number(String(val('df-lat')).replace(',', '.'));
    const lng = Number(String(val('df-lng')).replace(',', '.'));
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;

    const manualEl = document.getElementById('df-manual-km');
    const manualKm = manualEl && manualEl.value.trim() !== '' ? manualEl.value.trim() : null;

    const destLabel = document.getElementById('pv-dest');
    if (destLabel) {
      destLabel.textContent = `${val('df-street') || 'Ponto no mapa'}${val('df-number') ? ', ' + val('df-number') : ''}`;
    }

    try {
      const res = await calculateRoutePreview({
        pharmacyId: currentPharmacyId(),
        destLat: numInput(lat),
        destLng: numInput(lng),
        manualDistance: manualKm
      });
      lastPricing = res.pricing;
      const p = res.pricing;
      document.getElementById('pv-distance').textContent =
        `${dec(p.billed_distance_km, 2)} km${p.round_trip ? ' (ida e volta)' : ''}`;
      document.getElementById('pv-time').textContent = `${res.estimated_duration_minutes} min`;
      document.getElementById('pv-rate').textContent =
        p.billing_mode === 'PER_KM'
          ? `${money(p.applied_rate)}/km${p.additional_fee ? ' + ' + money(p.additional_fee) : ''}${
              p.minimum_fee ? ' · mín. ' + money(p.minimum_fee) : ''
            }`
          : p.billing_mode === 'FIXED_PER_DELIVERY'
            ? `${money(p.applied_rate)} por entrega`
            : 'Mensalidade fixa';
      document.getElementById('pv-fee').textContent = p.is_included_in_monthly
        ? 'Inclusa na mensalidade'
        : money(p.final_delivery_fee);
      document.getElementById('pv-note').textContent = res.is_manual_distance
        ? 'Distância confirmada manualmente pelo administrador — registrada no histórico.'
        : `Trajeto calculado pelas ruas (${res.provider})${res.from_cache ? ' · cache' : ''}.${
            p.is_included_in_monthly ? ' Entrega inclusa na mensalidade — sem cobrança individual.' : ''
          }`;

      if (Array.isArray(res.outbound_geometry)) {
        picker?.drawRoute(res.outbound_geometry, res.return_geometry || []);
      }
      const manualWrap = document.getElementById('df-manual-wrap');
      if (manualWrap) manualWrap.style.display = 'none';
    } catch (err) {
      document.getElementById('pv-fee').textContent = '—';
      if (err.payload?.api_unavailable) {
        document.getElementById('pv-note').textContent =
          'API de rotas indisponível. Nenhuma distância fictícia será gerada. ' +
          (isAdmin ? 'Informe a distância manual acima para prosseguir.' : 'Tente novamente em instantes ou contate o administrador.');
        const manualWrap = document.getElementById('df-manual-wrap');
        if (manualWrap) manualWrap.style.display = 'grid';
      } else {
        document.getElementById('pv-note').textContent = err.message;
      }
    }
  }

  ['df-lat', 'df-lng', 'df-manual-km'].forEach((id) => {
    document.getElementById(id)?.addEventListener('change', schedulePreview);
  });

  document.getElementById('df-pharmacy')?.addEventListener('change', schedulePreview);

  document.getElementById('df-locate')?.addEventListener('click', () => {
    if (!navigator.geolocation) {
      toast('Geolocalização não suportada neste dispositivo.', 'error');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        picker?.setPosition(pos.coords.latitude, pos.coords.longitude);
        document.getElementById('df-lat').value = numInput(pos.coords.latitude);
        document.getElementById('df-lng').value = numInput(pos.coords.longitude);
        schedulePreview();
      },
      () => toast('Não foi possível obter a localização. Selecione o ponto no mapa.', 'error')
    );
  });

  document.getElementById('df-clear')?.addEventListener('click', () => {
    document.getElementById('delivery-form').reset();
    picker?.setPosition(startLat, startLng);
    document.getElementById('df-lat').value = numInput(startLat);
    document.getElementById('df-lng').value = numInput(startLng);
    document.getElementById('pv-fee').textContent = '—';
  });

  // Chave de idempotência criada no envio e mantida até o sucesso: dois cliques
  // rápidos (ou um retry de rede) enviam a MESMA chave e o servidor deduplica.
  let submitKey = `df-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  let submitting = false;

  document.getElementById('delivery-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const btn = document.getElementById('df-submit');
    if (submitting) return;
    const lat = val('df-lat');
    const lng = val('df-lng');
    if (!lat || !lng) {
      toast('Selecione a localização do cliente no mapa.', 'error');
      return;
    }
    const body = {
      pharmacy_id: currentPharmacyId(),
      customer_name: val('df-name'),
      customer_phone: val('df-phone'),
      street: val('df-street'),
      address_number: val('df-number') || 'S/N',
      neighborhood: val('df-neighborhood'),
      complement: val('df-complement'),
      reference_point: val('df-reference'),
      city: val('df-city'),
      state: val('df-state'),
      notes: val('df-notes'),
      dest_lat: lat,
      dest_lng: lng,
      merchandise_value: val('df-merchandise'),
      payment_method: val('df-payment'),
      change_needed: val('df-change'),
      idempotency_key: submitKey
    };
    const manualKm = val('df-manual-km');
    if (manualKm) {
      body.manual_distance_km = manualKm;
      body.manual_distance_reason = val('df-manual-reason') || 'Confirmação manual do administrador';
    }

    submitting = true;
    btn.disabled = true;
    btn.textContent = 'Enviando...';
    try {
      const res = await api('/api/deliveries', { method: 'POST', body });
      submitKey = `df-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
      toast(
        res.deduplicated
          ? `Esta solicitação já havia sido registrada (${res.delivery?.order_code || ''}). Nenhuma duplicata foi criada.`
          : `Entrega ${res.delivery?.order_code || ''} solicitada com sucesso!`
      );
      const wa = res.whatsapp_notification;
      if (wa?.status === 'PENDING') {
        toast('Notificação WhatsApp enfileirada (fila persistente).', 'success', 6000);
      }
      document.getElementById('delivery-form').reset();
      document.getElementById('pv-fee').textContent = '—';
      document.getElementById('pv-distance').textContent = '—';
      document.getElementById('pv-time').textContent = '—';
      picker?.setPosition(startLat, startLng);
      if (typeof onCreated === 'function') onCreated(res.delivery);
    } catch (err) {
      toast(err.message, 'error', 7000);
      if (err.payload?.api_unavailable) {
        const manualWrap = document.getElementById('df-manual-wrap');
        if (manualWrap) manualWrap.style.display = 'grid';
      }
    } finally {
      submitting = false;
      btn.disabled = false;
      btn.textContent = 'Solicitar entrega';
    }
  });

  document.getElementById('df-lat').value = numInput(startLat);
  document.getElementById('df-lng').value = numInput(startLng);
  return { picker };
}
