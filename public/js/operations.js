import {api,esc,state} from './core.js';
const ms=v=>v==null?'Sem medição':v<0?'Indisponível':v+' ms';
const clock=t=>new Date(t*120000).toLocaleString('pt-BR',{timeZone:'America/Bahia',hour:'2-digit',minute:'2-digit',day:'2-digit',month:'2-digit'});
const labels={SENT:'Enviados',FAILED:'Falhas',PENDING:'Pendentes',EXPIRED:'Expirados'};
const summary=items=>items.map(r=>esc(labels[r.status]||r.status)+' '+Number(r.n)).join(' · ')||'Nenhum registro';
export async function render(root){
 root.innerHTML='<section class="card"><div class="card-body"><h2>Operação ao vivo</h2><p data-status role="status">Consultando serviços…</p><div data-health></div><h3>Mapa de calor · últimos 30 dias</h3><p data-hours></p><div data-map style="height:330px;border-radius:14px"></div><p class="form-hint">Círculos maiores e mais quentes indicam mais destinos na região. Até 500 regiões.</p><h3>Histórico de desempenho</h3><div style="overflow:auto" data-log></div></div></section>';
 const q=k=>root.querySelector('[data-'+k+']'),status=q('status');
 const map=L.map(q('map')).setView([-17.1653,-40.3306],14);
 window.crjAddBasemap(map);
 const layer=L.layerGroup().addTo(map);
 let first=true;
 async function load(){
  if(!status.isConnected||state.tab!=='operations'){map.remove();return}
  try{
   if(document.hidden)return;
   const t=performance.now(),d=await api('/api/admin/operations');
   if(!status.isConnected)return;
   const elapsed=Math.round(performance.now()-t),s=d.history[0];
   status.textContent='Resposta do painel em '+elapsed+' ms'+(elapsed>2000?' · Conexão lenta':'')+' · '+(!s?'Aguardando primeira leitura':Date.now()-s.slot*120000>420000?'Monitoramento desatualizado':'Leitura de '+clock(s.slot));
   q('health').innerHTML='<p><strong>'+esc(s?.incident||'')+'</strong></p><p>Banco D1 · '+ms(s?.db_ms)+'<br>VPS de rotas · '+ms(s?.route_ms)+'<br>WhatsApp · '+esc(s?.wa||'Aguardando')+' · '+ms(s?.wa_ms)+'<br>Telegram · '+(d.telegram?'Configurado':'Não configurado')+'</p><p>Push nas últimas 24 h · '+summary(d.push)+'<br>Fila do WhatsApp · '+summary(d.queue)+'</p>';
   q('log').innerHTML='<table class="table"><thead><tr><th>Bahia</th><th>D1</th><th>Rotas</th><th>WhatsApp</th></tr></thead><tbody>'+d.history.map(x=>'<tr><td>'+clock(x.slot)+'</td><td>'+ms(x.db_ms)+'</td><td>'+ms(x.route_ms)+'</td><td>'+esc(x.wa)+' · '+ms(x.wa_ms)+'</td></tr>').join('')+'</tbody></table>';
   q('hours').textContent='Horários de pico · '+(d.hours.map(h=>h.hour+'h ('+h.n+')').join(' · ')||'Sem pedidos');
   layer.clearLayers();
   const max=d.heat[0]?.n||1;
   for(const p of d.heat){
    const intensity=Math.sqrt(p.n/max);
    L.circleMarker([p.lat,p.lng],{radius:6+22*intensity,stroke:false,fillOpacity:.55,fillColor:'hsl('+Math.round(55*(1-intensity))+',95%,48%)'}).bindTooltip(p.n+' destinos').addTo(layer);
   }
   if(first&&d.heat.length){map.fitBounds(d.heat.map(p=>[p.lat,p.lng]),{maxZoom:15,padding:[28,28]});first=false}
  }catch{status.textContent='Falha na atualização. Nova tentativa em um minuto.'}
  finally{if(status.isConnected)setTimeout(load,60000);else map.remove()}
 }
 await load();
}
