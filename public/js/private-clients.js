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
 if(!me.approved||!me.enabled){root.innerHTML='<div class="card"><div class="card-body"><h2>Nova encomenda</h2><p>'+(!me.approved?'Seu cadastro aguarda aprovação.':'Novas solicitações estão temporariamente indisponíveis.')+'</p><button class="btn btn-outline" id="p-refresh">Atualizar</button></div></div>';root.querySelector('#p-refresh').onclick=()=>request(root,{guest,onBack});return}
 const address=(id,label,person)=>`<div class="simple-stop"><h3>${label}</h3><label class="form-label" for="r-${id}">Endereço completo</label><div class="simple-address"><input class="form-input" id="r-${id}" required placeholder="Rua e bairro" autocomplete="off"><button class="btn btn-outline btn-sm" type="button" id="r-${id}-search">Buscar</button></div><div id="r-${id}-results"></div><div class="simple-location"><span id="r-${id}-status" class="form-hint"></span><button class="btn btn-outline btn-sm" type="button" id="r-${id}-map-toggle">Marcar no mapa</button></div><div hidden id="r-${id}-map-wrap"><div id="r-${id}-map" class="map-box private-map"></div><p class="form-hint">Toque no local exato.</p>${id==='pickup'?'<button id="r-location" class="btn btn-outline btn-sm" type="button">Usar minha localização</button>':''}</div><div class="form-group" id="r-${id}-number-wrap" hidden><label class="form-label" for="r-${id}-number">Número *</label><input class="form-input" id="r-${id}-number" placeholder="Ex.: 123" maxlength="30" disabled required pattern="[0-9][A-Za-z0-9 ]*" title="Informe o número do imóvel, por exemplo 123 ou 123 A"></div>${field('r-'+id+'-name',person)}${field('r-'+id+'-phone',id==='pickup'?'WhatsApp de quem entrega':'WhatsApp de quem recebe','tel')}</div>`;
 root.innerHTML=`<div class="card simple-order"><div class="card-header"><div class="card-title">Enviar encomenda</div></div><div class="card-body"><form id="private-request-form">${address('pickup','De onde?','Quem entrega o pacote?')}${address('dest','Para onde?','Quem recebe o pacote?')}<div class="simple-quantity"><label class="form-label" for="r-count">Quantidade de pacotes</label><div class="simple-counter"><button type="button" class="btn btn-outline" id="r-minus" aria-label="Diminuir quantidade">−</button><input class="form-input" id="r-count" type="number" inputmode="numeric" min="1" max="${me.pricing.max_packages}" step="1" value="1" required><button type="button" class="btn btn-outline" id="r-plus" aria-label="Aumentar quantidade">＋</button></div></div><button class="btn btn-accent" id="r-calculate" type="submit" style="width:100%">Calcular preço</button></form><div id="r-quote" style="margin-top:12px"></div></div></div>`;
 const get=id=>root.querySelector('#'+id),v=id=>get(id).value;
 for(const id of ['pickup','dest']){const el=get('r-'+id+'-phone');el.placeholder='(DDD) 99999-9999';el.autocomplete='tel';el.inputMode='tel';el.maxLength=22;}
 const points={pickup:null,dest:null},maps={pickup:null,dest:null},seq={pickup:0,dest:0},pending={pickup:false,dest:false},reverseTimer={pickup:null,dest:null};
 let quote=null,revision=0;
 const clear=()=>{revision++;quote=null;if(get('r-quote'))get('r-quote').innerHTML=''};
 const showNumber=(id,value='')=>{const el=get('r-'+id+'-number');get('r-'+id+'-number-wrap').hidden=false;el.disabled=false;el.value=/^\d+[A-Za-z0-9 ]*$/.test(String(value).trim())?String(value).trim():''};
 const hideNumber=id=>{const el=get('r-'+id+'-number');el.value='';el.disabled=true;get('r-'+id+'-number-wrap').hidden=true};
 const confirmed=(id,lat,lng,number='')=>{points[id]={lat:Number(lat),lng:Number(lng),fromMap:false};showNumber(id,number);get('r-'+id+'-status').textContent='Local confirmado ✓';get('r-'+id+'-results').innerHTML='';clear()};
 const selectPoint=(id,lat,lng)=>{
  const stamp=++seq[id],input=get('r-'+id),status=get('r-'+id+'-status');
  clearTimeout(reverseTimer[id]);confirmed(id,lat,lng);points[id].fromMap=true;pending[id]=true;
  input.value='';status.textContent='Identificando endereço…';
  reverseTimer[id]=setTimeout(async()=>{
   try{
    const result=await api(endpoint+'/reverse',{method:'POST',body:{lat:Number(lat),lng:Number(lng)}});
    if(stamp!==seq[id]||!input.isConnected)return;
    if(result.ok&&result.address){input.value=[result.street,result.neighborhood,result.locality].filter((x,i,a)=>x&&a.indexOf(x)===i).join(' - ')||result.address;const number=get('r-'+id+'-number');if(!number.value&&/^\d+[A-Za-z0-9 ]*$/.test(String(result.house_number||'').trim()))number.value=String(result.house_number).trim();status.textContent=number.value?'Confira o endereço e o número.':'Informe o número do imóvel para continuar.';}
    else status.textContent='Ponto marcado. Digite o endereço completo.';
   }catch(e){if(stamp===seq[id]&&input.isConnected)status.textContent='Ponto marcado. Digite o endereço completo.';}
   finally{if(stamp===seq[id]){pending[id]=false;clear()}}
  },300);
 };
 const openMap=(id,lat,lng)=>{const wrap=get('r-'+id+'-map-wrap');wrap.hidden=false;if(!maps[id])maps[id]=createPickerMap('r-'+id+'-map',{...(Number.isFinite(lat)&&Number.isFinite(lng)?{lat,lng}:{}),onPick:(a,b)=>selectPoint(id,a,b)});else if(Number.isFinite(lat)&&Number.isFinite(lng))maps[id].setPosition(lat,lng);maps[id]?.map?.invalidateSize();return maps[id]};
 for(const id of ['pickup','dest']){
  get('r-'+id).addEventListener('input',()=>{seq[id]++;clearTimeout(reverseTimer[id]);pending[id]=false;if(points[id]?.fromMap){get('r-'+id+'-status').textContent='Ponto marcado. Confira se o endereço corresponde ao local.';}else{points[id]=null;hideNumber(id);get('r-'+id+'-status').textContent='';}get('r-'+id+'-results').innerHTML='';clear()});
  get('r-'+id+'-map-toggle').onclick=()=>{const wrap=get('r-'+id+'-map-wrap');if(!wrap.hidden){wrap.hidden=true;return}openMap(id,points[id]?.lat,points[id]?.lng)};
  get('r-'+id+'-search').onclick=async()=>{const address=v('r-'+id).trim();if(address.length<3)return toast('Digite o endereço.','error');const stamp=++seq[id],btn=get('r-'+id+'-search');clearTimeout(reverseTimer[id]);pending[id]=false;btn.disabled=true;points[id]=null;hideNumber(id);clear();get('r-'+id+'-status').textContent='Buscando…';try{
   const res=await api(endpoint+'/address',{method:'POST',body:{address}});if(stamp!==seq[id]||!root.isConnected||!get('r-'+id+'-results'))return;
   const results=(res.results||[]).filter(x=>Number.isFinite(Number(x.lat))&&Number.isFinite(Number(x.lng))&&x.lat!==null&&x.lng!==null);
   get('r-'+id+'-status').textContent=results.length?'Escolha o endereço encontrado.':'Endereço não encontrado. Marque no mapa.';
   get('r-'+id+'-results').innerHTML=results.map((x,i)=>'<button class="btn btn-outline simple-result" type="button" data-result="'+i+'">'+esc(x.label||x.street)+'</button>').join('');
   get('r-'+id+'-results').querySelectorAll('[data-result]').forEach(el=>el.onclick=()=>{const x=results[Number(el.dataset.result)];get('r-'+id+'-results').innerHTML='';if(x.accuracy==='numero'&&x.house_number&&!x.requires_marker_confirmation){get('r-'+id).value=[x.street,x.neighborhood,x.city].filter((v,i,a)=>v&&a.indexOf(v)===i).join(' - ')||address;confirmed(id,x.lat,x.lng,x.house_number);get('r-'+id+'-map-wrap').hidden=true}else{points[id]=null;openMap(id,Number(x.lat),Number(x.lng));get('r-'+id+'-status').textContent='Toque no mapa para confirmar o número exato.';}});
   if(!results.length)openMap(id);
  }catch(e){if(stamp===seq[id]&&root.isConnected&&get('r-'+id+'-status')){get('r-'+id+'-status').textContent='Não foi possível buscar. Marque no mapa.';openMap(id)}}finally{btn.disabled=false}};
 }
 get('r-location').onclick=()=>{if(!navigator.geolocation)return toast('Localização indisponível.','error');navigator.geolocation.getCurrentPosition(pos=>{if(!get('r-pickup-map'))return;const {latitude,longitude}=pos.coords;openMap('pickup',latitude,longitude);selectPoint('pickup',latitude,longitude)},()=>toast('Não foi possível acessar sua localização.','error'),{enableHighAccuracy:true,timeout:10000})};
 const changeCount=delta=>{const el=get('r-count');el.value=Math.max(1,Math.min(me.pricing.max_packages,(Number(el.value)||1)+delta));clear()};
 get('r-minus').onclick=()=>changeCount(-1);get('r-plus').onclick=()=>changeCount(1);
 get('private-request-form').addEventListener('input',clear);
 get('private-request-form').onsubmit=async e=>{e.preventDefault();if(busy)return;if(pending.pickup||pending.dest)return toast('Aguarde a identificação dos endereços.','error');if(!points.pickup||!points.dest){const id=!points.pickup?'pickup':'dest';get('r-'+id+'-status').textContent='Busque ou marque o endereço no mapa.';get('r-'+id).focus();return toast('Confirme os dois endereços.','error')}busy=true;const btn=get('r-calculate');btn.disabled=true;clear();const stamp=revision;try{
  const body={pickup_address:v('r-pickup'),pickup_number:v('r-pickup-number'),pickup_contact:v('r-pickup-name'),pickup_phone:v('r-pickup-phone'),street:v('r-dest'),address_number:v('r-dest-number'),customer_name:v('r-dest-name'),customer_phone:v('r-dest-phone'),count:v('r-count'),originLat:points.pickup.lat,originLng:points.pickup.lng,destLat:points.dest.lat,destLng:points.dest.lng};
  const response=await api(endpoint+'/quote',{method:'POST',body});if(revision!==stamp||!get('r-quote')||!root.isConnected)return;quote=response;
  get('r-quote').innerHTML='<div class="simple-price"><span>'+Number(quote.distance_km).toFixed(2).replace('.',',')+' km</span><h2>'+money(quote.price.total)+'</h2><button class="btn btn-accent" id="r-confirm" style="width:100%">Solicitar entrega</button></div>';
  get('r-confirm').onclick=async()=>{if(!quote||busy)return;busy=true;const confirm=get('r-confirm');confirm.disabled=true;try{const res=await api(endpoint+'/orders',{method:'POST',body:{quote_id:quote.quote_id}});toast('Entrega solicitada: '+res.delivery.order_code);Object.values(maps).forEach(m=>m?.destroy());if(guest){const token=res.tracking_token||quote.quote_id;location.hash='acompanhar='+encodeURIComponent(token);await renderGuestTracking(root,token,onBack)}else window.__crj?.switchTab('private-orders')}catch(e){toast(e.message,'error');confirm.disabled=false}finally{busy=false}};
 }catch(e){toast(e.message,'error')}finally{busy=false;btn.disabled=false}};
}
function counterCards(d){
 return (d.counteroffers||[]).map(k=>'<div class="card" style="margin:12px 0"><div class="card-body"><strong>Nova proposta de um entregador</strong><p>Valor atual: '+money(d.final_delivery_fee)+'</p><p style="font-size:1.3rem;font-weight:700">Novo valor: '+money(k.proposed_total)+'</p><div class="courier-list-actions"><button class="btn btn-accent" data-counter-accept="'+k.id+'" data-order="'+d.id+'">Aceitar proposta</button><button class="btn btn-outline" data-counter-reject="'+k.id+'" data-order="'+d.id+'">Recusar</button></div><p class="form-hint">A entrega será atribuída ao entregador somente se você aceitar.</p></div></div>').join('');
}
function bindCounters(root,orders,endpoint,body,refresh){
 for(const decision of ['accept','reject'])root.querySelectorAll('[data-counter-'+decision+']').forEach(btn=>btn.onclick=()=>{
  const d=orders.find(x=>Number(x.id)===Number(btn.dataset.order));const id=Number(btn.getAttribute('data-counter-'+decision));const k=d?.counteroffers?.find(x=>x.id===id);if(!k)return;
  confirmDialog(decision==='accept'?'Confirmar a entrega por '+money(k.proposed_total)+'?':'Recusar esta proposta e continuar aguardando?',async()=>{
   if(busy)return;busy=true;try{await api(endpoint(d),{method:'POST',body:{...body,proposal_id:id,decision,expected_total:k.proposed_total}});toast(decision==='accept'?'Proposta aceita. Entregador atribuído.':'Proposta recusada. Seu pedido continua ativo.');await refresh()}catch(e){toast(e.message,'error');await refresh()}finally{busy=false}
  },{title:decision==='accept'?'Aceitar novo valor':'Recusar proposta'});
 });
}
function boostButton(d,attr){return d.boost_available?'<button class="btn btn-accent" '+attr+'>Aumentar oferta</button>':''}
function boostModal(d,endpoint,body,refresh){
 const root=modal({title:'Aumentar oferta',body:'<p>Valor atual: <strong>'+money(d.final_delivery_fee)+'</strong></p><p>A entrega está aguardando um entregador. O adicional vai para quem aceitar.</p><label class="form-label" for="boost-extra">Valor adicional (R$)</label><input class="form-input" id="boost-extra" inputmode="decimal" value="'+esc(String(d.suggested_bonus).replace('.',','))+'" '+(d.custom_bonus?'':'readonly')+'><p style="margin-top:10px">Novo valor: <strong id="boost-total"></strong></p>',footer:'<button class="btn btn-accent" id="boost-confirm">Confirmar aumento</button>'});
 const input=root.querySelector('#boost-extra'),btn=root.querySelector('#boost-confirm');
 const amount=()=>Number(input.value.replace(',','.'));
 const calc=()=>{const total=root.querySelector('#boost-total');if(!total)return;const a=amount();total.textContent=Number.isFinite(a)&&a>0?money(Number(d.final_delivery_fee)+a):'—';btn.disabled=!Number.isFinite(a)||a<0.01||a>100};
 input.oninput=calc;calc();
 btn.onclick=async()=>{if(busy||btn.disabled)return;busy=true;btn.disabled=true;try{await api(endpoint,{method:'POST',body:{...body,extra:amount(),expected_total:d.final_delivery_fee}});closeModal();toast('Oferta aumentada.');await refresh()}catch(e){toast(e.message,'error');if(e.status===409){closeModal();await refresh()}}finally{busy=false;calc()}};
}
function trackingMarkup(d){
 if(!d.tracking)return '';
 return '<div style="margin:12px 0"><strong>Acompanhar entregador</strong><p class="form-hint">'+(d.tracking.courier?'Localização recente do entregador':'Aguardando a localização do entregador.')+'</p><div class="private-map map-box" data-live-map="'+Number(d.id)+'" style="height:250px"></div><p class="form-hint">Verde: coleta · Vermelho: entrega · Azul: motoboy</p></div>';
}
const liveMaps=new Map();
function mountTracking(root,orders){
 for(const [el,map] of liveMaps)if(!el.isConnected){map.remove();liveMaps.delete(el)}
 if(!window.L)return;
 for(const d of orders){
  const el=root.querySelector('[data-live-map="'+Number(d.id)+'"]');if(!el||!d.tracking||liveMaps.has(el))continue;
  const t=d.tracking,points=[];
  const map=L.map(el,{zoomControl:true}).setView([-17.166,-40.33],15);liveMaps.set(el,map);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'&copy; OpenStreetMap contributors'}).addTo(map);
  for(const [point,color,label] of [[t.pickup,'#009568','Coleta'],[t.dropoff,'#dc2626','Entrega'],[t.courier?[t.courier.lat,t.courier.lng]:null,'#2563eb','Entregador']]){
   if(!point||!point.every(x=>typeof x==='number'&&Number.isFinite(x)))continue;
   points.push(point);L.circleMarker(point,{radius:9,color:'#fff',weight:2,fillColor:color,fillOpacity:1}).addTo(map).bindTooltip(label);
  }
  if(points.length===1)map.setView(points[0],16);else if(points.length>1)map.fitBounds(points,{padding:[28,28],maxZoom:16});
  setTimeout(()=>{if(el.isConnected)map.invalidateSize()},100);
 }
}
async function orders(root){
 const data=await api('/api/private/orders');
 root.innerHTML='<div class="card"><div class="card-header"><div class="card-title">Minhas encomendas</div><button class="btn btn-outline btn-sm" id="orders-refresh">Atualizar</button></div><div class="card-body">'+(data.orders.length?data.orders.map(d=>'<article class="courier-list-item"><div class="courier-list-main"><strong>'+esc(d.order_code)+'</strong> '+statusBadge(d.status)+'<p>Coleta: '+esc(d.pickup_address)+'</p><p>Entrega: '+esc(d.street)+' '+esc(d.address_number)+' · '+esc(d.neighborhood)+'</p><p>'+d.package_count+' pacote(s) · '+money(d.final_delivery_fee)+'</p>'+counterCards(d)+trackingMarkup(d)+'</div>'+(d.status==='AGUARDANDO_ATENDIMENTO'?'<div class="courier-list-actions">'+boostButton(d,'data-boost="'+d.id+'"')+'<button class="btn btn-danger btn-sm" data-cancel="'+d.id+'">Cancelar</button></div>':'')+'</article>').join(''):emptyState('Nenhuma encomenda solicitada.'))+'</div></div>';
 mountTracking(root,data.orders);
 root.querySelector('#orders-refresh').onclick=()=>orders(root);
 bindCounters(root,data.orders,d=>'/api/private/orders/'+d.id+'/counter',{},()=>orders(root));
 root.querySelectorAll('[data-boost]').forEach(el=>el.onclick=()=>{const d=data.orders.find(x=>x.id===Number(el.dataset.boost));boostModal(d,'/api/private/orders/'+d.id+'/boost',{},()=>orders(root))});
 root.querySelectorAll('[data-cancel]').forEach(el=>el.onclick=()=>confirmDialog('Cancelar esta solicitação?',()=>act(()=>api('/api/private/orders/'+el.dataset.cancel+'/cancel',{method:'POST'}),()=>orders(root)),{danger:true}));
}

export async function renderGuestRequest(onBack){
 const app=document.getElementById('app');
 app.innerHTML='<div class="content-container"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:12px"><strong>CR Jornada Entregas</strong><button class="btn btn-outline btn-sm" id="guest-back">Voltar</button></div><div id="guest-content"></div></div>';
 app.querySelector('#guest-back').onclick=()=>{history.replaceState(null,'',location.pathname);onBack()};
 const root=app.querySelector('#guest-content');
 try{await request(root,{guest:true,onBack})}catch(e){root.innerHTML='<div class="card"><div class="card-body">'+esc(e.message)+'</div></div>'}
}
let guestPoll=null;
export async function renderGuestTracking(root,token,onBack){
 clearTimeout(guestPoll);
 root.innerHTML='<div class="card"><div class="card-body"><h2>Acompanhar entrega</h2><p>Carregando...</p></div></div>';
 try{
  const {delivery:d}=await api('/api/guest/track',{method:'POST',body:{token}});
  const link=location.origin+'/#acompanhar='+encodeURIComponent(token);
  root.innerHTML='<div class="card"><div class="card-body"><h2>Pedido '+esc(d.order_code)+'</h2><p>'+statusBadge(d.status)+'</p><p>'+money(d.final_delivery_fee)+' · '+Number(d.billed_distance_km).toFixed(2).replace('.',',')+' km</p>'+counterCards(d)+trackingMarkup(d)+'<p class="form-hint">Guarde este link privado para acompanhar seu pedido, sem login. Não compartilhe com desconhecidos.</p><input class="form-input" readonly id="guest-link" value="'+esc(link)+'"><button class="btn btn-outline" id="guest-copy">Copiar link</button> <button class="btn btn-accent" id="guest-refresh">Atualizar</button> <button class="btn btn-outline" id="guest-new">Voltar ao início</button>'+(d.boost_available?'<div style="margin-top:12px"><p class="form-hint">Ainda aguardando? Você pode aumentar o valor para incentivar o aceite.</p>'+boostButton(d,'id="guest-boost"')+'</div>':'')+(d.status==='AGUARDANDO_ATENDIMENTO'?'<button class="btn btn-danger" id="guest-cancel" style="width:100%;margin-top:12px">Cancelar entrega</button>':'')+'</div></div>';
  mountTracking(root,[d]);
  bindCounters(root,[d],()=>'/api/guest/counter',{token},()=>renderGuestTracking(root,token,onBack));
  root.querySelector('#guest-copy').onclick=async()=>{try{await navigator.clipboard.writeText(link);toast('Link copiado.')}catch{root.querySelector('#guest-link').select();toast('Selecione e copie o link.')}};
  root.querySelector('#guest-refresh').onclick=()=>renderGuestTracking(root,token,onBack);
  const boost=root.querySelector('#guest-boost');if(boost)boost.onclick=()=>boostModal(d,'/api/guest/boost',{token},()=>renderGuestTracking(root,token,onBack));
  const poll=()=>{if(!root.isConnected||!location.hash.includes(encodeURIComponent(token)))return;if(busy||document.querySelector('.modal-backdrop')||document.hidden){guestPoll=setTimeout(poll,30000);return}renderGuestTracking(root,token,onBack)};
  if(!['ENTREGUE','CANCELADA'].includes(d.status))guestPoll=setTimeout(poll,30000);
  const cancel=root.querySelector('#guest-cancel');
  if(cancel)cancel.onclick=()=>confirmDialog('Deseja cancelar esta entrega? Esta ação não pode ser desfeita.',async()=>{
   if(cancel.disabled)return;cancel.disabled=true;
   try{await api('/api/guest/cancel',{method:'POST',body:{token}});toast('Entrega cancelada.');await renderGuestTracking(root,token,onBack)}
   catch(e){toast(e.message,'error');await renderGuestTracking(root,token,onBack)}
   finally{cancel.disabled=false}
  },{danger:true,title:'Cancelar entrega'});
  root.querySelector('#guest-new').onclick=()=>{history.replaceState(null,'',location.pathname+location.search);onBack()};
 }catch(e){root.innerHTML='<div class="card"><div class="card-body"><p>'+esc(e.message)+'</p><button class="btn btn-outline" id="guest-return">Voltar ao início</button></div></div>';root.querySelector('#guest-return').onclick=()=>{history.replaceState(null,'',location.pathname+location.search);onBack()}}
}
