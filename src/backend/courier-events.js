// The channel carries only an opaque invalidation, never order or location data.
export function liveStub(env){return env.COURIER_EVENTS?.get(env.COURIER_EVENTS.idFromName('courier-events-v1'))}
export async function signalOfferChange(env){try{const stub=liveStub(env);if(stub)await stub.fetch('https://events.internal/signal',{method:'POST'})}catch(e){console.warn('offer signal unavailable',e.message)}}
export async function waitForOfferChange(env,cursor){const stub=liveStub(env);if(!stub)return new Response('{"error":"Realtime unavailable"}',{status:503,headers:{'Content-Type':'application/json'}});return stub.fetch('https://events.internal/wait?cursor='+encodeURIComponent(String(cursor||'').slice(0,80)))}
export class CourierEvents {
 constructor(state,env){this.state=state;this.keys=new Map();this.version=crypto.randomUUID();this.waiters=new Set()}
 async fetch(request){
  const u=new URL(request.url);
  if(u.pathname==='/ticket'&&request.method==='POST'){
   for(const [k,until] of this.keys)if(until<Date.now())this.keys.delete(k);
   if(this.keys.size>=500)return new Response(null,{status:429});
   const ticket=crypto.randomUUID();
   this.keys.set(ticket,Date.now()+20000);
   return Response.json({ticket},{headers:{'Cache-Control':'no-store'}});
  }
  if(u.pathname==='/live'){
   const [app,key]=(request.headers.get('Sec-WebSocket-Protocol')||'').split(/, */);
   const until=this.keys.get(key);
   if(app!=='crj'||!until||until<Date.now())return new Response(null,{status:403});
   this.keys.delete(key);
   const [client,server]=Object.values(new WebSocketPair());
   this.state.acceptWebSocket(server);
   return new Response(null,{status:101,webSocket:client,headers:{'Sec-WebSocket-Protocol':'crj'}});
  }
  const response=()=>new Response(JSON.stringify({version:this.version}),{headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
  if(u.pathname==='/signal'&&request.method==='POST'){this.version=crypto.randomUUID();for(const ws of this.state?.getWebSockets?.()||[]){try{ws.send("refresh")}catch{}}for(const done of [...this.waiters])done();return response()}
  if(u.pathname!=='/wait'||request.method!=='GET')return new Response('Not found',{status:404});
  if(u.searchParams.get('cursor')!==this.version)return response();
  if(this.waiters.size>=200)return new Response('Busy',{status:503});
  return new Promise(resolve=>{let timer;const done=()=>{clearTimeout(timer);this.waiters.delete(done);resolve(response())};this.waiters.add(done);timer=setTimeout(done,20000)});
 }
 webSocketMessage(ws){ws.close(1008,'Read only')}
 webSocketClose(ws){ws.close(1000)}
 webSocketError(ws){ws.close(1011)}
}
