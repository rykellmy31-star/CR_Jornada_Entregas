// =============================================================================
// CR JORNADA ENTREGAS — SERVICE WORKER (PWA + WEB PUSH REAL)
// -----------------------------------------------------------------------------
// Estratégia de cache:
//   • /api/*            → nunca cacheado (sempre rede, dados privados/autenticados)
//   • navegação (HTML)  → rede primeiro, cache/degradê offline como fallback
//   • estáticos versionados → cache primeiro; HTML e APIs permanecem frescos
//   • respostas != 200  → nunca entram no cache
// Atualização: a nova versão assume o controle imediatamente (skipWaiting +
// clients.claim) e as abas abertas recarregam os dados; arquivos antigos são
// descartados na ativação, evitando servir versões obsoletas após o deploy.
// =============================================================================

const SW_VERSION = '2.4.91';
const CACHE_NAME = `cr-jornada-entregas-v${SW_VERSION}`;
const OFFLINE_URL = '/offline.html';

const STATIC_ASSETS = [
  '/',
  '/index.html',
  '/offline.html',
  '/styles.css?v=2.4.91',
  '/js/live-offers.js?v=2.4.91',
  '/js/password-toggle.js?v=2.4.91',
  '/app.js?v=2.4.91',
  '/js/performance.js?v=2.4.91',
  '/js/core.js',
  '/js/auth.js?v=2.4.91',
  '/js/portals.js?v=2.4.91',
  '/js/client-home.js?v=2.4.91',
  '/js/preregistration.js?v=2.4.91',
  '/js/portals.js?v=2.4.91',
  '/js/storefront.js?v=2.4.91',
  '/js/service-status.js?v=2.4.91',
  '/js/admin-service-control.js?v=2.4.91',
  '/js/store-region.js?v=2.4.91',
  '/js/admin-accesses.js?v=2.4.91',
  '/js/tracking-motion.js?v=2.4.91',
  '/icons/courier-motorcycle-3d.svg',
  '/js/wallet.js?v=2.4.91',
  '/js/courier-wallet.js?v=2.4.91',
  '/js/shopping.js?v=2.4.91',
  '/js/shop-hours.js?v=2.4.91',
  '/js/client-addresses.js?v=2.4.91',
  '/js/feedback.js?v=2.4.91',
  '/js/feedback-form.js?v=2.4.91',
  '/icons/storefront-hero.svg',
  '/manifest-admin.webmanifest',
  '/manifest-entregador.webmanifest',
  '/manifest-empresa.webmanifest',
  '/js/private-clients.js?v=2.4.91',
  '/js/tracking-profile.js?v=2.4.91',
  '/js/couriers.js?v=2.4.91',
  '/js/courier-history.js?v=2.4.91',
  '/js/courier-map.js?v=2.4.91',
  '/js/delivery-chat.js?v=2.4.91',
  '/viewport-lock.js',
  '/manifest.webmanifest',
  '/icons/icon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/vendor/leaflet/leaflet.css',
  '/vendor/leaflet/leaflet.js',
  '/vendor/regional-map/renderer.js?v=2.4.91',
  '/js/regional-basemap.js?v=2.4.91',
  '/js/street-names.js?v=2.4.91',
  '/js/street-overlay.js?v=2.4.91',
  '/js/local-address.js?v=2.4.91',
  '/js/address-search.js?v=2.4.91',
  '/maps/cnefe-itanhem.json?v=20240520',
  '/js/maps-ui.js?v=2.4.91',
  '/js/admin-streets.js?v=2.4.91',
  '/js/admin-learned-addresses.js?v=2.4.91',
  '/vendor/qrcode/qrcode.js',
  '/vendor/qrcode/qrcode_UTF8.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => Promise.allSettled(STATIC_ASSETS.filter(path=>['/','/index.html',OFFLINE_URL,'/js/password-toggle.js?v='+SW_VERSION,'/js/live-offers.js?v='+SW_VERSION,'/icons/icon.svg','/js/core.js','/js/auth.js?v='+SW_VERSION,'/js/portals.js?v='+SW_VERSION,'/js/client-home.js?v='+SW_VERSION,'/js/storefront.js?v='+SW_VERSION,'/js/feedback-form.js?v='+SW_VERSION,'/js/performance.js?v='+SW_VERSION,'/styles.css?v='+SW_VERSION,'/app.js?v='+SW_VERSION].includes(path)).map(path=>cache.add(path))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((key) => key.startsWith('cr-jornada-entregas-v') && key !== CACHE_NAME).map((key) => caches.delete(key)));
      await self.clients.claim();
      // Avisa as abas abertas que existe versão nova ativa
      const clients = await self.clients.matchAll({ type: 'window' });
      clients.forEach((client) => client.postMessage({ type: 'SW_ACTIVATED', version: SW_VERSION }));
    })()
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING' || event.data?.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

function isCacheable(response) {
  return response && response.status === 200 && response.type === 'basic';
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Release metadata and worker scripts are never served from old caches.
  if(url.pathname==='/version.json'||url.pathname==='/sw.js'){event.respondWith(fetch(request,{cache:'no-store'}));return;}
  // Only immutable, content-addressed public catalog photos, never receipts.
  if(/^\/api\/public\/shopping-image\/[a-f0-9]{64}$/.test(url.pathname)&&!url.search&&!request.headers.has('Authorization')){
    event.respondWith((async()=>{
      const cache=await caches.open(CACHE_NAME);
      const hit=await cache.match(request);
      if(hit)return hit;
      const response=await fetch(request);
      if(response.status===200&&/^image\/(jpeg|webp)$/.test(response.headers.get('Content-Type'))){
        try{await cache.put(request,response.clone())}catch{}
      }
      return response;
    })());
    return;
  }
  // Dados privados / autenticados nunca são cacheados
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/webhooks/')) {
    return;
  }

  // Immutable regional map: cache first.
  if(url.pathname==='/maps/itanhem-regiao.pmtiles'){
    event.respondWith((async()=>{const cache=await caches.open(CACHE_NAME);const cached=await cache.match(request);if(cached)return cached;const fresh=await fetch(request);if(isCacheable(fresh))await cache.put(request,fresh.clone());return fresh;})());return;
  }

  // Navegação: rede primeiro, caindo para cache da página e depois página offline
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const fresh = await fetch(request, {cache:'no-cache'});
          if (isCacheable(fresh)) {
            const cache = await caches.open(CACHE_NAME);
            cache.put('/index.html', fresh.clone());
          }
          return fresh;
        } catch {
          const cache = await caches.open(CACHE_NAME);
          return (
            (await cache.match('/index.html')) ||
            (await cache.match(OFFLINE_URL)) ||
            new Response('Sem conexão com a internet.', {
              status: 503,
              headers: { 'Content-Type': 'text/plain; charset=utf-8' }
            })
          );
        }
      })()
    );
    return;
  }

  // Versioned resources cannot change within a release. Avoid a network round-trip.
  const versionedAsset=/^\/(?:js\/[^/]+\.js|vendor\/regional-map\/renderer\.js|app\.js|styles\.css)$/.test(url.pathname)&&url.searchParams.get('v')===SW_VERSION;
  const stableVendor=/^\/vendor\/(?:leaflet|qrcode)\//.test(url.pathname);
  const stableMap=url.pathname.startsWith('/maps/')&&/^\d{8}$/.test(url.searchParams.get('v')||'');
  if(versionedAsset||stableVendor||stableMap){event.respondWith((async()=>{const cache=await caches.open(CACHE_NAME);const hit=await cache.match(request);if(hit)return hit;const fresh=await fetch(request);if(isCacheable(fresh))await cache.put(request,fresh.clone());return fresh;})());return;}
  // Unversioned assets stay network-first; never persist authenticated API data.
  event.respondWith(
    (async () => {
      try {
        const fresh = await fetch(request, {cache:'no-cache'});
        if (isCacheable(fresh)) {
          const cache = await caches.open(CACHE_NAME);
          cache.put(request, fresh.clone());
        }
        return fresh;
      } catch {
        const cached = await caches.match(request);
        if (cached) return cached;
        throw new Error('Recurso indisponível offline');
      }
    })()
  );
});

// -----------------------------------------------------------------------------
// WEB PUSH
// -----------------------------------------------------------------------------
self.addEventListener('push', (event) => {
  let payload = {
    title: 'CR Jornada Entregas',
    body: 'Você tem uma nova atualização de entrega.',
    url: '/',
    tag: 'cr-jornada'
  };

  try {
    if (event.data) payload = { ...payload, ...event.data.json() };
  } catch {
    if (event.data) payload.body = event.data.text();
  }

  const options = {
    body: payload.body,
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    tag: payload.tag || 'cr-jornada',
    renotify: true,
    requireInteraction: payload.urgency === 'high',
    vibrate: [180, 90, 180],
    // Sem dados sensíveis na tela bloqueada: apenas pedido e distância
    data: { url: payload.url || '/', deliveryId: payload.deliveryId || null, ts: Date.now() }
  };

  event.waitUntil(self.registration.showNotification(payload.title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = event.notification.data?.url || '/';

  event.waitUntil(
    (async () => {
      const clientList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of clientList) {
        const portal=p=>p==='/'||p==='/cliente'?'cliente':p.replace(/^\/+|\/+$/g,'');
        if ('focus' in client && portal(new URL(client.url).pathname)===portal(new URL(targetUrl,self.location.origin).pathname)) {
          try {
            await client.navigate(targetUrl);
          } catch {
            /* navegação pode falhar em abas antigas */
          }
          return client.focus();
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(targetUrl);
      return null;
    })()
  );
});

// Renovação automática da inscrição quando o navegador invalida a assinatura
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const configResp = await fetch('/api/push/config', { credentials: 'same-origin' });
        if (!configResp.ok) return;
        const config = await configResp.json();
        if (!config.public_key) return;

        const padding = '='.repeat((4 - (config.public_key.length % 4)) % 4);
        const base64 = (config.public_key + padding).replace(/-/g, '+').replace(/_/g, '/');
        const raw = atob(base64);
        const key = new Uint8Array(raw.length);
        for (let i = 0; i < raw.length; i++) key[i] = raw.charCodeAt(i);

        const newSub = await self.registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: key
        });
        const json = newSub.toJSON();
        await fetch('/api/push/subscribe', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ subscription: { endpoint: json.endpoint, keys: json.keys }, device_label: 'Renovado automaticamente' })
        });
      } catch {
        /* a próxima abertura do app refaz a sincronização */
      }
    })()
  );
});
