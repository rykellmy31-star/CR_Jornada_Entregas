import {api,esc,modal,toast,playChime} from './core.js';
export function chatButton(d){return d.chat?'<button type="button" class="btn btn-outline cr-chat-button" data-chat="'+Number(d.id)+'">💬 Conversar '+(d.chat.unread?'<span class="cr-chat-unread">'+Number(d.chat.unread)+'</span>':'')+'</button>':''}
export function bindChat(root,endpoint,extra={},side='client'){root.querySelectorAll('[data-chat]').forEach(b=>b.onclick=()=>openChat(endpoint(Number(b.dataset.chat)),extra,side));}
const seen=new Map();
export function notifyChat(orders,side){for(const d of orders){if(!d.chat)continue;const k=side+':'+d.id,n=Number(d.chat.unread||0);if(n>(seen.get(k)||0)&&!document.querySelector('#cr-chat-form')){toast('Nova mensagem na entrega '+d.order_code);try{playChime(1)}catch{}}seen.set(k,n);}}
function nonce(){return typeof crypto.randomUUID==='function'?crypto.randomUUID():Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('')}
function openChat(endpoint,extra,side){
 const r=modal({title:'Chat da entrega',body:'<p class="form-hint">Converse sobre a entrega. O chat encerra após a conclusão ou cancelamento.</p><div id="cr-chat-messages" class="cr-chat-messages" role="log" aria-live="polite">Carregando…</div><p class="form-hint" id="cr-chat-status">Conectando…</p><form id="cr-chat-form" class="cr-chat-form"><textarea class="form-input" id="cr-chat-text" maxlength="500" rows="2" required placeholder="Digite sua mensagem"></textarea><button class="btn btn-accent" type="submit">Enviar</button></form>'});
 const form=r.querySelector('#cr-chat-form'),input=r.querySelector('#cr-chat-text'),list=r.querySelector('#cr-chat-messages'),status=r.querySelector('#cr-chat-status'),btn=form.querySelector('button');
 let pending=false,timer=null,last='',sendNonce=null,sendText='',closed=false,queued=false;
 const draw=data=>{if(!form.isConnected)return;const key=JSON.stringify(data.messages||[]);if(key!==last){const near=list.scrollHeight-list.scrollTop-list.clientHeight<70||!last;list.innerHTML=(data.messages||[]).map(m=>'<div class="cr-chat-msg '+(m.sender===side?'mine':'')+'"><small>'+ (m.sender===side?'Você':m.sender==='courier'?'Entregador':'Cliente')+' · '+esc(new Date(String(m.created_at).replace(' ','T')+'Z').toLocaleTimeString('pt-BR',{timeZone:'America/Bahia',hour:'2-digit',minute:'2-digit'}))+'</small><div>'+esc(m.body)+'</div></div>').join('')||'<p class="form-hint">Nenhuma mensagem. Inicie a conversa.</p>';if(near)list.scrollTop=list.scrollHeight;last=key;}status.textContent='Conversa atualizada automaticamente.';};
 const run=async(send=false)=>{if(closed||!form.isConnected)return;if(pending){if(send){queued=true;btn.disabled=true;input.readOnly=true;}return;}clearTimeout(timer);pending=true;let delay=3000;
  try{let body={...extra,action:'read'};if(send){const msg=input.value.trim();if(!msg)return;if(msg!==sendText){sendText=msg;sendNonce=nonce()}body={...extra,action:'send',message:msg,nonce:sendNonce};btn.disabled=true;input.readOnly=true;}
   const data=await api(endpoint,{method:'POST',body});if(!form.isConnected)return;draw(data);if(send){if(input.value.trim()===sendText)input.value='';sendNonce=null;sendText='';list.scrollTop=list.scrollHeight;}
  }catch(e){if(!form.isConnected)return;status.textContent=e.message;if([401,403,404,409].includes(e.status)){closed=true;input.disabled=true;btn.disabled=true;}if(e.status===429)delay=15000;if(send)toast(e.message,'error');}
  finally{pending=false;if(!closed&&form.isConnected){input.readOnly=false;btn.disabled=false;if(queued){queued=false;timer=setTimeout(()=>run(true),0);}else timer=setTimeout(()=>run(),document.hidden?15000:delay);}}
 };
 form.onsubmit=e=>{e.preventDefault();if(input.value.trim()&&!btn.disabled)run(true);};run();
}
