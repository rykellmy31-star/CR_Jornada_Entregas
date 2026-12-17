// =============================================================================
// CR JORNADA ENTREGAS — ABA ENTREGAS (FILA FIFO, STATUS, EDIÇÃO E DETALHES)
// =============================================================================

import {
  api,
  closeModal,
  confirmDialog,
  dateTimeBR,
  dec,
  emptyState,
  esc,
  field,
  modal,
  money,
  numInput,
  state,
  statusBadge,
  STATUS_LABELS,
  toast,
  val,
  BILLING_LABELS,
  PAYMENT_LABELS
} from './core.js';
import { createPickerMap } from './maps-ui.js';
import { mountDeliveryForm } from './delivery-form.js';

const filters = { status: '', pharmacyId: '', startDate: '', endDate: '', search: '' };

const NEXT_ACTION = {
  AGUARDANDO_ATENDIMENTO: { label: 'Aceitar entrega', next: 'ENTREGA_ACEITA', css: 'btn-blue' },
  ENTREGA_ACEITA: { label: 'Confirmar coleta', next: 'PEDIDO_COLETADO', css: 'btn-blue' },
  PEDIDO_COLETADO: { label: 'Iniciar entrega', next: 'SAIU_PARA_ENTREGA', css: 'btn-blue' },
  SAIU_PARA_ENTREGA: { label: 'Finalizar entrega', next: 'ENTREGUE', css: 'btn-accent' }
};

export async function render(root) {
  const [pharmData, delivData] = await Promise.all([
    api('/api/pharmacies'),
    api(
      `/api/deliveries?status=${encodeURIComponent(filters.status)}&pharmacyId=${encodeURIComponent(
        filters.pharmacyId
      )}&startDate=${filters.startDate}&endDate=${filters.endDate}&search=${encodeURIComponent(filters.search)}`
    )
  ]);
  const pharmacies = pharmData.pharmacies || [];
  const list = delivData.deliveries || [];
  const pending = list.filter((d) => d.status === 'AGUARDANDO_ATENDIMENTO');

  root.innerHTML = `
    <div class="card">
      <div class="card-header">
        <div class="card-title">📦 Fila de entregas</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn btn-accent btn-sm" id="new-delivery">➕ Nova solicitação</button>
          <button class="btn btn-outline btn-sm" id="refresh-deliveries">↻ Atualizar</button>
        </div>
      </div>
      <div class="card-body">
        <div class="form-grid" style="margin-bottom:16px">
          ${field('Status', 'f-status', {
            options: [
              { value: '', label: 'Todos os status' },
              ...Object.entries(STATUS_LABELS).map(([value, label]) => ({ value, label }))
            ],
            value: filters.status
          })}
          ${field('Estabelecimento', 'f-pharmacy', {
            options: [{ value: '', label: 'Todas as estabelecimentos' }, ...pharmacies.map((p) => ({ value: p.id, label: p.trade_name }))],
            value: filters.pharmacyId
          })}
          ${field('Data inicial', 'f-start', { type: 'date', value: filters.startDate })}
          ${field('Data final', 'f-end', { type: 'date', value: filters.endDate })}
          ${field('Buscar cliente, pedido ou rua', 'f-search', { value: filters.search })}
        </div>

        <div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:14px">
          <span class="status-badge status-AGUARDANDO_ATENDIMENTO">${pending.length} aguardando atendimento</span>
          <span class="status-badge status-ENTREGA_ACEITA">${list.filter((d) => d.status === 'ENTREGA_ACEITA').length} aceitas</span>
          <span class="status-badge status-PEDIDO_COLETADO">${list.filter((d) => ['PEDIDO_COLETADO', 'SAIU_PARA_ENTREGA'].includes(d.status)).length} em andamento</span>
          <span class="status-badge status-ENTREGUE">${list.filter((d) => d.status === 'ENTREGUE').length} entregues</span>
          <span class="status-badge status-CANCELADA">${list.filter((d) => d.status === 'CANCELADA').length} canceladas</span>
        </div>

        <div class="table-responsive">
          ${list.length
            ? `<table class="data-table">
              <thead><tr>
                <th>Pedido</th><th>Estabelecimento</th><th>Cliente</th><th>Endereço</th><th>Distância</th>
                <th>Valor entrega</th><th>Status</th><th>Espera</th><th>Ações</th>
              </tr></thead>
              <tbody>${list
                .map((d) => {
                  const action = NEXT_ACTION[d.status];
                  return `<tr class="${d.status === 'AGUARDANDO_ATENDIMENTO' ? 'row-pending-highlight' : ''}">
                    <td><strong>${esc(d.order_code)}</strong><br><small style="color:var(--text-light)">${esc(dateTimeBR(d.created_at))}</small></td>
                    <td>${esc(d.pharmacy_name)}</td>
                    <td>${esc(d.customer_name)}<br><small style="color:var(--text-light)">${esc(d.customer_phone || '—')}</small></td>
                    <td>${esc(d.street)}, ${esc(d.address_number)}<br><small style="color:var(--text-light)">${esc(d.neighborhood || '')}</small></td>
                    <td>${dec(d.billed_distance_km, 2)} km${d.round_trip ? '<br><small style="color:var(--text-light)">ida e volta</small>' : ''}</td>
                    <td>${d.is_included_in_monthly ? '<span class="status-badge status-ENTREGUE">Mensalidade</span>' : `<strong>${money(d.final_delivery_fee)}</strong>`}</td>
                    <td>${statusBadge(d.status)}</td>
                    <td>${d.waiting_minutes} min</td>
                    <td>
                      <div style="display:flex;gap:6px;flex-wrap:wrap">
                        ${action ? `<button class="btn ${action.css} btn-sm" data-action="${action.next}" data-id="${d.id}">${action.label}</button>` : ''}
                        <button class="btn btn-outline btn-sm" data-detail="${d.id}">Detalhes</button>
                        <button class="btn btn-outline btn-sm" data-maps="${d.id}" title="Abrir no Google Maps">🗺️</button>
                        <button class="btn btn-outline btn-sm" data-wa="${d.id}" title="WhatsApp do cliente">💬</button>
                      </div>
                    </td>
                  </tr>`;
                })
                .join('')}</tbody>
            </table>`
            : emptyState('Nenhuma entrega encontrada com os filtros selecionados.')}
        </div>
      </div>
    </div>`;

  // Filtros
  ['f-status', 'f-pharmacy', 'f-start', 'f-end'].forEach((id) => {
    document.getElementById(id).addEventListener('change', () => {
      filters.status = val('f-status');
      filters.pharmacyId = val('f-pharmacy');
      filters.startDate = val('f-start');
      filters.endDate = val('f-end');
      render(root);
    });
  });
  let searchTimer = null;
  document.getElementById('f-search').addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      filters.search = val('f-search');
      render(root);
    }, 500);
  });

  document.getElementById('refresh-deliveries').onclick = () => render(root);
  document.getElementById('new-delivery').onclick = () => {
    modal({
      title: '➕ Nova solicitação de entrega',
      size: 'lg',
      body: '<div id="admin-new-delivery"></div>'
    });
    mountDeliveryForm(document.getElementById('admin-new-delivery'), {
      pharmacies,
      onCreated: () => {
        closeModal();
        render(root);
      }
    });
  };

  root.querySelectorAll('[data-action]').forEach((btn) => {
    btn.onclick = () => changeStatus(Number(btn.dataset.id), btn.dataset.action, root);
  });
  root.querySelectorAll('[data-detail]').forEach((btn) => {
    btn.onclick = () => openDetailModal(Number(btn.dataset.detail), root);
  });
  root.querySelectorAll('[data-maps]').forEach((btn) => {
    btn.onclick = () => {
      const d = list.find((x) => x.id === Number(btn.dataset.maps));
      if (d) window.open(`https://www.google.com/maps/dir/?api=1&destination=${d.dest_lat},${d.dest_lng}`, '_blank');
    };
  });
  root.querySelectorAll('[data-wa]').forEach((btn) => {
    btn.onclick = () => {
      const d = list.find((x) => x.id === Number(btn.dataset.wa));
      const digits = String(d?.customer_phone || '').replace(/\D/g, '');
      if (!digits) {
        toast('Cliente sem telefone cadastrado.', 'error');
        return;
      }
      const phone = digits.length <= 11 ? `55${digits}` : digits;
      window.open(`https://wa.me/${phone}`, '_blank');
    };
  });
}

async function changeStatus(deliveryId, newStatus, root) {
  const doChange = async (reason = '', delivery_code) => {
    try {
      await api(`/api/deliveries/${deliveryId}/status`, {
        method: 'PATCH',
        body: { status: newStatus, cancel_reason: reason, delivery_code }
      });
      toast(`Status atualizado para ${STATUS_LABELS[newStatus]}.`);
      if (root) await render(root);
      closeModal();
    } catch (err) {
      if(newStatus==='ENTREGUE'&&err.status===428){
        const box=modal({title:'Finalizar entrega',body:'<label for="admin-code">Código de entrega do cliente</label><input class="form-input cr-pin-input" id="admin-code" inputmode="numeric" maxlength="4" autocomplete="off" placeholder="0000">',footer:'<button id="admin-complete" class="btn btn-accent">Confirmar entrega</button>'});
        const field=box.querySelector('#admin-code');
        field.oninput=()=>{field.value=field.value.replace(/[^0-9]/g,'').slice(0,4)};
        field.focus();
        box.querySelector('#admin-complete').onclick=()=>field.value.length===4?doChange('',field.value):toast('Digite os 4 números do código.','error');
        return;
      }
      toast(err.message, 'error', 6000);
    }
  };

  if (newStatus === 'CANCELADA') {
    modal({
      title: 'Cancelar entrega',
      body: `${field('Motivo do cancelamento', 'cancel-reason', { type: 'textarea', full: true })}`,
      footer: `<button class="btn btn-outline" id="cc-no">Voltar</button>
               <button class="btn btn-danger" id="cc-yes">Confirmar cancelamento</button>`
    });
    document.getElementById('cc-no').onclick = closeModal;
    document.getElementById('cc-yes').onclick = () => doChange(val('cancel-reason'));
    return;
  }
  await doChange();
}

export async function openDetailModal(deliveryId, root) {
  let data;
  try {
    data = await api(`/api/deliveries/${deliveryId}`);
  } catch (err) {
    toast(err.message, 'error');
    return;
  }
  const d = data.delivery;
  const history = data.status_history || [];
  let geometry = [];
  try {
    geometry = JSON.parse(d.route_geometry_json || '[]');
  } catch {
    geometry = [];
  }
  let returnGeometry = [];
  try {
    returnGeometry = JSON.parse(d.return_route_geometry_json || '[]');
  } catch {
    returnGeometry = [];
  }

  const action = NEXT_ACTION[d.status];
  const digits = String(d.customer_phone || '').replace(/\D/g, '');
  const waPhone = digits ? (digits.length <= 11 ? `55${digits}` : digits) : '';

  modal({
    title: `Pedido ${esc(d.order_code)} — ${esc(d.pharmacy_name)}`,
    size: 'lg',
    body: `
      <div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:14px">
        ${statusBadge(d.status)}
        <span class="status-badge status-${d.is_included_in_monthly ? 'ENTREGUE' : 'PEDIDO_COLETADO'}">
          ${d.is_included_in_monthly ? 'Inclusa na mensalidade' : money(d.final_delivery_fee)}
        </span>
        <span class="status-badge status-ENTREGA_ACEITA">${esc(BILLING_LABELS[d.billing_mode] || d.billing_mode)}</span>
      </div>

      ${d.private_pickup?`<div class="card" style="margin:12px 0"><div class="card-body"><strong>Ponto de coleta</strong><p>${esc(d.private_pickup.pickup_address)}</p><p>${esc(d.private_pickup.pickup_contact)}${d.private_pickup.pickup_phone?' · '+esc(d.private_pickup.pickup_phone):''}</p><p>${d.private_pickup.package_count} pacote(s)${d.private_pickup.weight_kg>0?' · '+d.private_pickup.weight_kg+' kg':''}</p><p>${esc(d.private_pickup.package_description)}</p><a class="btn btn-outline btn-sm" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(d.origin_lat+','+d.origin_lng)}" target="_blank" rel="noopener">Mapa da coleta</a></div></div>`:''}
      <div class="form-grid">
        <div><div class="kpi-label">Cliente</div><div style="font-weight:700">${esc(d.customer_name)}</div>
             <div class="form-hint">${esc(d.customer_phone || 'Sem telefone')}</div></div>
        <div><div class="kpi-label">Endereço</div><div style="font-weight:700">${esc(d.street)}, ${esc(d.address_number)}</div>
             <div class="form-hint">${esc(d.neighborhood || '')} ${esc(d.city)}/${esc(d.state)}</div></div>
        <div><div class="kpi-label">Solicitado por</div><div style="font-weight:700">${esc(d.requested_by_name || '—')}</div>
             <div class="form-hint">${esc(dateTimeBR(d.created_at))}</div></div>
        <div><div class="kpi-label">Tempo de espera</div><div style="font-weight:700">${
          d.delivered_at || d.cancelled_at ? 'Finalizada' : 'Em andamento'
        }</div><div class="form-hint">${esc(dateTimeBR(d.delivered_at || d.cancelled_at || d.created_at))}</div></div>
        <div><div class="kpi-label">Mercadoria a receber</div><div style="font-weight:700">${money(d.merchandise_value)}</div>
             <div class="form-hint">${esc(PAYMENT_LABELS[d.payment_method] || d.payment_method)}${
               Number(d.change_needed) > 0 ? ` · troco ${money(d.change_needed)}` : ''
             }</div></div>
        <div><div class="kpi-label">Distância / tempo</div><div style="font-weight:700">${dec(d.billed_distance_km, 2)} km</div>
             <div class="form-hint">${dec(d.estimated_duration_minutes, 0)} min · ${
               d.round_trip ? 'ida e volta' : 'somente ida'
             } · ${esc(d.routing_provider)}</div></div>
      </div>

      <div class="card" style="margin:16px 0">
        <div class="card-body" style="padding:12px 14px">
          <div class="kpi-label">Composição do cálculo (congelada nesta entrega)</div>
          <div style="font-size:0.86rem;color:var(--text-muted);margin-top:6px;line-height:1.8">
            Ida: ${dec(d.outbound_distance_meters / 1000, 2)} km · Volta: ${dec(d.return_distance_meters / 1000, 2)} km ·
            Calculada: ${dec(d.calculated_distance_km, 2)} km · Cobrada: ${dec(d.billed_distance_km, 2)} km<br>
            Tarifa aplicada: ${money(d.applied_rate)} · Taxa adicional: ${money(d.additional_fee)} ·
            Valor mínimo: ${money(d.minimum_fee)} · <strong>Valor final: ${money(d.final_delivery_fee)}</strong>
            ${Number(d.is_manual_distance) ? '<br><span style="color:#b45309;font-weight:700">Distância manual: ' + esc(d.manual_distance_reason) + '</span>' : ''}
          </div>
        </div>
      </div>

      ${d.notes ? `<p style="margin-bottom:12px"><strong>Observações:</strong> ${esc(d.notes)}</p>` : ''}
      ${d.cancel_reason ? `<p style="margin-bottom:12px;color:#b91c1c"><strong>Motivo do cancelamento:</strong> ${esc(d.cancel_reason)}</p>` : ''}

      <div class="map-box" id="detail-map" style="margin-bottom:16px"></div>

      <div class="card">
        <div class="card-header"><div class="card-title">🕐 Histórico de status</div></div>
        <div class="card-body">
          ${history.length
            ? `<table class="data-table"><thead><tr><th>Status</th><th>Data/Hora</th><th>Responsável</th><th>Observação</th></tr></thead>
              <tbody>${history
                .map(
                  (h) => `<tr><td>${statusBadge(h.new_status)}</td><td>${esc(dateTimeBR(h.created_at))}</td>
                  <td>${esc(h.changed_by_name || 'Sistema')}</td><td><small>${esc(h.notes || '')}</small></td></tr>`
                )
                .join('')}</tbody></table>`
            : emptyState('Sem histórico registrado.')}
        </div>
      </div>`,
    footer: `
      ${action ? `<button class="btn ${action.css}" id="dt-action">${action.label}</button>` : ''}
      ${d.status !== 'CANCELADA' && d.status !== 'ENTREGUE' ? '<button class="btn btn-danger" id="dt-cancel">Cancelar entrega</button>' : ''}
      ${d.private_pickup?'':'<button class="btn btn-outline" id="dt-edit">Editar informações</button>'}
      ${
        state.user?.role === 'admin' && !d.private_pickup && !d.closing_id && d.status !== 'CANCELADA'
          ? '<button class="btn btn-outline" id="dt-manual-distance">📐 Confirmar distância manual</button>'
          : ''
      }
      <button class="btn btn-outline" id="dt-gmaps">🗺️ Navegar (Google Maps)</button>
      ${waPhone ? `<a class="btn btn-accent" href="https://wa.me/${waPhone}" target="_blank" rel="noopener">💬 WhatsApp do cliente</a>` : ''}`
  });

  const mapEl = document.getElementById('detail-map');
  if (mapEl) {
    const picker = createPickerMap('detail-map', {
      lat: Number(d.dest_lat),
      lng: Number(d.dest_lng),
      zoom: 15
    });
    if (picker && Array.isArray(geometry) && geometry.length > 1) {
      picker.drawRoute(geometry, returnGeometry);
    }
  }

  const manualBtn = document.getElementById('dt-manual-distance');
  if (manualBtn) {
    manualBtn.onclick = async () => {
      const km = window.prompt(
        'Distância REAL em km (somente quando o provedor de rotas estiver indisponível):',
        String(Number(d.billed_distance_km || 0).toFixed(2)).replace('.', ',')
      );
      if (km === null) return;
      const reason = window.prompt('Motivo da confirmação manual (fica registrado na auditoria):', '');
      if (reason === null) return;
      try {
        await api(`/api/deliveries/${d.id}/manual-distance`, {
          method: 'POST',
          body: { distance_km: km, reason }
        });
        toast('Distância confirmada manualmente e registrada na auditoria.', 'success', 7000);
        closeModal();
        if (root) render(root);
        openDeliveryDetail(d.id);
      } catch (err) {
        toast(err.message, 'error', 8000);
      }
    };
  }

  document.getElementById('dt-gmaps').onclick = () =>
    window.open(`https://www.google.com/maps/dir/?api=1&destination=${d.dest_lat},${d.dest_lng}`, '_blank');

  if (action) {
    document.getElementById('dt-action').onclick = async () => {
      await changeStatus(d.id, action.next, root);
      closeModal();
      if (root) render(root);
    };
  }
  document.getElementById('dt-cancel')?.addEventListener('click', async () => {
    await changeStatus(d.id, 'CANCELADA', root);
  });
  if(document.getElementById('dt-edit'))document.getElementById('dt-edit').onclick = () => openEditModal(d, root);
}

async function openEditModal(d, root) {
  modal({
    title: `Editar entrega ${esc(d.order_code)}`,
    size: 'lg',
    body: `
      <div class="form-grid">
        ${field('Nome do cliente', 'ed-name', { value: d.customer_name, required: true })}
        ${field('Telefone', 'ed-phone', { value: d.customer_phone })}
        ${field('Endereço / Rua', 'ed-street', { value: d.street, required: true })}
        ${field('Número', 'ed-number', { value: d.address_number })}
        ${field('Bairro', 'ed-neighborhood', { value: d.neighborhood })}
        ${field('Complemento', 'ed-complement', { value: d.complement })}
        ${field('Ponto de referência', 'ed-reference', { value: d.reference_point })}
        ${field('Valor da mercadoria (R$)', 'ed-merchandise', { type: 'num', value: numInput(d.merchandise_value) })}
        ${field('Troco necessário (R$)', 'ed-change', { type: 'num', value: numInput(d.change_needed) })}
        ${field('Pagamento', 'ed-payment', {
          options: Object.entries(PAYMENT_LABELS).map(([value, label]) => ({ value, label })),
          value: d.payment_method
        })}
        ${field('Observações', 'ed-notes', { type: 'textarea', value: d.notes, full: true })}
        ${field('Latitude', 'ed-lat', { type: 'num', value: numInput(d.dest_lat) })}
        ${field('Longitude', 'ed-lng', { type: 'num', value: numInput(d.dest_lng) })}
      </div>
      <div class="map-box" id="edit-map" style="margin-top:14px"></div>
      <p class="form-hint" style="margin-top:8px">Ao alterar endereço ou marcador, a distância e o valor são recalculados pelas ruas pelo servidor e a alteração é registrada no histórico.</p>`,
    footer: `<button class="btn btn-outline" id="ed-cancel">Cancelar</button>
             <button class="btn btn-accent" id="ed-save">Salvar alterações</button>`
  });

  const picker = createPickerMap('edit-map', { lat: Number(d.dest_lat), lng: Number(d.dest_lng), zoom: 16 });
  if (picker) {
    const original = picker.getPosition;
    picker.getPosition = original;
    const marker = picker.marker;
    marker.on('dragend', () => {
      const p = marker.getLatLng();
      document.getElementById('ed-lat').value = numInput(Number(p.lat.toFixed(6)));
      document.getElementById('ed-lng').value = numInput(Number(p.lng.toFixed(6)));
    });
  }

  document.getElementById('ed-cancel').onclick = closeModal;
  document.getElementById('ed-save').onclick = async () => {
    const btn = document.getElementById('ed-save');
    btn.disabled = true;
    btn.textContent = 'Salvando...';
    try {
      const res = await api(`/api/deliveries/${d.id}`, {
        method: 'PUT',
        body: {
          customer_name: val('ed-name'),
          customer_phone: val('ed-phone'),
          street: val('ed-street'),
          address_number: val('ed-number'),
          neighborhood: val('ed-neighborhood'),
          complement: val('ed-complement'),
          reference_point: val('ed-reference'),
          merchandise_value: val('ed-merchandise'),
          change_needed: val('ed-change'),
          payment_method: val('ed-payment'),
          notes: val('ed-notes'),
          dest_lat: val('ed-lat'),
          dest_lng: val('ed-lng')
        }
      });
      toast(res.recalculated ? 'Entrega atualizada e distância recalculada.' : 'Entrega atualizada.');
      closeModal();
      if (root) await render(root);
    } catch (err) {
      toast(err.message, 'error', 6000);
      btn.disabled = false;
      btn.textContent = 'Salvar alterações';
    }
  };
}
