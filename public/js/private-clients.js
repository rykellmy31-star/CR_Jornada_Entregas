import {api,esc,money,toast,state,modal,closeModal,emptyState,statusBadge,confirmDialog} from './core.js';
import {createPickerMap} from './maps-ui.js';
let busy=false;export const isBusy=()=>busy;
const num=(id,label,value,step='0.01')=>'<div class="form-group"><label class="form-label" for="'+id+'">'+label+'</label><input class="form-input" id="'+id+'" type="text" inputmode="decimal" value="'+esc(String(value??'').replace('.',','))+'"></div>';
const field=(id,label,type='text',value='')=>'<div class="form-group"><label class="form-label" for="'+id+'">'+label+'</label><input class="form-input" type="'+type+'" id="'+id+'" value="'+esc(value)+'" required></div>';
const select=(id,label,items,value)=>'<div class="form-group"><label class="form-label" for="'+id+'">'+label+'</label><select class="form-select" id="'+id+'">'+items.map(([v,t])=>'<option value="'+v+'" '+(v===value?'selected':'')+'>'+esc(t)+'</option>').join('')+'</select></div>';
const pricingModes=[['FIXED','Valor fixo por entrega'],['KM','Por quilômetro'],['MIXED','Fixo + quilômetro'],['BAND','Por faixa de distância'],['PACKAGE','Por pacote']];
async function act(fn,refresh){if(busy)return;busy=true;try{await fn();toast('Atualizado com sucesso.');if(refresh)await refresh()}catch(e){toast(e.message,'error')}finally{busy=false}}
export async function render(root,{view}={}){
 if(state.user.role==='admin'){
  try{return await admin(root)}catch(e){if(e.status!==503)throw e;root.innerHTML='<div class="card"><div class="card-body"><h2>Clientes particulares</h2><p>Ative o módulo e configure os preços. Seus cadastros atuais serão preservados.</p><button id="private-init" class="btn btn-accent">Ativar módulo</button></div></div>';root.querySelector('#private-init').onclick=()=>act(()=>api('/api/admin/private/initialize',{method:'POST'}),()=>admin(root));return}
 }
 if(view==='orders')return orders(root);
 return request(root);
}
async function admin(root){
 const [s,c]=await Promise.all([api('/api/admin/private/settings'),api('/api/admin/private/clients')]);
 const publicLink=location.origin+'/?solicitar=1';
 const guestOpen=s.enabled&&s.pricing.allow_guest!==false;
 root.innerHTML=`<div class="card"><div class="card-header courier-list-header"><div><div class="card-title">👥 Clientes particulares</div><span class="form-hint">${s.enabled?'Cadastro público aberto':'Cadastro público fechado'}</span></div><button class="btn btn-accent" id="private-settings">Configurar tarifas</button></div><div class="card-body"><p>Modalidade: <strong>${esc(pricingModes.find(x=>x[0]===s.pricing.mode)?.[1]||'')}</strong></p><p class="form-hint">Distância máxima: ${s.pricing.max_km} km</p></div></div><div class="card"><div class="card-header"><div class="card-title">🔗 Link para clientes</div><span class="status-badge ${guestOpen?'status-ATIVO':'status-CANCELADA'}">${guestOpen?'Disponível':'Desativado'}</span></div><div class="card-body"><p>Compartilhe este link para solicitar entregas sem login.</p><input class="form-input" id="public-order-link" readonly value="${esc(publicLink)}" aria-label="Link público para solicitar entregas" style="margin:10px 0"><div style="display:flex;flex-wrap:wrap;gap:8px"><button class="btn btn-accent" id="copy-order-link">Copiar link</button><a class="btn btn-outline" href="${esc(publicLink)}" target="_blank" rel="noopener noreferrer">Abrir link</a></div>${guestOpen?'':'<p class="form-hint">Para receber pedidos, abra Configurar tarifas e marque as opções de cadastro público e pedidos sem cadastro.</p>'}</div></div><div class="card"><div class="card-header"><div class="card-title">Clientes cadastrados</div></div><div class="card-body">${c.clients.length?c.clients.map(x=>`<article class="courier-list-item"><div class="courier-list-main"><div class="courier-list-name"><strong>${esc(x.name)}</strong><span class="status-badge ${x.approved?'status-ATIVO':'status-AGUARDANDO_ATENDIMENTO'}">${x.approved?'Aprovado':'Pendente'}</span></div><p class="form-hint">${esc(x.phone)} · ${x.orders} pedido(s)</p></div><div class="courier-list-actions"><a class="btn btn-outline btn-sm" href="https://wa.me/${encodeURIComponent(x.phone)}" target="_blank" rel="noopener">WhatsApp</a><button class="btn ${x.approved?'btn-outline':'btn-accent'} btn-sm" data-approve="${x.user_id}">${x.approved?'Bloquear':'Aprovar'}</button></div></article>`).join(''):emptyState('Nenhum cliente cadastrado.')}</div></div>`;
 root.querySelector('#private-settings').onclick=()=>settingsModal(s,()=>admin(root));
 root.querySelector('#copy-order-link').onclick=async()=>{try{await navigator.clipboard.writeText(publicLink);toast('Link copiado.')}catch{const input=root.querySelector('#public-order-link');input.focus();input.select();toast('Selecione e copie o link.')}};
 root.querySelectorAll('[data-approve]').forEach(el=>el.onclick=()=>{const x=c.clients.find(x=>x.user_id===Number(el.dataset.approve));confirmDialog(x.approved?'Bloquear novas solicitações deste cliente?':'Confirme o contato do cliente pelo WhatsApp antes de aprovar.',()=>act(()=>api('/api/admin/private/clients/'+x.user_id,{method:'PUT',body:{approved:!x.approved}}),()=>admin(root)),{danger:!!x.approved,title:x.approved?'Bloquear cliente':'Aprovar cliente'})});
}
function settingsModal(s,refresh){
 const p=s.pricing;
 const root=modal({title:'Tarifas dos clientes particulares',body:`
 <form id="private-form">
 <div class="form-grid">${select('p-mode','Como cobrar',pricingModes,p.mode)}
 <label style="align-self:center"><input type="checkbox" id="p-enabled" ${s.enabled?'checked':''}> Abrir cadastro e pedidos ao público</label><label><input type="checkbox" id="p-guest" ${p.allow_guest!==false?'checked':''}> Permitir pedidos sem cadastro</label></div>
 <div class="form-grid" style="margin-top:14px"><div id="p-fixed-wrap">${num('p-fixed','Valor fixo / pacote (R$)',p.fixed)}</div><div id="p-km-wrap">${num('p-km','Valor por km (R$)',p.km_rate)}</div><div id="p-min-wrap">${num('p-min','Valor mínimo (R$)',p.minimum)}</div><div id="p-max-wrap">${num('p-max','Distância máxima (km)',p.max_km)}</div></div>
 <div id="p-band-wrap" style="margin:12px 0"><strong>Faixas de distância</strong><p class="form-hint">Ex.: até 4 km por R$ 4,00. A última faixa é o limite.</p><div id="p-bands"></div><button class="btn btn-outline btn-sm" id="p-add" type="button">＋ Adicionar faixa</button></div>
 <details style="margin:14px 0"><summary style="cursor:pointer;font-weight:700">Pacotes e limites</summary><div class="form-grid" style="margin-top:10px"><div id="p-extra-wrap">${num('p-extra','Por pacote adicional (R$)',p.extra_package)}</div>${num('p-medium','Adicional por pacote médio (R$)',p.medium_extra)}${num('p-large','Adicional por pacote grande (R$)',p.large_extra)}${num('p-count','Máximo de pacotes',p.max_packages)}${num('p-weight','Peso total máximo (kg)',p.max_weight_kg)}</div></details>
 <p class="form-hint">Cada cliente escolhe o ponto de coleta e entrega. O sistema calcula o preço pela rota real. O pagamento será combinado em Pix ou dinheiro, sem cobrança automática.</p>
 <button class="btn btn-accent" id="p-save" type="submit" style="width:100%;margin-top:12px">Salvar tarifas</button></form>`});
 const get=id=>root.querySelector('#'+id),val=id=>get(id).value;
 const add=(limit='',price='')=>{const row=document.createElement('div');row.className='private-band-row';row.innerHTML='<label>Até (km)<input class="form-input band-limit" inputmode="decimal" value="'+esc(String(limit).replace('.',','))+'"></label><label>Preço (R$)<input class="form-input band-price" inputmode="decimal" value="'+esc(String(price).replace('.',','))+'"></label><button type="button" class="btn btn-danger btn-sm">Excluir</button>';row.querySelector('button').onclick=()=>row.remove();get('p-bands').appendChild(row)};
 (p.bands?.length?p.bands:[{up_to:4,price:4}]).forEach(b=>add(b.up_to,b.price));
 get('p-add').onclick=()=>add();
 const visibility=()=>{const m=val('p-mode');for(const [id,visible] of [['p-fixed-wrap',['FIXED','MIXED','PACKAGE'].includes(m)],['p-km-wrap',['KM','MIXED'].includes(m)],['p-min-wrap',['KM','MIXED','PACKAGE'].includes(m)],['p-max-wrap',m!=='BAND'],['p-band-wrap',m==='BAND'],['p-extra-wrap',m!=='PACKAGE']])get(id).hidden=!visible};
 get('p-mode').onchange=visibility;visibility();
 get('private-form').onsubmit=async e=>{e.preventDefault();if(busy)return;busy=true;get('p-save').disabled=true;try{
  const bands=[...get('p-bands').querySelectorAll('.private-band-row')].map(row=>({up_to:row.querySelector('.band-limit').value,price:row.querySelector('.band-price').value}));
  await api('/api/admin/private/settings',{method:'PUT',body:{enabled:get('p-enabled').checked,pricing:{allow_guest:get('p-guest').checked,mode:val('p-mode'),fixed:val('p-fixed')||0,km_rate:val('p-km')||0,minimum:['FIXED','BAND'].includes(val('p-mode'))?0:val('p-min')||0,max_km:val('p-max')||4,bands,extra_package:val('p-extra')||0,medium_extra:val('p-medium')||0,large_extra:val('p-large')||0,max_packages:val('p-count'),max_weight_kg:val('p-weight')}}});closeModal();toast('Tarifas salvas.');await refresh();
 }catch(e){toast(e.message,'error')}finally{busy=false;const btn=get('p-save');if(btn)btn.disabled=false}};
}
async function request(root,{guest=false,onBack}={}){
 const endpoint=guest?'/api/guest':'/api/private';
 const me=await api(guest?endpoint+'/config':endpoint+'/me');
 if(!me.approved||!me.enabled){root.innerHTML='<div class="card"><div class="card-body"><h2>Nova encomenda</h2><p>'+(!me.approved?'Seu cadastro aguarda aprovação.':'Novas solicitações estão temporariamente indisponíveis.')+'</p><button class="btn btn-outline" id="p-refresh">Atualizar</button></div></div>';root.querySelector('#p-refresh').onclick=()=>request(root);return}
 root.innerHTML=`<div class="card"><div class="card-header"><div class="card-title">📦 Enviar encomenda</div></div><div class="card-body"><form id="private-request-form">
 <h3>1. Onde buscar?</h3><div class="form-grid">${field('r-pickup','Endereço completo da coleta')}${field('r-pickup-name','Quem entrega o pacote')}${field('r-pickup-phone','WhatsApp da coleta','tel')}</div><p class="form-hint">Toque no mapa para marcar a coleta.</p><div id="r-pickup-map" class="map-box private-map"></div><button id="r-location" class="btn btn-outline btn-sm" type="button">Usar minha localização</button><p id="r-pickup-status" class="form-hint">Ponto ainda não confirmado.</p>
 <h3 style="margin-top:20px">2. Onde entregar?</h3><div class="form-grid">${field('r-street','Rua')}${field('r-number','Número','text','S/N')}${field('r-neighborhood','Bairro')}${field('r-name','Nome do destinatário')}${field('r-phone','WhatsApp do destinatário','tel')}</div><p class="form-hint">Toque no mapa para marcar a entrega.</p><div id="r-dest-map" class="map-box private-map"></div><p id="r-dest-status" class="form-hint">Ponto ainda não confirmado.</p>
 <h3 style="margin-top:20px">3. O que será enviado?</h3><div class="form-grid">${field('r-description','Descrição do pacote')}${num('r-count','Quantidade',1)}${select('r-size','Tamanho',[['SMALL','Pequeno'],['MEDIUM','Médio'],['LARGE','Grande']],'SMALL')}${num('r-weight','Peso total (kg)',1)}${select('r-payment','Pagamento da entrega',[['PIX','Pix'],['DINHEIRO','Dinheiro']],'PIX')}</div><p class="form-hint">Somente itens permitidos e compatíveis com o transporte em motocicleta. Limite de ${me.pricing.max_packages} pacote(s) e ${me.pricing.max_weight_kg} kg. Os pacotes devem ter os mesmos pontos de coleta e entrega.</p>
 <button class="btn btn-accent" type="submit" style="width:100%">Calcular preço</button></form><div id="r-quote" style="margin-top:14px"></div></div></div>`;
 const get=id=>root.querySelector('#'+id),v=id=>get(id).value;
 let pickup=null,dest=null,quote=null,revision=0;
 const clear=()=>{revision++;quote=null;get('r-quote').innerHTML=''};
 const point=(type,lat,lng)=>{if(type==='pickup')pickup={lat,lng};else dest={lat,lng};get('r-'+type+'-status').textContent='Ponto confirmado.';clear()};
 const pm=createPickerMap('r-pickup-map',{onPick:(lat,lng)=>point('pickup',lat,lng)});
 const dm=createPickerMap('r-dest-map',{onPick:(lat,lng)=>point('dest',lat,lng)});
 get('r-location').onclick=()=>{if(!navigator.geolocation||!pm)return toast('Localização indisponível. Selecione no mapa.','error');navigator.geolocation.getCurrentPosition(pos=>{const {latitude,longitude}=pos.coords;pm.setPosition(latitude,longitude);point('pickup',latitude,longitude)},()=>toast('Não foi possível acessar sua localização.','error'),{enableHighAccuracy:true,timeout:10000})};
 get('private-request-form').addEventListener('input',clear);
 get('private-request-form').onsubmit=async e=>{e.preventDefault();if(busy)return;if(!pickup||!dest)return toast('Marque os dois pontos no mapa.','error');busy=true;const btn=e.currentTarget.querySelector('button[type=submit]');btn.disabled=true;clear();const stamp=revision;try{
  const body={pickup_address:v('r-pickup'),pickup_contact:v('r-pickup-name'),pickup_phone:v('r-pickup-phone'),street:v('r-street'),address_number:v('r-number'),neighborhood:v('r-neighborhood'),customer_name:v('r-name'),customer_phone:v('r-phone'),package_description:v('r-description'),count:v('r-count'),size:v('r-size'),weight:v('r-weight'),payment_method:v('r-payment'),originLat:pickup.lat,originLng:pickup.lng,destLat:dest.lat,destLng:dest.lng};
  const response=await api(endpoint+'/quote',{method:'POST',body});if(revision!==stamp||!get('r-quote')||!root.isConnected)return;quote=response;dm?.drawRoute(quote.geometry||[]);
  get('r-quote').innerHTML='<div class="card"><div class="card-body"><p>Distância: '+Number(quote.distance_km).toFixed(2).replace('.',',')+' km</p><h2>'+money(quote.price.total)+'</h2><p class="form-hint">Cotação válida por 10 minutos.</p><button class="btn btn-accent" id="r-confirm" style="width:100%">Solicitar entregador</button></div></div>';
  get('r-confirm').onclick=async()=>{if(!quote||busy)return;busy=true;try{const res=await api(endpoint+'/orders',{method:'POST',body:{quote_id:quote.quote_id}});toast('Entrega solicitada: '+res.delivery.order_code);pm?.destroy();dm?.destroy();if(guest){const token=res.tracking_token||quote.quote_id;location.hash='acompanhar='+encodeURIComponent(token);await renderGuestTracking(root,token,onBack)}else window.__crj?.switchTab('private-orders')}catch(e){toast(e.message,'error')}finally{busy=false}};
 }catch(e){toast(e.message,'error')}finally{busy=false;btn.disabled=false}};
}
async function orders(root){
 const data=await api('/api/private/orders');
 root.innerHTML='<div class="card"><div class="card-header"><div class="card-title">Minhas encomendas</div><button class="btn btn-outline btn-sm" id="orders-refresh">Atualizar</button></div><div class="card-body">'+(data.orders.length?data.orders.map(d=>'<article class="courier-list-item"><div class="courier-list-main"><strong>'+esc(d.order_code)+'</strong> '+statusBadge(d.status)+'<p>Coleta: '+esc(d.pickup_address)+'</p><p>Entrega: '+esc(d.street)+' '+esc(d.address_number)+' · '+esc(d.neighborhood)+'</p><p>'+d.package_count+' pacote(s) · '+money(d.final_delivery_fee)+'</p></div>'+(d.status==='AGUARDANDO_ATENDIMENTO'?'<button class="btn btn-danger btn-sm" data-cancel="'+d.id+'">Cancelar</button>':'')+'</article>').join(''):emptyState('Nenhuma encomenda solicitada.'))+'</div></div>';
 root.querySelector('#orders-refresh').onclick=()=>orders(root);
 root.querySelectorAll('[data-cancel]').forEach(el=>el.onclick=()=>confirmDialog('Cancelar esta solicitação?',()=>act(()=>api('/api/private/orders/'+el.dataset.cancel+'/cancel',{method:'POST'}),()=>orders(root)),{danger:true}));
}

export async function renderGuestRequest(onBack){
 const app=document.getElementById('app');
 app.innerHTML='<div class="content-container"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:12px"><strong>CR Jornada Entregas</strong><button class="btn btn-outline btn-sm" id="guest-back">Voltar</button></div><div id="guest-content"></div></div>';
 app.querySelector('#guest-back').onclick=()=>{history.replaceState(null,'',location.pathname);onBack()};
 const root=app.querySelector('#guest-content');
 try{await request(root,{guest:true,onBack})}catch(e){root.innerHTML='<div class="card"><div class="card-body">'+esc(e.message)+'</div></div>'}
}
export async function renderGuestTracking(root,token,onBack){
 root.innerHTML='<div class="card"><div class="card-body"><h2>Acompanhar entrega</h2><p>Carregando...</p></div></div>';
 try{
  const {delivery:d}=await api('/api/guest/track',{method:'POST',body:{token}});
  const link=location.origin+'/#acompanhar='+encodeURIComponent(token);
  root.innerHTML='<div class="card"><div class="card-body"><h2>Pedido '+esc(d.order_code)+'</h2><p>'+statusBadge(d.status)+'</p><p>'+money(d.final_delivery_fee)+' · '+Number(d.billed_distance_km).toFixed(2).replace('.',',')+' km</p><p class="form-hint">Guarde este link privado para acompanhar seu pedido, sem login. Não compartilhe com desconhecidos.</p><input class="form-input" readonly id="guest-link" value="'+esc(link)+'"><button class="btn btn-outline" id="guest-copy">Copiar link</button> <button class="btn btn-accent" id="guest-refresh">Atualizar</button> <button class="btn btn-outline" id="guest-new">Voltar ao início</button></div></div>';
  root.querySelector('#guest-copy').onclick=async()=>{try{await navigator.clipboard.writeText(link);toast('Link copiado.')}catch{root.querySelector('#guest-link').select();toast('Selecione e copie o link.')}};
  root.querySelector('#guest-refresh').onclick=()=>renderGuestTracking(root,token,onBack);
  root.querySelector('#guest-new').onclick=()=>{history.replaceState(null,'',location.pathname+location.search);onBack()};
 }catch(e){root.innerHTML='<div class="card"><div class="card-body"><p>'+esc(e.message)+'</p><button class="btn btn-outline" id="guest-return">Voltar ao início</button></div></div>';root.querySelector('#guest-return').onclick=()=>{history.replaceState(null,'',location.pathname+location.search);onBack()}}
}
