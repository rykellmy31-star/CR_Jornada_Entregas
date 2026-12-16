// The socket only invalidates the authenticated read. Keep interval and native fallbacks.
export function watchOffers(state,api,refresh){
 let socket,session,opening=false,retry=0,next=0,scheduled,openedAt=0;
 function wake(){
  if(!scheduled)scheduled=setTimeout(()=>{scheduled=null;if(session===state.token&&!document.hidden)void refresh()},250);
 }
 function pause(){
  session=null;
  if(socket){socket.onclose=null;socket.close();socket=null}
 }
 function failed(){
  next=Date.now()+Math.min(60000,1500*2**Math.min(++retry,6))+Math.random()*900;
 }
 async function connect(){
  if(session!==state.token||document.hidden||!navigator.onLine||state.user?.role!=='courier'||Date.now()-openedAt>900000)pause();
  if(opening||socket||document.hidden||!navigator.onLine||state.user?.role!=='courier'||!state.token||location.protocol!=='https:'||Date.now()<next)return;
  opening=true;
  const token=session=state.token;
  try{
   const {ticket}=await api('/api/courier/live-ticket',{method:'POST',body:{}});
   if(session!==token||state.token!==token||document.hidden)return;
   const ws=socket=new WebSocket('wss://'+location.host+'/api/courier/live',['crj',ticket]);
   openedAt=Date.now();
   ws.onopen=()=>{retry=0;wake()};
   ws.onmessage=e=>{if(e.data==='refresh')wake()};
   ws.onclose=()=>{if(socket===ws){socket=null;failed()}};
  }catch{failed()}finally{opening=false}
 }
 document.addEventListener('visibilitychange',connect);
 window.addEventListener('online',()=>{next=0;void connect();if(state.user&&!document.hidden)void refresh()});
 window.addEventListener('pagehide',pause);
 setInterval(connect,3000);
 void connect();
}
