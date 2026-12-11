// =============================================================================
// CR JORNADA ENTREGAS — MAPAS INTERATIVOS (LEAFLET + OPENSTREETMAP)
// Marcador ajustável, busca de endereço e visualização do trajeto pelas ruas
// =============================================================================

import { api, esc, state } from './core.js';

const DEFAULT_CENTER = [-17.1653, -40.3306]; // Itanhém — Bahia

let tileLayerWarned = false;

export function createPickerMap(container, { lat, lng, onPick, zoom = 16 } = {}) {
  const el = document.getElementById(container);
  if (!el || !window.L) return null;

  el.innerHTML = '';
  const start = Number.isFinite(Number(lat)) && Number.isFinite(Number(lng)) ? [Number(lat), Number(lng)] : DEFAULT_CENTER;
  const map = L.map(el, { zoomControl: true, attributionControl: true }).setView(start, zoom);

  const tiles = window.crjAddBasemap ? window.crjAddBasemap(map) : L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {maxZoom:19,attribution:'&copy; OpenStreetMap (ODbL)'}).addTo(map);
  tiles.on('tileerror', () => {
    if (!tileLayerWarned) {
      tileLayerWarned = true;
      const note = document.createElement('div');
      note.style.cssText =
        'position:absolute;bottom:6px;left:6px;right:6px;background:rgba(10,25,47,.86);color:#fff;font-size:10px;padding:5px 8px;border-radius:6px;z-index:500';
      note.textContent = 'Mapa base indisponível neste ambiente (sem rede). O marcador e as coordenadas continuam funcionando.';
      el.appendChild(note);
      setTimeout(() => note.remove(), 8000);
    }
  });


  const marker = L.marker(start, { draggable: true, icon: L.divIcon({className:'cr-picker-pin',html:'<span></span>',iconSize:[34,42],iconAnchor:[17,39]}) }).addTo(map);
  let accuracyCircle=null;
  const routeLayer = L.layerGroup().addTo(map);

  const report = () => {
    if(accuracyCircle){map.removeLayer(accuracyCircle);accuracyCircle=null;}
    const p = marker.getLatLng();
    if (typeof onPick === 'function') onPick(Number(p.lat.toFixed(6)), Number(p.lng.toFixed(6)));
  };

  marker.on('dragend', report);
  map.on('click', (e) => {
    marker.setLatLng(e.latlng);
    report();
  });

  // força recálculo de dimensões quando inserido em contêiner dinâmico
  setTimeout(() => map.invalidateSize(), 220);

  return {
    map,
    marker,
    setPosition(newLat, newLng, { pan = true } = {}) {
      if (!Number.isFinite(Number(newLat)) || !Number.isFinite(Number(newLng))) return;
      marker.setLatLng([Number(newLat), Number(newLng)]);
      if (pan) map.setView([Number(newLat), Number(newLng)], Math.max(map.getZoom(), 16));
      setTimeout(() => map.invalidateSize(), 120);
    },
    setAccuracy(meters){if(accuracyCircle){map.removeLayer(accuracyCircle);accuracyCircle=null;}if(typeof meters==='number'&&Number.isFinite(meters)&&meters>0){accuracyCircle=L.circle(marker.getLatLng(),{radius:meters,color:'#2563eb',weight:1,fillOpacity:.12,interactive:false}).addTo(map);}},
    getPosition() {
      const p = marker.getLatLng();
      return { lat: Number(p.lat.toFixed(6)), lng: Number(p.lng.toFixed(6)) };
    },
    drawRoute(outbound = [], returnCoords = []) {
      routeLayer.clearLayers();
      if (Array.isArray(outbound) && outbound.length > 1) {
        L.polyline(outbound, { color: '#10b981', weight: 5, opacity: 0.9 }).addTo(routeLayer);
      }
      if (Array.isArray(returnCoords) && returnCoords.length > 1) {
        L.polyline(returnCoords, { color: '#2563eb', weight: 4, dashArray: '8 8', opacity: 0.85 }).addTo(routeLayer);
      }
      if (Array.isArray(outbound) && outbound.length > 1) {
        try {
          map.fitBounds(L.latLngBounds(outbound), { padding: [28, 28] });
        } catch {
          /* ignora */
        }
      }
    },
    destroy() {
      map.remove();
    }
  };
}

export function attachAddressSearch({ inputId, listId, city, stateAbbr, onSelect }) {
  const input = document.getElementById(inputId);
  const list = document.getElementById(listId);
  if (!input || !list) return;

  let timer = null;
  let items = [];

  const hide = () => {
    list.style.display = 'none';
    list.innerHTML = '';
  };

  const renderList = (results, hint) => {
    items = results || [];
    if (!items.length) {
      list.innerHTML = `<div class="autocomplete-option" style="cursor:default;color:#64748b">${
        esc(hint || 'Endereço não encontrado. Toque no mapa para marcar o local exato do cliente.')
      }</div>`;
      list.style.display = 'block';
      return;
    }
    list.innerHTML = items
      .map(
        (it, idx) =>
          `<div class="autocomplete-option" data-idx="${idx}"><strong>${esc(it.street || it.label)}</strong><br><small style="color:#64748b">${esc(
            `${it.neighborhood ? it.neighborhood + ' — ' : ''}${it.city || city}/${it.state || stateAbbr}`
          )}</small></div>`
      )
      .join('');
    list.style.display = 'block';
    list.querySelectorAll('.autocomplete-option[data-idx]').forEach((node) => {
      node.onclick = () => {
        const it = items[Number(node.dataset.idx)];
        if (it) {
          input.value = it.street || it.label || '';
          if (typeof onSelect === 'function') onSelect(it);
        }
        hide();
      };
    });
  };

  input.addEventListener('input', () => {
    const q = input.value.trim();
    clearTimeout(timer);
    if (q.length < 3) {
      hide();
      return;
    }
    timer = setTimeout(async () => {
      try {
        const data = await api(
          `/api/maps/search?q=${encodeURIComponent(q)}&city=${encodeURIComponent(city || 'Itanhém')}&state=${encodeURIComponent(
            stateAbbr || 'BA'
          )}`
        );
        const results = [{ label: q, street: q, neighborhood: '', city, state: stateAbbr, lat: null, lng: null }, ...(data.results || [])];
        renderList(results, data.manual_selection_hint);
      } catch {
        hide();
      }
    }, 420);
  });

  document.addEventListener('click', (ev) => {
    if (!list.contains(ev.target) && ev.target !== input) hide();
  });
}

export async function calculateRoutePreview({ pharmacyId, destLat, destLng, manualDistance = null }) {
  const body = { dest_lat: destLat, dest_lng: destLng };
  if (pharmacyId) body.pharmacy_id = Number(pharmacyId);
  if (manualDistance !== null && manualDistance !== '' && state.user?.role === 'admin') {
    body.manual_distance_km = manualDistance;
    body.manual_distance_reason = 'Confirmação manual do administrador (API de rotas indisponível)';
  }
  return api('/api/maps/calculate-route', { method: 'POST', body });
}
