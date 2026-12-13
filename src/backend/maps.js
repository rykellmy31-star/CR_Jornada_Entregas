import {parseAddress,filterExternalAddresses} from '../../public/js/address-search.js';
// =============================================================================
// CR JORNADA ENTREGAS — MAPAS E ROTAS (INTEGRAÇÃO REAL, SEM DISTÂNCIAS FICTÍCIAS)
// -----------------------------------------------------------------------------
// Fontes de dados reais utilizadas (todas gratuitas e com uso comercial permitido
// dentro das respectivas políticas):
//
//   • OpenStreetMap (ODbL)  — base cartográfica e geocodificação via Nominatim
//   • OSRM (BSD 2-Clause)   — roteamento motorizado; usar servidor próprio em produção
//   • OpenRouteService      — roteamento alternativo mediante chave gratuita do operador
//
// REGRAS INVIOLÁVEIS DESTE MÓDULO:
//   1. NUNCA calcular tarifa por distância em linha reta.
//   2. NUNCA gerar, estimar ou simular distância/duração quando o provedor falhar.
//   3. NUNCA usar malha viária embutida no código com metragens cadastradas à mão.
//   4. Em caso de indisponibilidade, retornar erro explícito — a confirmação manual
//      da distância é exclusiva do administrador e fica registrada em auditoria.
//   5. Todo resultado retornado por este módulo vem de cache (consulta real anterior)
//      ou de resposta real de um provedor de roteamento.
// =============================================================================

const NOMINATIM_URL = 'https://nominatim.openstreetmap.org';
const OVERPASS_URL = 'https://overpass-api.de/api/interpreter';
const USER_AGENT = 'CR-Jornada-Entregas/1.0 (+contato: administrador do sistema)';

// Política do Nominatim: no máximo 1 requisição por segundo por aplicação.
const NOMINATIM_MIN_INTERVAL_MS = 1100;
let lastNominatimCallAt = 0;

// Caches em memória apenas para reduzir latência dentro da mesma instância.
// O cache definitivo é persistido no banco (route_cache / geocode_cache).
const MEMORY_ROUTE_TTL_MS = 10 * 60 * 1000;
const memoryRouteCache = new Map();

function round5(value) {
  return Number(Number(value).toFixed(5));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function throttleNominatim() {
  const elapsed = Date.now() - lastNominatimCallAt;
  if (elapsed < NOMINATIM_MIN_INTERVAL_MS) {
    await sleep(NOMINATIM_MIN_INTERVAL_MS - elapsed);
  }
  lastNominatimCallAt = Date.now();
}

async function logMapError(db, provider, endpoint, message) {
  try {
    await db
      .prepare('INSERT INTO maps_error_logs (provider, endpoint, error_message) VALUES (?, ?, ?)')
      .bind(String(provider), String(endpoint), String(message).slice(0, 500))
      .run();
  } catch {
    /* registro de log não pode interromper o fluxo operacional */
  }
}

/**
 * Verifica e incrementa as cotas de uso da API de mapas.
 * Retorna { allowed, warning } — quando `allowed = false` o chamador DEVE abortar
 * a consulta externa (nenhuma distância é inventada).
 */
export async function checkAndIncrementMapQuota(db, increment = 1) {
  const todayStr = new Date().toISOString().slice(0, 10);
  const cfg = await db.prepare('SELECT * FROM api_configurations WHERE id = 1').first();
  if (!cfg) return { allowed: true, warning: null };

  let reqToday = Number(cfg.maps_requests_today) || 0;
  let reqMonth = Number(cfg.maps_requests_month) || 0;
  const lastReset = cfg.maps_last_reset_date || '';

  if (lastReset !== todayStr) {
    reqToday = 0;
    if (lastReset.slice(0, 7) !== todayStr.slice(0, 7)) reqMonth = 0;
  }

  const dailyLimit = Number(cfg.maps_daily_limit) || 2000;
  const monthlyLimit = Number(cfg.maps_monthly_limit) || 40000;
  const thresholdPct = Number(cfg.maps_alert_threshold_pct) || 80;

  if (reqToday + increment > dailyLimit || reqMonth + increment > monthlyLimit) {
    await logMapError(
      db,
      cfg.maps_provider || 'maps',
      'quota_check',
      `Limite gratuito atingido (hoje ${reqToday}/${dailyLimit}; mês ${reqMonth}/${monthlyLimit}).`
    );
    return {
      allowed: false,
      reason: `Limite gratuito configurado da API de mapas atingido (${reqToday}/${dailyLimit} consultas hoje). Nenhuma distância foi gerada — o administrador pode confirmar a distância manualmente.`,
      warning: 'LIMITE_ATINGIDO'
    };
  }

  reqToday += increment;
  reqMonth += increment;

  await db
    .prepare(
      `UPDATE api_configurations
       SET maps_requests_today = ?, maps_requests_month = ?, maps_last_reset_date = ?, updated_at = datetime('now')
       WHERE id = 1`
    )
    .bind(reqToday, reqMonth, todayStr)
    .run();

  let warning = null;
  const dailyPct = (reqToday / dailyLimit) * 100;
  if (dailyPct >= thresholdPct) {
    warning = `Atenção: uso da API de mapas em ${dailyPct.toFixed(1)}% do limite diário gratuito (${reqToday}/${dailyLimit}).`;
  }

  return { allowed: true, warning, requests_today: reqToday, requests_month: reqMonth };
}

// -----------------------------------------------------------------------------
// PROVEDOR 1 — OpenRouteService (driving-car), chave gratuita do operador
// -----------------------------------------------------------------------------
async function fetchOpenRouteServiceRoute(db, cfg, originLat, originLng, destLat, destLng) {
  const apiKey = String(cfg?.maps_api_key || '').trim();
  if (!apiKey) return null;

  const base = String(cfg?.maps_base_url || 'https://api.openrouteservice.org').replace(/\/$/, '');
  const endpoint = `${base}/v2/directions/driving-car/geojson`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: apiKey,
        'Content-Type': 'application/json',
        Accept: 'application/geo+json'
      },
      body: JSON.stringify({
        coordinates: [
          [originLng, originLat],
          [destLng, destLat]
        ],
        instructions: false,
        units: 'm'
      }),
      signal: controller.signal
    });

    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      await logMapError(db, 'openrouteservice', '/v2/directions/driving-car', `HTTP ${resp.status}: ${errText.slice(0, 200)}`);
      return null;
    }

    const data = await resp.json();
    const feature = data?.features?.[0];
    const summary = feature?.properties?.summary;
    const coords = feature?.geometry?.coordinates || [];

    if (!summary || typeof summary.distance !== 'number' || !Number.isFinite(summary.distance)) {
      await logMapError(db, 'openrouteservice', '/v2/directions/driving-car', 'Resposta sem distância válida.');
      return null;
    }

    return {
      distance_meters: Math.round(summary.distance),
      duration_seconds: Math.round(
        typeof summary.duration === 'number' && Number.isFinite(summary.duration) ? summary.duration : 0
      ),
      geometry: coords.map((c) => [c[1], c[0]]),
      provider: 'openrouteservice'
    };
  } catch (err) {
    await logMapError(db, 'openrouteservice', '/v2/directions/driving-car', String(err?.message || err));
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// -----------------------------------------------------------------------------
// PROVEDOR 2 — OSRM (Open Source Routing Machine), perfil motorizado "driving"
// -----------------------------------------------------------------------------
async function fetchOsrmRoute(db, cfg, originLat, originLng, destLat, destLng) {
  const base = String(cfg?.osrm_base_url || 'https://router.project-osrm.org').trim().replace(/\/$/, '');
  if (!base) return null;

  const url = `${base}/route/v1/driving/${originLng},${originLat};${destLng},${destLat}?overview=full&geometries=geojson&alternatives=false&steps=false`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const headers = { 'User-Agent': USER_AGENT };
    // A chave OSRM dedicada só sai para o domínio próprio, nunca para o servidor público.
    if (cfg?.maps_provider === 'osrm' && new URL(base).origin === 'https://rotas.crjornada.com') {
      const key = String(cfg?.maps_api_key || '').trim();
      if (key) headers.Authorization = 'Bearer ' + key;
    }
    // Workers with older compatibility dates support manual redirects; never forward the API key to another URL.
    const resp = await fetch(url, { headers, redirect: 'manual', signal: controller.signal });
    if (resp.status >= 300 && resp.status < 400) {
      await logMapError(db, 'osrm', '/route/v1/driving', 'Redirecionamento HTTP ' + resp.status + ' bloqueado por segurança.');
      return null;
    }

    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      await logMapError(db, 'osrm', '/route/v1/driving', `HTTP ${resp.status}: ${errText.slice(0, 200)}`);
      return null;
    }

    const data = await resp.json();
    const route = data?.routes?.[0];

    if (data?.code !== 'Ok' || !route || typeof route.distance !== 'number' || !Number.isFinite(route.distance)) {
      await logMapError(db, 'osrm', '/route/v1/driving', `Resposta inválida (code=${data?.code || 'desconhecido'}).`);
      return null;
    }

    const coords = route.geometry?.coordinates || [];
    return {
      distance_meters: Math.round(route.distance),
      duration_seconds: Math.round(Number.isFinite(route.duration) ? route.duration : 0),
      geometry: coords.map((c) => [c[1], c[0]]),
      provider: 'osrm'
    };
  } catch (err) {
    await logMapError(db, 'osrm', '/route/v1/driving', String(err?.message || err));
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Calcula UMA perna de rota real pelas ruas (ida OU volta).
 * Ordem: cache persistente → OpenRouteService → OSRM → erro explícito.
 * Não existe qualquer geração artificial de distância.
 */
async function calculateSingleLegStreetRoute(db, originLat, originLng, destLat, destLng) {
  const oLat = round5(originLat);
  const oLng = round5(originLng);
  const dLat = round5(destLat);
  const dLng = round5(destLng);

  if (![oLat, oLng, dLat, dLng].every((v) => Number.isFinite(v))) {
    return { ok: false, api_unavailable: true, error: 'Coordenadas inválidas para cálculo de rota.' };
  }

  const cacheKey = `${oLat},${oLng}->${dLat},${dLng}`;
  const cfg = await db.prepare('SELECT * FROM api_configurations WHERE id = 1').first();

  const provider = String(cfg?.maps_provider || 'osrm');
  const knownProviders = ['osrm', 'openrouteservice', 'openrouteservice_or_osrm', 'manual_only'];

  // Provedor desconhecido: abortar (nunca cair em cálculo local/fictício)
  if (!knownProviders.includes(provider)) {
    await logMapError(db, provider, '/directions', 'Provedor de mapas inválido ou não suportado.');
    return {
      ok: false,
      api_unavailable: true,
      config_error: true,
      error: `Provedor de mapas inválido ("${provider}"). Configure OSRM, OpenRouteService ou o modo somente manual no painel de mapas. Nenhuma distância foi gerada.`
    };
  }

  // Modo "somente manual": operador optou por não usar provedor automático.
  if (provider === 'manual_only') {
    await logMapError(db, 'manual_only', '/directions', 'Modo somente manual ativo: nenhuma consulta externa realizada.');
    return {
      ok: false,
      api_unavailable: true,
      error:
        'A integração automática de rotas está desativada (modo somente manual). O administrador pode informar/confirmar a distância manualmente.'
    };
  }

  // 1. Cache persistente (resultado real obtido anteriormente)
  const cached = await db.prepare('SELECT * FROM route_cache WHERE cache_key = ?').bind(cacheKey).first();
  if (cached) {
    await db.prepare('UPDATE api_configurations SET maps_cache_hits = maps_cache_hits + 1 WHERE id = 1').run();
    let geometry = [];
    try {
      geometry = JSON.parse(cached.geometry_json || '[]');
    } catch {
      geometry = [];
    }
    return {
      ok: true,
      from_cache: true,
      distance_meters: Number(cached.distance_meters),
      duration_seconds: Number(cached.duration_seconds),
      geometry,
      provider: `${cached.provider}_cache`
    };
  }

  // 2. Cache em memória (janela curta, mesma instância)
  const memKey = cacheKey;
  const mem = memoryRouteCache.get(memKey);
  if (mem && Date.now() - mem.at < MEMORY_ROUTE_TTL_MS) {
    return { ...mem.value, from_cache: true, provider: `${mem.value.provider}_cache` };
  }

  // 3. Cota gratuita
  const quota = await checkAndIncrementMapQuota(db, 1);
  if (!quota.allowed) {
    return { ok: false, api_unavailable: true, quota_exceeded: true, error: quota.reason };
  }

  // 4. Provedores reais, conforme configuração do administrador
  let routeResult = null;

  if (provider === 'openrouteservice' || provider === 'openrouteservice_or_osrm') {
    routeResult = await fetchOpenRouteServiceRoute(db, cfg, oLat, oLng, dLat, dLng);
  }
  if (!routeResult && provider !== 'openrouteservice') {
    routeResult = await fetchOsrmRoute(db, cfg, oLat, oLng, dLat, dLng);
  }

  // 5. Nenhum provedor respondeu → erro explícito (SEM distância artificial)
  if (!routeResult) {
    await logMapError(
      db,
      provider,
      '/route',
      'Nenhum provedor de roteamento retornou trajeto válido para as coordenadas informadas.'
    );
    return {
      ok: false,
      api_unavailable: true,
      error:
        'Não foi possível calcular o trajeto real pelas ruas (provedor de rotas indisponível). Nenhuma distância foi gerada. O administrador pode informar/confirmar a distância manualmente, com registro em auditoria.'
    };
  }

  // 6. Persiste cache (somente resultado real)
  try {
    await db
      .prepare(
        `INSERT OR REPLACE INTO route_cache
         (cache_key, origin_lat, origin_lng, dest_lat, dest_lng, distance_meters, duration_seconds, geometry_json, provider)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        cacheKey,
        oLat,
        oLng,
        dLat,
        dLng,
        routeResult.distance_meters,
        routeResult.duration_seconds,
        JSON.stringify(routeResult.geometry || []),
        routeResult.provider
      )
      .run();
  } catch {
    /* falha de cache não invalida o resultado real obtido */
  }

  memoryRouteCache.set(memKey, { at: Date.now(), value: routeResult });

  return {
    ok: true,
    from_cache: false,
    distance_meters: routeResult.distance_meters,
    duration_seconds: routeResult.duration_seconds,
    geometry: routeResult.geometry,
    provider: routeResult.provider,
    quota_warning: quota.warning
  };
}

/**
 * Calcula a rota completa: ida e, quando contratado, a volta como perna separada.
 * A volta é consultada de forma independente (pode diferir da ida por mão de direção).
 */
export async function calculateFullStreetRoute(db, { originLat, originLng, destLat, destLng, roundTrip = false }) {
  const outbound = await calculateSingleLegStreetRoute(db, originLat, originLng, destLat, destLng);
  if (!outbound.ok) return outbound;

  let returnLeg = null;
  if (roundTrip) {
    returnLeg = await calculateSingleLegStreetRoute(db, destLat, destLng, originLat, originLng);
    if (!returnLeg.ok) return returnLeg;
  }

  const outboundMeters = outbound.distance_meters;
  const returnMeters = roundTrip && returnLeg ? returnLeg.distance_meters : 0;
  const totalMeters = outboundMeters + returnMeters;
  const totalDurationSeconds = outbound.duration_seconds + (roundTrip && returnLeg ? returnLeg.duration_seconds : 0);

  return {
    ok: true,
    provider: outbound.provider,
    from_cache: Boolean(outbound.from_cache && (!roundTrip || returnLeg?.from_cache)),
    outbound_distance_meters: outboundMeters,
    outbound_distance_km: Number((outboundMeters / 1000).toFixed(3)),
    return_distance_meters: returnMeters,
    return_distance_km: Number((returnMeters / 1000).toFixed(3)),
    billed_distance_meters: totalMeters,
    billed_distance_km: Number((totalMeters / 1000).toFixed(3)),
    estimated_duration_minutes: Math.max(1, Math.round(totalDurationSeconds / 60)),
    outbound_geometry: outbound.geometry || [],
    return_geometry: roundTrip && returnLeg ? returnLeg.geometry || [] : [],
    quota_warning: outbound.quota_warning || returnLeg?.quota_warning || null
  };
}

// -----------------------------------------------------------------------------
// GEOCODIFICAÇÃO REAL — Nominatim (OpenStreetMap) com cache e limite de 1 req/s
// -----------------------------------------------------------------------------
async function fetchNominatim(db, query, { city = 'Itanhém', state = 'BA', structured = null, limit = 6, strict = false } = {}) {
  const params = new URLSearchParams({
    format: 'jsonv2',
    addressdetails: '1',
    limit: String(limit),
    countrycodes: 'br',
    'accept-language': 'pt-BR'
  });

  if (structured) {
    params.set('street', structured.street || '');
    params.set('city', structured.city || city);
    params.set('state', structured.state || state);
    params.set('country', 'Brasil');
  } else {
    params.set('q', query);
  }

  await throttleNominatim();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const resp = await fetch(`${NOMINATIM_URL}/search?${params.toString()}`, {
      headers: { 'User-Agent': USER_AGENT, 'Accept-Language': 'pt-BR' },
      signal: controller.signal
    });

    if (!resp.ok) {
      await logMapError(db, 'nominatim', '/search', `HTTP ${resp.status}`);
      return [];
    }

    const items = await resp.json();
    if (!Array.isArray(items)) return [];

    return items
      .map((item) => ({
        label: item.display_name,
        street: item.address?.road || item.address?.pedestrian || item.address?.footway || item.address?.residential || (strict?'':item.name || query),
        house_number: item.address?.house_number || '',
        neighborhood: item.address?.suburb || item.address?.neighbourhood || item.address?.city_district || '',
        city: item.address?.city || item.address?.town || item.address?.municipality || (strict?'':city),
        state: item.address?.state_code || item.address?.state || state,
        postal_code: item.address?.postcode || '',
        lat: Number(item.lat),
        lng: Number(item.lon),
        accuracy: item.address?.house_number ? 'numero' : 'logradouro',
        source: 'nominatim_openstreetmap'
      }))
      .filter((item) => Number.isFinite(item.lat) && Number.isFinite(item.lng));
  } catch (err) {
    await logMapError(db, 'nominatim', '/search', String(err?.message || err));
    return [];
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Complemento para cidades pequenas: consulta o Overpass API (dados reais do OSM)
 * para localizar o eixo de um logradouro pelo nome dentro do município.
 * Retorna apenas dados existentes no OpenStreetMap — nada é inventado.
 */
async function fetchOverpassStreet(db, streetName, { city = 'Itanhém', state = 'BA' } = {}) {
  const safeName = String(streetName || '').replace(/["\\]/g, '').trim();
  if (safeName.length < 3) return [];

  const areaQuery = `
    [out:json][timeout:12];
    area["name"="${city}"]["boundary"="administrative"]->.a;
    (
      way(area.a)["highway"]["name"~"${safeName}",i];
    );
    out center tags 6;
  `;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const resp = await fetch(OVERPASS_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': USER_AGENT },
      body: `data=${encodeURIComponent(areaQuery)}`,
      signal: controller.signal
    });
    if (!resp.ok) {
      await logMapError(db, 'overpass', '/interpreter', `HTTP ${resp.status}`);
      return [];
    }
    const data = await resp.json();
    const elements = Array.isArray(data?.elements) ? data.elements : [];

    const seen = new Set();
    const results = [];
    for (const el of elements) {
      const name = el.tags?.name;
      const lat = el.center?.lat;
      const lng = el.center?.lon;
      if (!name || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      if (seen.has(name.toLowerCase())) continue;
      seen.add(name.toLowerCase());
      results.push({
        label: `${name}, ${city} - ${state} (eixo do logradouro no OpenStreetMap)`,
        street: name,
        house_number: '',
        neighborhood: el.tags?.suburb || '',
        city,
        state,
        lat,
        lng,
        accuracy: 'logradouro',
        source: 'overpass_openstreetmap',
        requires_marker_confirmation: true
      });
    }
    return results;
  } catch (err) {
    await logMapError(db, 'overpass', '/interpreter', String(err?.message || err));
    return [];
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Busca de endereços com sugestões (cache → Nominatim livre → Nominatim estruturado
 * → Overpass para nome de logradouro). Nunca retorna coordenadas fabricadas.
 */
export async function searchAddresses(db, queryText, city = 'Itanhém', state = 'BA', {strict=false}={}) {
  const query = String(queryText || '').trim();
  if (query.length < 3) {
    return { results: [], not_found: false, hint: 'Digite ao menos 3 caracteres para buscar o endereço.' };
  }

  const cacheKey = `${strict?'strict-v3|':''}${query.toLowerCase()}|${city.toLowerCase()}|${state.toLowerCase()}`;
  const cached = await db.prepare('SELECT results_json FROM geocode_cache WHERE query_key = ?').bind(cacheKey).first();
  if (cached) {
    try {
      const parsed = JSON.parse(cached.results_json);
      if (Array.isArray(parsed) && parsed.length > 0) {
        const results=strict?filterExternalAddresses(parsed,query,city):parsed;
        if(results.length)return { results, source: 'cache' };
      }
    } catch {
      /* cache corrompido: segue para consulta real */
    }
  }

  const cfg = await db.prepare('SELECT * FROM api_configurations WHERE id = 1').first();
  if (cfg?.maps_provider === 'manual_only') {
    return {
      results: [],
      not_found: true,
      source: 'manual_only',
      manual_selection_hint:
        'A busca automática de endereços está desativada (modo somente manual). Toque no mapa para marcar o local exato do cliente.'
    };
  }

  const quota = await checkAndIncrementMapQuota(db, 1);
  if (!quota.allowed) {
    return {
      results: [],
      not_found: true,
      source: 'quota',
      manual_selection_hint:
        'Limite gratuito de consultas de mapas atingido. Selecione manualmente a localização exata do cliente no mapa.'
    };
  }

  const hasNumber = /\d/.test(query);
  const streetOnly = strict?parseAddress(query).street:query.replace(/\s*\d+\s*/g, ' ').trim();

  let results = await fetchNominatim(db, `${query}, ${city}, ${state}, Brasil`, { city, state, strict });

  if(strict)results=filterExternalAddresses(results,query,city);
  if (results.length === 0) {
    results = await fetchNominatim(db, '', {
      city,
      state,
      strict,
      structured: { street: strict?[parseAddress(query).street,parseAddress(query).number].filter(Boolean).join(' '):query, city, state }
    });
  }

  if(strict)results=filterExternalAddresses(results,query,city);
  if (results.length === 0 && streetOnly.length >= 3) {
    results = await fetchNominatim(db, `${streetOnly}, ${city}, ${state}, Brasil`, { city, state, limit: 4, strict });
  }

  if(strict)results=filterExternalAddresses(results,query,city);
  if (results.length === 0) {
    results = await fetchOverpassStreet(db, streetOnly || query, { city, state });
  }

  if(strict)results=filterExternalAddresses(results,query,city);
  if (results.length > 0) {
    try {
      await db
        .prepare('INSERT OR REPLACE INTO geocode_cache (query_key, results_json) VALUES (?, ?)')
        .bind(cacheKey, JSON.stringify(results.slice(0, 8)))
        .run();
    } catch {
      /* cache é otimização, não requisito */
    }
  }

  const notFound = results.length === 0;
  return {
    results: results.slice(0, 8),
    source: notFound ? 'none' : results[0]?.source || 'nominatim_openstreetmap',
    not_found: notFound,
    requires_marker_confirmation: results.some((r) => !hasNumber || r.requires_marker_confirmation),
    manual_selection_hint: notFound
      ? 'Endereço não encontrado nas bases do OpenStreetMap. Toque no mapa (ou arraste o marcador) para marcar o local exato do cliente — a distância real será calculada a partir desse ponto.'
      : 'Confira no mapa se o marcador está no ponto exato do cliente. Ajuste arrastando se necessário.'
  };
}

/**
 * Teste de conectividade real com os provedores configurados.
 * Retorna o resultado efetivo — sem simulação.
 */
export async function testMapProviders(db) {
  const cfg = await db.prepare('SELECT * FROM api_configurations WHERE id = 1').first();
  const provider = String(cfg?.maps_provider || 'osrm');

  // Coordenadas reais de Itanhém-BA usadas apenas como ponto de teste de conectividade.
  const origin = { lat: -17.1653, lng: -40.3306 };
  const dest = { lat: -17.1612, lng: -40.3272 };

  const results = {};

  if (provider === 'openrouteservice' || provider === 'openrouteservice_or_osrm') {
    const ors = await fetchOpenRouteServiceRoute(db, cfg, origin.lat, origin.lng, dest.lat, dest.lng);
    results.openrouteservice = ors
      ? { ok: true, distance_meters: ors.distance_meters, duration_seconds: ors.duration_seconds }
      : { ok: false, error: cfg?.maps_api_key ? 'Sem resposta válida do OpenRouteService.' : 'Chave da API não configurada.' };
  }

  if (provider !== 'openrouteservice') {
    const osrm = await fetchOsrmRoute(db, cfg, origin.lat, origin.lng, dest.lat, dest.lng);
    results.osrm = osrm
      ? { ok: true, distance_meters: osrm.distance_meters, duration_seconds: osrm.duration_seconds }
      : { ok: false, error: 'Sem resposta válida do servidor OSRM configurado.' };
  }

  const anyOk = Object.values(results).some((r) => r.ok);
  return { ok: anyOk, provider, results };
}

export function clearMemoryRouteCache() {
  memoryRouteCache.clear();
}

/** Geocodificação reversa: identifica endereço real sem alterar o ponto selecionado. */
export async function reverseAddress(db,lat,lng){
 if(!Number.isFinite(lat)||!Number.isFinite(lng)||Math.abs(lat)>90||Math.abs(lng)>180)return {ok:false,address:'',error:'Coordenadas inválidas.'};
 const key='reverse:v1:'+round5(lat)+':'+round5(lng);
 const cached=await db.prepare("SELECT results_json FROM geocode_cache WHERE query_key=? AND created_at>=datetime('now','-30 days')").bind(key).first();
 if(cached)try{const data=JSON.parse(cached.results_json);if(data.ok&&data.address)return data}catch{}
 const cfg=await db.prepare('SELECT maps_provider FROM api_configurations WHERE id=1').first();
 if(cfg?.maps_provider==='manual_only')return {ok:false,address:'',error:'Busca automática desativada.'};
 const quota=await checkAndIncrementMapQuota(db,1);
 if(!quota.allowed)return {ok:false,address:'',error:'Limite de consultas atingido.'};
 await throttleNominatim();
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),7000);
 try{
  const params=new URLSearchParams({format:'jsonv2',lat:String(lat),lon:String(lng),zoom:'18',addressdetails:'1','accept-language':'pt-BR'});
  const response=await fetch(NOMINATIM_URL+'/reverse?'+params.toString(),{headers:{'User-Agent':USER_AGENT,'Accept-Language':'pt-BR'},signal:controller.signal});
  if(!response.ok)throw Error('HTTP '+response.status);
  const data=await response.json(),a=data.address||{};
  if(data.error||a.country_code&&a.country_code!=='br')return {ok:false,address:'',error:'Endereço não encontrado.'};
  const street=a.road||a.pedestrian||a.residential||a.footway||a.path||a.cycleway||'';
  const house=street?String(a.house_number||''):'';
  const neighborhood=a.suburb||a.neighbourhood||a.city_district||a.quarter||'';
  const locality=a.city||a.town||a.village||a.municipality||'';
  const address=[street?street+(house?', '+house:''):'',neighborhood,locality].filter((x,i,arr)=>x&&arr.indexOf(x)===i).join(' - ');
  if(!address)return {ok:false,address:'',error:'Endereço não encontrado.'};
  const result={ok:true,address,street,house_number:house,neighborhood,locality,approximate:!street||!house,source:'nominatim_openstreetmap'};
  await db.prepare("INSERT INTO geocode_cache(query_key,results_json,created_at) VALUES(?,?,datetime('now')) ON CONFLICT(query_key) DO UPDATE SET results_json=excluded.results_json,created_at=excluded.created_at").bind(key,JSON.stringify(result)).run();
  return result;
 }catch(e){await logMapError(db,'nominatim','/reverse',String(e?.message||e));return {ok:false,address:'',error:'Não foi possível identificar o endereço.'}}finally{clearTimeout(timer)}
}

// Pre-accept GPS is transient: never write it to persistent route cache or live tracking.
export async function courierApproachRoute(db,lat,lng,toLat,toLng){
 if(![lat,lng,toLat,toLng].every(Number.isFinite)||Math.abs(lat)>90||Math.abs(lng)>180||Math.abs(toLat)>90||Math.abs(toLng)>180)return null;
 const cfg=await db.prepare('SELECT * FROM api_configurations WHERE id=1').first();
 if(!cfg||cfg.maps_provider==='manual_only')return null;
 const quota=await checkAndIncrementMapQuota(db,1);if(!quota.allowed)return null;
 if(cfg.maps_provider==='openrouteservice'||cfg.maps_provider==='openrouteservice_or_osrm'){const r=await fetchOpenRouteServiceRoute(db,cfg,lat,lng,toLat,toLng);if(r||cfg.maps_provider==='openrouteservice')return r;}
 return fetchOsrmRoute(db,cfg,lat,lng,toLat,toLng);
}

// City-only lookup. Transient, coarse cache separated from operational address records.
const cityCache=new Map();let cityBusy=false,lastCityCall=0;
export async function reverseCity(lat,lng){
 if(![lat,lng].every(Number.isFinite)||Math.abs(lat)>90||Math.abs(lng)>180)return null;
 const key=lat.toFixed(3)+':'+lng.toFixed(3),hit=cityCache.get(key);
 if(hit&&Date.now()-hit.at<3600000)return hit.value;
 if(cityBusy||Date.now()-lastCityCall<1100)return null;
 cityBusy=true;lastCityCall=Date.now();
 try{
  await throttleNominatim();
  const params=new URLSearchParams({format:'jsonv2',lat:lat.toFixed(3),lon:lng.toFixed(3),zoom:'10',addressdetails:'1','accept-language':'pt-BR'});
  const res=await fetch(NOMINATIM_URL+'/reverse?'+params,{headers:{'User-Agent':USER_AGENT,'Accept-Language':'pt-BR'},signal:AbortSignal.timeout(7000)});
  if(!res.ok)return null;
  const d=await res.json(),a=d.address||{},city=a.city||a.town||a.municipality||a.village||'';
  if(!city||!a.country_code)return null;
  const value={city,state:a['ISO3166-2-lvl4']||a.state||'',country:a.country_code.toUpperCase()};
  if(cityCache.size>=512)cityCache.delete(cityCache.keys().next().value);cityCache.set(key,{value,at:Date.now()});
  return value;
 }catch{return null;}finally{cityBusy=false;}
}
