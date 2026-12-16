import {sampleHealth} from './backend/operations.js';
import {purgeAccesses} from './backend/storefront-accesses.js';
import { publicRegion } from './backend/public-region.js';
// =============================================================================
// CR JORNADA ENTREGAS — CLOUDFLARE WORKER ENTRYPOINT (D1 + ASSETS + CRON)
// -----------------------------------------------------------------------------
// Nada aqui exige um servidor Node permanentemente ligado:
//   • API + banco D1       → fetch()
//   • PWA (HTML/CSS/JS)    → binding de Assets
//   • Fila de WhatsApp     → Cron Trigger (a cada 2 minutos)
//   • Webhook da Evolution → rota /api/webhooks/evolution (token secreto)
// =============================================================================

import { handleApiRequest } from './backend/api.js';
import { processNotificationQueue } from './backend/whatsapp.js';
import { purgeChatAudio } from './backend/delivery-chat.js';
import { processOffers } from './backend/couriers.js';
import { liveStub,signalOfferChange } from './backend/courier-events.js';
export { CourierEvents } from './backend/courier-events.js';

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'geolocation=(self), camera=(), microphone=(self)',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; " +
    "img-src 'self' data: blob: https:; media-src 'self' blob:; font-src 'self' data:; connect-src 'self' https: wss://entregas.crjornada.com; " +
    "frame-ancestors 'self'; base-uri 'self'; form-action 'self'"
};

function withSecurityHeaders(response) {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
    if (!headers.has(key)) headers.set(key, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    try {
      if(url.pathname==='/api/public/region')return withSecurityHeaders(await publicRegion(request,env));
      if(url.pathname==='/api/courier/live'){
        if(request.headers.get('Origin')!==url.origin||request.headers.get('Upgrade')?.toLowerCase()!=='websocket')return new Response(null,{status:403});
        return liveStub(env)?.fetch(new Request('https://events.internal/live',request))||new Response(null,{status:503});
      }
      if(url.pathname==='/api/web-version'&&['GET','HEAD'].includes(request.method)){
        if(!env.ASSETS)return new Response(null,{status:503});
        const asset=await env.ASSETS.fetch(new Request(new URL('/version.json',url),{cache:'no-store'}));
        if(!asset.ok)return new Response(null,{status:503});
        const v=await asset.json();return withSecurityHeaders(new Response(request.method==='HEAD'?null:JSON.stringify({version:v.version}),{headers:{'Content-Type':'application/json','Cache-Control':'no-store, max-age=0'}}));
      }
      // 1. API do back-end conectada ao Cloudflare D1 (env.DB)
      if (url.pathname.startsWith('/api/')) {
        const response = await handleApiRequest(request, env, ctx);
        if(response.ok&&['POST','PUT','PATCH','DELETE'].includes(request.method)&&/^\/api\/(?:deliveries|admin\/couriers|courier\/(?:availability|deliveries)|private\/orders|guest\/(?:orders|counter|cancel|boost))(?:\/|$)/.test(url.pathname)){
          const signal=signalOfferChange(env);if(ctx?.waitUntil)ctx.waitUntil(signal);else await signal;
        }
        return withSecurityHeaders(response);
      }

      // 2. Arquivos estáticos do PWA (Cloudflare Assets)
      if (env.ASSETS) {
        const assetResp = await env.ASSETS.fetch(request);
        if (assetResp.status !== 404) {
          return withSecurityHeaders(assetResp);
        }
        return withSecurityHeaders(
          await env.ASSETS.fetch(new Request(new URL('/index.html', request.url), request))
        );
      }

      return new Response('CR Jornada Entregas — Worker online (binding ASSETS ausente).', {
        status: 200,
        headers: { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS }
      });
    } catch (err) {
      if(String(err?.message||err).includes('DELIVERIES_PAUSED'))return withSecurityHeaders(new Response(JSON.stringify({error:'Novas entregas estão temporariamente pausadas.',code:'DELIVERIES_PAUSED'}),{status:409,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}}));
      // Erro nunca vaza detalhes internos para o cliente
      console.error('Erro no worker:', err?.stack || err);
      return new Response(
        JSON.stringify({
          error: 'Erro interno do servidor. Se o problema persistir, verifique os logs do Worker.',
          code: 'INTERNAL_ERROR'
        }),
        { status: 500, headers: { 'Content-Type': 'application/json; charset=utf-8', ...SECURITY_HEADERS } }
      );
    }
  },

  /**
   * Cron Trigger (a cada 2 minutos): reprocessa a fila persistente de notificações.
   * A fila garante que mensagens não se perdem quando o WhatsApp está fora.
   */
  async scheduled(event, env, ctx) {
    if (!env.DB) return;
    ctx.waitUntil(sampleHealth(env).catch(()=>console.error("Falha na amostragem operacional")));
    ctx.waitUntil(
      (async () => {
        try {
          try { await processOffers(env.DB,env.PUBLIC_BASE_URL||''); await signalOfferChange(env); } catch(e){console.error('[couriers]',e.message)}
          if(new Date().getUTCMinutes()<2)try{await purgeAccesses(env.DB)}catch(e){console.error('[storefront-accesses]',e.message)}
          try{await purgeChatAudio(env.DB)}catch(e){console.error('[chat-audio]',e.message)}
          const result = await processNotificationQueue(env.DB);
          console.log(`[cron] fila processada: ${JSON.stringify(result)}`);
        } catch (err) {
          console.error('[cron] falha ao processar fila:', err?.message || err);
        }
      })()
    );
  }
};
