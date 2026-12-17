import {getServiceStatus,serviceBanner} from './service-status.js?v=2.4.77';
import {trackingDetails} from './tracking-profile.js?v=2.4.87';
import {addressSelectorMarkup,bindAddressSelector,getAddresses} from './client-addresses.js?v=2.4.69';
import {purchaseSummary} from './shopping.js?v=2.4.87';
import {guestTrackingInterval} from './performance.js?v=2.4.87';
import {deliveryReviewButton,bindDeliveryReviews} from './feedback.js?v=2.4.69';
import {validTrackingPoint,applyCourierFix,clearCourierMotion,courierMarkerHtml} from './tracking-motion.js?v=2.4.69';
import {renderClientHome,renderClientSupport} from './client-home.js?v=2.4.81';
import {chatButton,bindChat,notifyChat} from './delivery-chat.js?v=2.4.38';
import {api,esc,money,toast,state,modal,closeModal,emptyState,statusBadge,confirmDialog} from './core.js';
import {createPickerMap} from './maps-ui.js?v=2.4.38';
import {resolveMapStreet} from './local-address.js?v=2.4.38';
import {parseAddress,searchLocalAddresses,filterExternalAddresses,normalizeStreet,normalizeNumber} from './address-search.js?v=2.4.38';
import {freshPosition} from './fresh-location.js';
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
 if(view==='home')return renderClientHome(root,state.user.name,id=>window.__crj.switchTab(id),state.user.shopping_navigation);
 if(view==='support')return renderClientSupport(root,id=>window.__crj.switchTab(id));
 if(view==='orders'||view==='tracking')return orders(root,view==='tracking');
 return request(root);
}
async function admin(root){
 const [s,c]=await Promise.all([api('/api/admin/private/settings'),api('/api/admin/private/clients')]);
 const publicLink=location.origin+'/cliente?solicitar=1';
 const guestOpen=s.enabled&&s.pricing.allow_guest!==false;
 root.innerHTML=`<div class="card"><div class="card-header courier-list-header"><div><div class="card-title">👥 Clientes particulares</div><span class="form-hint">${s.enabled?'Cadastro público aberto':'Cadastro público fechado'}</span></div><button class="btn btn-accent" id="private-settings">Configurar tarifas</button></div><div class="card-body"><p>Modalidade: <strong>${esc(pricingModes.find(x=>x[0]===s.pricing.mode)?.[1]||'')}</strong></p><p class="form-hint">Distância máxima: ${s.pricing.max_km} km</p></div></div><div class="card"><div class="card-header"><div class="card-title">🔗 Link para clientes</div><span class="status-badge ${guestOpen?'status-ATIVO':'status-CANCELADA'}">${guestOpen?'Disponível':'Desativado'}</span></div><div class="card-body"><p>Compartilhe este link para solicitar entregas sem login.</p><input class="form-input" id="public-order-link" readonly value="${esc(publicLink)}" aria-label="Link público para solicitar entregas" style="margin:10px 0"><div style="display:flex;flex-wrap:wrap;gap:8px"><button class="btn btn-accent" id="copy-order-link">Copiar link</button><a class="btn btn-outline" href="${esc(publicLink)}" target="_blank" rel="noopener noreferrer">Abrir link</a></div>${guestOpen?'':'<p class="form-hint">Para receber pedidos, abra Configurar tarifas e marque as opções de cadastro público e pedidos sem cadastro.</p>'}</div></div><div class="card"><div class="card-header"><div class="card-title">Clientes cadastrados</div></div><div class="card-body">${c.clients.length?c.clients.map(x=>`<article class="courier-list-item"><div class="courier-list-main"><div class="courier-list-name"><strong>${esc(x.name)}</strong><span class="status-badge ${x.approved?'status-ATIVO':'status-AGUARDANDO_ATENDIMENTO'}">${x.approved?'Ativo':'Bloqueado'}</span></div><p class="form-hint">${esc(x.phone)} · ${x.orders} pedido(s)</p></div><div class="courier-list-actions"><a class="btn btn-outline btn-sm" href="https://wa.me/${encodeURIComponent(x.phone)}" target="_blank" rel="noopener">WhatsApp</a><button class="btn ${x.approved?'btn-outline':'btn-accent'} btn-sm" data-approve="${x.user_id}">${x.approved?'Bloquear':'Desbloquear'}</button><button class="btn btn-danger btn-sm" data-delete-client="${x.user_id}">Excluir</button><button class="btn btn-danger btn-sm" data-permanent-client="${x.user_id}">Excluir definitivamente</button></div></article>`).join(''):emptyState('Nenhum cliente cadastrado.')}</div></div>`;
 root.querySelector('#private-settings').onclick=()=>settingsModal(s,()=>admin(root));
 root.querySelector('#copy-order-link').onclick=async()=>{try{await navigator.clipboard.writeText(publicLink);toast('Link copiado.')}catch{const input=root.querySelector('#public-order-link');input.focus();input.select();toast('Selecione e copie o link.')}};
 root.querySelectorAll('[data-delete-client]').forEach(el=>el.onclick=()=>{const x=c.clients.find(x=>x.user_id===Number(el.dataset.deleteClient));if(!x)return;confirmDialog('Excluir o cadastro de '+esc(x.name)+'? O acesso será encerrado e o telefone poderá ser cadastrado novamente. Pedidos, histórico financeiro e eventuais saldos serão preservados para conferência. Entregas em andamento não serão canceladas automaticamente.',()=>act(()=>api('/api/admin/private/clients/'+x.user_id,{method:'DELETE'}),()=>admin(root)),{danger:true,title:'Excluir cliente'});});
 root.querySelectorAll('[data-permanent-client]').forEach(el=>el.onclick=()=>{const x=c.clients.find(x=>x.user_id===Number(el.dataset.permanentClient));if(!x)return;confirmDialog('Excluir definitivamente '+esc(x.name)+' e impedir novos cadastros com este WhatsApp? Esta ação é permanente. O histórico de pedidos e registros financeiros será preservado.',()=>act(()=>api('/api/admin/private/clients/'+x.user_id+'/permanent',{method:'DELETE'}),()=>admin(root)),{danger:true,title:'Excluir e impedir novo cadastro'});});
 root.querySelectorAll('[data-approve]').forEach(el=>el.onclick=()=>{const x=c.clients.find(x=>x.user_id===Number(el.dataset.approve));confirmDialog(x.approved?'Bloquear novas solicitações deste cliente?':'Desbloquear o acesso deste cliente?',()=>act(()=>api('/api/admin/private/clients/'+x.user_id,{method:'PUT',body:{approved:!x.approved}}),()=>admin(root)),{danger:!!x.approved,title:x.approved?'Bloquear cliente':'Desbloquear cliente'})});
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
 let service=await getServiceStatus();if(!root.isConnected)return;
 const me=await api(guest?endpoint+'/config':endpoint+'/me');if(!root.isConnected)return;
 if(!me.approved||!me.enabled){root.innerHTML='<div class="card"><div class="card-body"><h2>Nova encomenda</h2><p>'+(!me.approved?'Seu acesso está bloqueado. Contate o administrador.':'Novas solicitações estão temporariamente indisponíveis.')+'</p><button class="btn btn-outline" id="p-refresh">Atualizar</button></div></div>';root.querySelector('#p-refresh').onclick=()=>request(root,{guest,onBack});return}
 const address=(id,label,person)=>`<div class="simple-stop"><h3>${label}</h3>${guest?'':addressSelectorMarkup('saved-'+id,'Usar endereço salvo')}<label class="form-label" for="r-${id}">Endereço completo</label><div class="simple-address"><input class="form-input" id="r-${id}" required placeholder="Rua, número e bairro" autocomplete="off"><button class="btn btn-outline btn-sm" type="button" id="r-${id}-search">Buscar</button></div><div id="r-${id}-results"></div><div class="simple-location"><span id="r-${id}-status" class="form-hint"></span><button class="btn btn-outline btn-sm" type="button" id="r-${id}-map-toggle">Marcar no mapa</button></div>${id==='pickup'?'<button id="r-location" class="btn btn-outline cr-locate" type="button">◎ Usar minha localização atual</button>':''}<div hidden id="r-${id}-map-wrap"><div id="r-${id}-map" class="map-box private-map cr-picker"></div><p class="form-hint">Toque ou arraste o marcador para ajustar o local exato.</p><button type="button" class="btn btn-accent btn-sm" id="r-${id}-map-confirm">Confirmar este local</button></div><div class="form-group" id="r-${id}-number-wrap" hidden><label class="form-label" for="r-${id}-number">Número *</label><input class="form-input" id="r-${id}-number" placeholder="Ex.: 123" maxlength="30" disabled required pattern="[0-9][A-Za-z0-9 ]*" title="Informe o número do imóvel, por exemplo 123 ou 123 A"></div>${field('r-'+id+'-name',person)}${field('r-'+id+'-phone',id==='pickup'?'WhatsApp de quem entrega':'WhatsApp de quem recebe','tel')}</div>`;
 root.innerHTML=`<div class="card simple-order"><div class="card-header"><div class="card-title">Enviar encomenda</div></div><div class="card-body"><div id="r-service-notice" ${service.enabled===true?'hidden':''}>${service.enabled===true?'':serviceBanner(service)}</div><form id="private-request-form">${address('pickup','Remetente (Quem envia)','Quem entrega o pacote? (Com quem o motoboy retira)')}${address('dest','Destinatário (Quem recebe)','Quem recebe o pacote? (Quem o motoboy entrega)')}<div class="simple-quantity"><label class="form-label" for="r-count">Quantidade de pacotes</label><div class="simple-counter"><button type="button" class="btn btn-outline" id="r-minus" aria-label="Diminuir quantidade">−</button><input class="form-input" id="r-count" type="number" inputmode="numeric" min="1" max="${me.pricing.max_packages}" step="1" value="1" required><button type="button" class="btn btn-outline" id="r-plus" aria-label="Aumentar quantidade">＋</button></div></div><div class="form-group"><label class="form-label" for="r-payment">Forma de pagamento da entrega *</label><select class="form-select" id="r-payment" required><option value="">Selecione a forma de pagamento</option><option value="PIX">Pix</option><option value="DINHEIRO">Dinheiro</option>${!guest&&me.wallet?.enabled?'<option value="CARTEIRA">Saldo da carteira ('+money(me.wallet.balance_cents/100)+')</option>':''}</select></div><button class="btn btn-accent" id="r-calculate" type="submit" style="width:100%" ${service.enabled===true?'':'disabled'}>${service.enabled===true?'Calcular preço':'Em breve — solicitações indisponíveis'}</button></form><div id="r-quote" style="margin-top:12px"></div></div></div>`;
 const get=id=>root.querySelector('#'+id),v=id=>get(id).value;
 for(const id of ['pickup','dest']){const el=get('r-'+id+'-phone');el.placeholder='(DDD) 99999-9999';el.autocomplete='tel';el.inputMode='tel';el.maxLength=22;}
 const points={pickup:null,dest:null},maps={pickup:null,dest:null},seq={pickup:0,dest:0},pending={pickup:false,dest:false},reverseTimer={pickup:null,dest:null};
 const requested={pickup:null,dest:null};
 let quote=null,revision=0;
 const clear=()=>{revision++;quote=null;if(get('r-quote'))get('r-quote').innerHTML=''};
 const mountedForm=get('private-request-form');let checkingService=false;
 function applyService(next){if(!mountedForm.isConnected)return;const changed=service.enabled!==next.enabled;service=next;const allowed=service.enabled===true,btn=get('r-calculate'),notice=get('r-service-notice');if(!allowed&&changed)clear();btn.disabled=!allowed||busy;btn.textContent=allowed?'Calcular preço':'Em breve — solicitações indisponíveis';notice.hidden=allowed;if(changed)notice.innerHTML=allowed?'':serviceBanner(service);}
 async function refreshService(){if(checkingService)return;checkingService=true;try{applyService(await getServiceStatus())}finally{checkingService=false}}
 const statusTimer=setInterval(()=>{if(!mountedForm.isConnected){clearInterval(statusTimer);return}if(!document.hidden)void refreshService()},15000);
 const showNumber=(id,value='')=>{const el=get('r-'+id+'-number');get('r-'+id+'-number-wrap').hidden=false;el.disabled=false;el.value=/^\d+[A-Za-z0-9 ]*$/.test(String(value).trim())?String(value).trim():''};
 const hideNumber=id=>{const el=get('r-'+id+'-number');el.value='';el.disabled=true;get('r-'+id+'-number-wrap').hidden=true};
 const confirmed=(id,lat,lng,number='')=>{points[id]={lat:Number(lat),lng:Number(lng),fromMap:false};showNumber(id,number);get('r-'+id+'-status').textContent='Local confirmado ✓';get('r-'+id+'-results').innerHTML='';clear()};
 const selectPoint=(id,lat,lng,accuracy=null)=>{
  const stamp=++seq[id],input=get('r-'+id),status=get('r-'+id+'-status');
  const selected=requested[id],savedNumber=selected?get('r-'+id+'-number').value||selected.number:'';
  clearTimeout(reverseTimer[id]);maps[id]?.setAccuracy?.(accuracy);confirmed(id,lat,lng,savedNumber);points[id].fromMap=true;pending[id]=true;
  if(!selected)input.value='';status.textContent='Identificando endereço…';
  reverseTimer[id]=setTimeout(async()=>{
   try{
    const result=await resolveMapStreet(maps[id]?.map,Number(lat),Number(lng),accuracy);
    if(stamp!==seq[id]||!input.isConnected)return;
    if(result.status==='named'){
     if(selected&&normalizeStreet(result.street)!==normalizeStreet(selected.street)){
      points[id]=null;status.textContent='O mapa indica '+result.street+'. Confirme qual rua corresponde ao imóvel.';
      const box=get('r-'+id+'-results');box.replaceChildren();
      for(const [label,street,keep] of [['Manter '+selected.street,selected.street,true],['Usar '+result.street,result.street,false]]){const b=document.createElement('button');b.type='button';b.className='btn btn-outline simple-result';b.textContent=label;b.onclick=()=>{if(stamp!==seq[id])return;input.value=keep?[street,selected.locality].filter(Boolean).join(' - '):street;confirmed(id,lat,lng,keep?savedNumber:'');points[id].fromMap=true;requested[id]=keep?selected:null;status.textContent='Local confirmado. Confira a rua e o número.';};box.append(b)}
     }else{input.value=selected?[result.street,selected.locality].filter(Boolean).join(' - '):result.street;status.textContent='Rua identificada no nosso mapa. Confira o nome e o número.';}
    }else if(result.status==='ambiguous'){
     status.textContent='Há mais de uma possibilidade ou o GPS está impreciso. Escolha a rua correta ou ajuste o marcador.';
     const options=get('r-'+id+'-results');options.replaceChildren();
     if(selected){points[id]=null;const keepButton=document.createElement('button');keepButton.type='button';keepButton.className='btn btn-outline simple-result';keepButton.textContent='Manter '+selected.street;keepButton.onclick=()=>{if(stamp!==seq[id])return;input.value=[selected.street,selected.locality].filter(Boolean).join(' - ');confirmed(id,lat,lng,savedNumber);points[id].fromMap=true;status.textContent='Local confirmado manualmente. Confira o número.';};options.append(keepButton)}
     for(const candidate of result.candidates){
      if(!candidate.name)continue;
      const button=document.createElement('button');button.type='button';button.className='btn btn-outline simple-result';button.textContent=candidate.name;
      button.onclick=()=>{if(stamp!==seq[id])return;const keep=selected&&normalizeStreet(selected.street)===normalizeStreet(candidate.name);input.value=keep?[candidate.name,selected.locality].filter(Boolean).join(' - '):candidate.name;confirmed(id,lat,lng,keep?savedNumber:'');points[id].fromMap=true;if(!keep)requested[id]=null;status.textContent='Rua confirmada. Confira o número do imóvel.';clear();};
      options.append(button);
     }
    }else status.textContent=result.status==='unnamed'?'Rua sem nome no mapa. Digite o nome da rua e o número; o ponto está confirmado.':'Ponto marcado. Digite o endereço completo e o número.';
   }catch(e){if(stamp===seq[id]&&input.isConnected)status.textContent='Ponto marcado. Digite o endereço completo e o número.';}
   finally{if(stamp===seq[id]){pending[id]=false;clear()}}
  },300);
 };
 const openMap=(id,lat,lng)=>{const wrap=get('r-'+id+'-map-wrap');wrap.hidden=false;if(!maps[id])maps[id]=createPickerMap('r-'+id+'-map',{...(Number.isFinite(lat)&&Number.isFinite(lng)?{lat,lng}:{}),onPick:(a,b)=>selectPoint(id,a,b)});else if(Number.isFinite(lat)&&Number.isFinite(lng))maps[id].setPosition(lat,lng);maps[id]?.map?.invalidateSize();return maps[id]};
 for(const id of ['pickup','dest']){
  get('r-'+id).addEventListener('input',()=>{seq[id]++;clearTimeout(reverseTimer[id]);pending[id]=false;requested[id]=null;if(points[id]?.fromMap){get('r-'+id+'-status').textContent='Ponto marcado. Confira se o endereço corresponde ao local.';}else{points[id]=null;hideNumber(id);get('r-'+id+'-status').textContent='';}get('r-'+id+'-results').innerHTML='';clear()});
  get('r-'+id+'-map-toggle').onclick=()=>{const wrap=get('r-'+id+'-map-wrap');if(!wrap.hidden){wrap.hidden=true;return}openMap(id,points[id]?.lat,points[id]?.lng)};
  get('r-'+id+'-map-confirm').onclick=()=>{const p=maps[id]?.getPosition();if(p)selectPoint(id,p.lat,p.lng);};
  get('r-'+id+'-number').addEventListener('input',()=>{if(requested[id]){requested[id].number=normalizeNumber(v('r-'+id+'-number'));points[id]=null;get('r-'+id+'-status').textContent='Número alterado. Confirme novamente o local no mapa.';}clear()});
  get('r-'+id+'-search').onclick=async()=>{const raw=v('r-'+id).trim(),oldQuery=parseAddress(raw),separateNumber=get('r-'+id+'-number').disabled?'':normalizeNumber(v('r-'+id+'-number'));const address=separateNumber&&!oldQuery.number?[oldQuery.street,separateNumber,oldQuery.locality].filter(Boolean).join(', '):raw;if(address.length<3)return toast('Digite o endereço.','error');const stamp=++seq[id],btn=get('r-'+id+'-search');clearTimeout(reverseTimer[id]);pending[id]=true;btn.disabled=true;points[id]=null;requested[id]=null;hideNumber(id);clear();get('r-'+id+'-status').textContent='Buscando rua e número…';try{
   let q=parseAddress(address),results=[];
   try{const local=await searchLocalAddresses(address);q=local.query;results=local.results;}catch(e){}
   if(q.number){try{const res=await api(endpoint+'/address',{method:'POST',body:{address,learned_only:true}});const learned=(res.results||[]).filter(x=>x.source==='crj_learned');results=[...learned,...results.filter(x=>!learned.some(l=>l.neighborhood&&normalizeStreet(l.neighborhood)===normalizeStreet(x.neighborhood)))];}catch(e){}}
   if(!results.length){try{const res=await api(endpoint+'/address',{method:'POST',body:{address}});results=filterExternalAddresses(res.results,q);}catch(e){}}
   if(stamp!==seq[id]||!root.isConnected||!get('r-'+id+'-results'))return;
   const input=get('r-'+id),status=get('r-'+id+'-status'),box=get('r-'+id+'-results');
   requested[id]={street:q.street,number:q.number,locality:q.locality};input.value=[q.street,q.locality].filter(Boolean).join(' - ');showNumber(id,q.number);
   status.textContent=results.length?'Escolha o endereço e o bairro.':'Número não localizado. Marque o imóvel no mapa.';
   box.replaceChildren();
   const choose=x=>{if(stamp!==seq[id])return;box.replaceChildren();const number=q.number||x.house_number||'';requested[id]={street:x.street,number,locality:x.neighborhood||q.locality};input.value=[x.street,x.neighborhood||q.locality].filter(Boolean).join(' - ');showNumber(id,number);points[id]=null;const m=openMap(id,Number(x.lat),Number(x.lng));m?.map?.setView([Number(x.lat),Number(x.lng)],18);status.textContent=x.source==='crj_learned'?'Local verificado por entregas anteriores. Confira e confirme o imóvel no mapa.':x.accuracy==='numero'?'Número '+number+' localizado. Confira e confirme o imóvel no mapa.':x.accuracy==='aproximado'?'Referência do nº '+x.reference_number+'. Ajuste o marcador para o nº '+number+' e confirme.':'Localizamos a rua, não o imóvel. Ajuste e confirme o marcador.';};
   for(const x of results){const b=document.createElement('button');b.type='button';b.className='btn btn-outline simple-result';b.textContent=x.label||x.street;b.onclick=()=>choose(x);box.append(b)}
   if(results.length===1)choose(results[0]);else if(!results.length){openMap(id);status.textContent='Não encontramos o número. Informe o endereço e marque o imóvel.';}
  }catch(e){if(stamp===seq[id]&&root.isConnected&&get('r-'+id+'-status')){get('r-'+id+'-status').textContent='Não foi possível buscar. Marque o imóvel no mapa.';openMap(id)}}finally{if(stamp===seq[id])pending[id]=false;btn.disabled=false}};
 }
 if(!guest){
  getAddresses().then(addresses=>{if(!root.isConnected)return;for(const id of ['pickup','dest'])bindAddressSelector(get('saved-'+id),a=>{
   seq[id]++;clearTimeout(reverseTimer[id]);pending[id]=false;requested[id]=null;get('r-'+id+'-results').innerHTML='';
   if(!a){points[id]=null;get('r-'+id).value='';get('r-'+id+'-name').value='';get('r-'+id+'-phone').value='';get('r-'+id+'-status').textContent='';hideNumber(id);clear();return;}
   get('r-'+id).value=[a.street,a.neighborhood].filter(Boolean).join(' - ');get('r-'+id+'-name').value=a.recipient;get('r-'+id+'-phone').value=a.phone;requested[id]={street:a.street,number:a.number,locality:a.neighborhood};confirmed(id,a.lat,a.lng,a.number);maps[id]?.setPosition(a.lat,a.lng);get('r-'+id+'-map-wrap').hidden=true;get('r-'+id+'-status').textContent='Endereço salvo confirmado ✓';
  },{addresses}).catch(e=>toast(e.message,'error'))}).catch(e=>toast(e.message,'error'));
 }
 get('r-location').onclick=async()=>{
  const id='pickup',btn=get('r-location'),input=get('r-pickup'),status=get('r-pickup-status'),stamp=++seq[id];
  clearTimeout(reverseTimer[id]);pending[id]=true;points[id]=null;requested[id]=null;input.value='';hideNumber(id);get('r-pickup-results').innerHTML='';clear();
  btn.disabled=true;btn.textContent='Localizando…';status.textContent='Obtendo GPS atual. Não use o endereço anterior.';
  try{
   const p=await freshPosition(navigator.geolocation);if(stamp!==seq[id]||!input.isConnected)return;
   const {latitude,longitude,accuracy}=p.coords;
   const map=openMap(id,latitude,longitude);map?.setPosition(latitude,longitude,{pan:true});map?.map?.setZoom(Math.max(map.map.getZoom(),17));
   selectPoint(id,latitude,longitude,accuracy);
  }catch(e){if(stamp===seq[id]&&input.isConnected){pending[id]=false;status.textContent=e.message;toast(e.message,'error');openMap(id);}}
  finally{if(btn.isConnected){btn.disabled=false;btn.textContent='◎ Usar minha localização atual';}}
 };
 const changeCount=delta=>{const el=get('r-count');el.value=Math.max(1,Math.min(me.pricing.max_packages,(Number(el.value)||1)+delta));clear()};
 get('r-minus').onclick=()=>changeCount(-1);get('r-plus').onclick=()=>changeCount(1);
 get('private-request-form').addEventListener('input',clear);
 get('private-request-form').onsubmit=async e=>{e.preventDefault();if(busy||service.enabled!==true)return;if(pending.pickup||pending.dest)return toast('Aguarde a identificação dos endereços.','error');if(!points.pickup||!points.dest){const id=!points.pickup?'pickup':'dest';get('r-'+id+'-status').textContent='Busque ou marque o endereço no mapa.';get('r-'+id).focus();return toast('Confirme os dois endereços.','error')}busy=true;const btn=get('r-calculate');btn.disabled=true;clear();const stamp=revision;try{
  applyService(await getServiceStatus());if(service.enabled!==true)return;
  const body={pickup_address:v('r-pickup'),pickup_number:v('r-pickup-number'),pickup_contact:v('r-pickup-name'),pickup_phone:v('r-pickup-phone'),street:v('r-dest'),address_number:v('r-dest-number'),customer_name:v('r-dest-name'),customer_phone:v('r-dest-phone'),count:v('r-count'),payment_method:v('r-payment'),originLat:points.pickup.lat,originLng:points.pickup.lng,destLat:points.dest.lat,destLng:points.dest.lng};
  const response=await api(endpoint+'/quote',{method:'POST',body});if(revision!==stamp||!mountedForm.isConnected||service.enabled!==true)return;applyService(await getServiceStatus());if(revision!==stamp||!mountedForm.isConnected||service.enabled!==true)return;quote=response;
  get('r-quote').innerHTML='<div class="simple-price"><span>'+Number(quote.distance_km).toFixed(2).replace('.',',')+' km</span><h2>'+money(quote.price.total)+'</h2><p>Pagamento: '+esc(quote.payment_method==='CARTEIRA'?'Saldo da carteira':quote.payment_method==='PIX'?'Pix':'Dinheiro')+'</p><button class="btn btn-accent" id="r-confirm" style="width:100%">Solicitar entrega</button></div>';
  get('r-confirm').onclick=async()=>{if(!quote||busy||service.enabled!==true)return;busy=true;const confirm=get('r-confirm');confirm.disabled=true;try{applyService(await getServiceStatus());if(service.enabled!==true||!quote)return;const res=await api(endpoint+'/orders',{method:'POST',body:{quote_id:quote.quote_id}});toast('Entrega solicitada: '+res.delivery.order_code);Object.values(maps).forEach(m=>m?.destroy());if(guest){const token=res.tracking_token||quote.quote_id;location.hash='acompanhar='+encodeURIComponent(token);await renderGuestTracking(root,token,onBack)}else window.__crj?.switchTab('private-orders')}catch(e){toast(e.message,'error');confirm.disabled=false}finally{busy=false}};
 }catch(e){toast(e.message,'error');if(e.status===409)void refreshService()}finally{busy=false;if(btn.isConnected)btn.disabled=service.enabled!==true}};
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
const liveMaps=new Map();
const trackingTime=t=>{const raw=String(t?.courier?.updated_at||'').replace(' ','T');const n=Date.parse(/Z$|[+-]\d{2}:?\d{2}$/.test(raw)?raw:raw+'Z');return Number.isFinite(n)?n:null};
const trackingLabel=t=>{const at=trackingTime(t);return t?.courier&&at!==null&&Date.now()-at<=90000?'Atualização automática · GPS às '+new Date(at).toLocaleTimeString('pt-BR',{timeZone:'America/Sao_Paulo',hour:'2-digit',minute:'2-digit',second:'2-digit'}):'Aguardando localização atualizada do entregador.'};
function trackingMarkup(d){
 if(!d.tracking)return '';
 return '<section class="cr-live"><div class="cr-live-head"><strong>Acompanhar entrega</strong><span class="cr-live-badge">● Em andamento</span></div><p class="form-hint" data-live-status="'+Number(d.id)+'">'+esc(trackingLabel(d.tracking))+'</p><div class="private-map map-box cr-live-map" data-live-map="'+Number(d.id)+'"></div><div class="cr-live-footer"><span>🟢 Coleta</span><span>🔴 Destino</span><span>🏍️ Entregador</span><button class="btn btn-outline btn-sm" data-live-center="'+Number(d.id)+'" type="button">Centralizar</button></div>'+trackingDetails(d)+'</section>';
}
const markerSvg={
 pickup:'<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10"/></svg>',
 dropoff:'<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11l9-8 9 8M5 10v10h14V10M10 20v-6h4v6"/></svg>',
 courier:courierMarkerHtml
};
function liveIcon(type){return L.divIcon({className:type==='courier'?'cr-moto-marker':'cr-map-icon cr-'+type,html:markerSvg[type],iconSize:type==='courier'?[64,64]:[34,34],iconAnchor:type==='courier'?[32,32]:[17,17]})}
const validPoint=validTrackingPoint;
function preserveMaps(root){return [...root.querySelectorAll('[data-live-map]')].map(el=>[el.dataset.liveMap,el])}
function restoreMaps(root,saved){for(const [id,el] of saved){const fresh=root.querySelector('[data-live-map="'+id+'"]');if(fresh)fresh.replaceWith(el)}}
function centerTracking(entry){const points=Object.values(entry.markers).filter(Boolean).map(m=>m.getLatLng());if(points.length>1)entry.map.fitBounds(points,{padding:[36,36],maxZoom:17});else if(points.length===1)entry.map.setView(points[0],17)}
function mountTracking(root,orders){
 for(const [el,entry] of liveMaps)if(!el.isConnected){clearCourierMotion(entry);entry.map.remove();liveMaps.delete(el)}
 if(!window.L)return;
 for(const d of orders){
  const el=root.querySelector('[data-live-map="'+Number(d.id)+'"]');if(!el||!d.tracking)continue;
  const t=d.tracking;let entry=liveMaps.get(el),fresh=!entry;
  if(!entry){
   const map=L.map(el,{zoomControl:true}).setView([-17.1653,-40.3306],15);
   window.crjAddBasemap(map);
   entry={el,map,markers:{},route:L.layerGroup().addTo(map),routeKey:'',frame:null,lastFix:null,motion:null};liveMaps.set(el,entry);
  }
  const at=trackingTime(t),courier=at!==null&&Date.now()-at<=90000&&t.courier?[t.courier.lat,t.courier.lng]:null;
  for(const [type,point,label] of [['pickup',t.pickup,'Coleta'],['dropoff',t.dropoff,'Destino'],['courier',courier,'Entregador']]){
   if(!validPoint(point)){if(entry.markers[type]){if(type==='courier')clearCourierMotion(entry);entry.map.removeLayer(entry.markers[type]);delete entry.markers[type];if(type==='courier')entry.lastFix=null;}continue;}
   if(!entry.markers[type])entry.markers[type]=L.marker(point,{icon:liveIcon(type),zIndexOffset:type==='courier'?1000:0}).addTo(entry.map).bindTooltip(label);
   if(type==='courier'){applyCourierFix(entry,point,at,t.courier?.accuracy);entry.lastFix=entry.motion?.at??null;}
   else entry.markers[type].setLatLng(point);
  }
  const route=Array.isArray(t.route_geometry)?t.route_geometry.filter(validPoint):[];
  const routeKey=JSON.stringify(route);
  if(routeKey!==entry.routeKey){entry.route.clearLayers();if(route.length>1){L.polyline(route,{color:'#fff',weight:8,opacity:.95}).addTo(entry.route);L.polyline(route,{color:'#009568',weight:5,opacity:.9}).addTo(entry.route);}entry.routeKey=routeKey;}
  if(fresh)centerTracking(entry);
  const center=root.querySelector('[data-live-center="'+Number(d.id)+'"]');if(center)center.onclick=()=>centerTracking(entry);
  setTimeout(()=>{if(el.isConnected)entry.map.invalidateSize({pan:false})},100);
 }
}
function markTrackingUnavailable(root){
 for(const el of root.querySelectorAll('[data-live-map]')){
  const entry=liveMaps.get(el);if(!entry)continue;
  const label=root.querySelector('[data-live-status="'+el.dataset.liveMap+'"]');
  if(label)label.textContent='Conexão instável. Tentando atualizar…';
  if(entry.lastFix!==null&&Date.now()-entry.lastFix>90000&&entry.markers.courier){clearCourierMotion(entry);entry.map.removeLayer(entry.markers.courier);delete entry.markers.courier;entry.lastFix=null;}
 }
}
function deliveryCode(d){
 if(!/^\d{4}$/.test(d.delivery_code)||!['PEDIDO_COLETADO','SAIU_PARA_ENTREGA'].includes(d.status))return '';
 return '<div class="cr-delivery-code">Código de entrega<strong>'+esc(d.delivery_code)+'</strong><small>Envie este código para quem vai receber a encomenda. Peça que informe o código ao entregador somente no momento da entrega.</small></div>';
}
async function orders(root,trackingOnly=false){
 let data;try{data=await api('/api/private/orders')}catch(e){if(root.isConnected&&root.querySelector('[data-live-map]')&&![401,403,404].includes(e.status)){markTrackingUnavailable(root);return}throw e}
 if(!root.isConnected)return;
 const saved=preserveMaps(root);
 if(trackingOnly)data.orders=data.orders.filter(d=>!['ENTREGUE','CANCELADA'].includes(d.status)||d.status==='ENTREGUE'&&!d.reviewed&&Date.now()-Date.parse(String(d.updated_at||'').replace(' ','T').replace(/Z?$/,'Z'))<86400000);
 const refresh=()=>orders(root,trackingOnly);
 root.innerHTML='<div class="card"><div class="card-header"><div class="card-title">'+(trackingOnly?'Acompanhar entrega':'Minhas entregas')+'</div><button class="btn btn-outline btn-sm" id="orders-refresh">Atualizar</button></div><div class="card-body">'+(data.orders.length?data.orders.map(d=>'<article class="courier-list-item"><div class="courier-list-main"><strong>'+esc(d.order_code)+'</strong> '+statusBadge(d.status)+deliveryCode(d)+'<p>Coleta: '+esc(d.pickup_address)+'</p><p>Entrega: '+esc(d.street)+' '+esc(d.address_number)+' · '+esc(d.neighborhood)+'</p><p>'+d.package_count+' pacote(s) · '+money(d.final_delivery_fee)+'</p>'+((d.status==='ENTREGA_ACEITA'&&d.flow_stage==='PICKUP')?'<p class="cr-flow-client">'+(d.purchase?'Entregador realizando a compra e conferindo os itens':'Entregador chegou à coleta')+'</p>':d.status==='SAIU_PARA_ENTREGA'&&d.flow_stage==='DESTINATION'?'<p class="cr-flow-client">Entregador chegou ao destino</p>':'')+(d.payer_email_needed&&!['ENTREGUE','CANCELADA'].includes(d.status)?'<button type="button" class="btn btn-outline btn-sm" data-payer-email>Salvar e-mail para receber Pix</button>':'')+purchaseSummary(d.purchase)+(d.purchase?'':counterCards(d))+trackingMarkup(d)+chatButton(d).replace('💬 Conversar ','💬 Conversar com entregador ')+deliveryReviewButton(d)+'</div>'+(d.status==='AGUARDANDO_ATENDIMENTO'?'<div class="courier-list-actions">'+(d.purchase?'':boostButton(d,'data-boost="'+d.id+'"'))+'<button class="btn btn-danger btn-sm" data-cancel="'+d.id+'">Cancelar</button></div>':'')+'</article>').join(''):emptyState(trackingOnly?'Nenhuma entrega em andamento.':'Nenhuma encomenda solicitada.'))+'</div></div>';
 restoreMaps(root,saved);mountTracking(root,data.orders);bindChat(root,id=>'/api/private/orders/'+id+'/chat');notifyChat(data.orders,'client');
 bindDeliveryReviews(root,data.orders,id=>'/api/private/orders/'+id+'/feedback',{},refresh);
 root.querySelectorAll('[data-payer-email]').forEach(b=>b.onclick=async()=>{try{const p=await api('/api/private/payment-profile');const m=modal({title:'E-mail para pagamento Pix',body:'<p>Informe seu e-mail real uma única vez. Ele será usado para gerar suas cobranças Pix pelo Mercado Pago.</p><form class="shop-form"><input type="email" class="form-input" name="email" required maxlength="128" value="'+esc(p.email||'')+'"><button class="btn btn-accent" type="submit">Salvar e-mail</button></form>'});m.querySelector('form').onsubmit=e=>{e.preventDefault();const f=e.currentTarget;act(async()=>{await api('/api/private/payment-profile',{method:'PUT',body:{email:f.elements.email.value}});closeModal()},refresh)}}catch(e){toast(e.message,'error')}});
 root.querySelector('#orders-refresh').onclick=refresh;
 bindCounters(root,data.orders,d=>'/api/private/orders/'+d.id+'/counter',{},refresh);
 root.querySelectorAll('[data-boost]').forEach(el=>el.onclick=()=>{const d=data.orders.find(x=>x.id===Number(el.dataset.boost));boostModal(d,'/api/private/orders/'+d.id+'/boost',{},refresh)});
 root.querySelectorAll('[data-cancel]').forEach(el=>el.onclick=()=>confirmDialog(data.orders.find(d=>d.id===Number(el.dataset.cancel))?.purchase?'Cancelar esta compra? Se houve pagamento, contate o suporte.':'Cancelar esta solicitação?',()=>act(()=>api('/api/private/orders/'+el.dataset.cancel+'/cancel',{method:'POST'}),refresh),{danger:true}));
}

export async function renderGuestRequest(onBack){
 const app=document.getElementById('app');
 app.innerHTML='<div class="content-container"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:12px"><strong>CR Jornada Entregas</strong><button class="btn btn-outline btn-sm" id="guest-back">Voltar</button></div><div id="guest-content"></div></div>';
 app.querySelector('#guest-back').onclick=()=>{history.replaceState(null,'',location.pathname);onBack()};
 const root=app.querySelector('#guest-content');
 try{await request(root,{guest:true,onBack})}catch(e){root.innerHTML='<div class="card"><div class="card-body">'+esc(e.message)+'</div></div>'}
}
let guestPoll=null,guestRequest=null;
export async function renderGuestTracking(root,token,onBack){
 clearTimeout(guestPoll);
 if(guestRequest===root)return;guestRequest=root;
 const already=root.querySelector('#guest-refresh');if(!already)root.innerHTML='<div class="card"><div class="card-body"><h2>Acompanhar entrega</h2><p>Carregando...</p></div></div>';
 try{
  const {delivery:d}=await api('/api/guest/track',{method:'POST',body:{token}});
  if(!root.isConnected)return;const saved=preserveMaps(root);
  const link=location.origin+'/cliente#acompanhar='+encodeURIComponent(token);
  root.innerHTML='<div class="card"><div class="card-body"><h2>Pedido '+esc(d.order_code)+'</h2><p>'+statusBadge(d.status)+'</p>'+deliveryCode(d)+'<p>'+money(d.final_delivery_fee)+' · '+Number(d.billed_distance_km).toFixed(2).replace('.',',')+' km</p>'+counterCards(d)+trackingMarkup(d)+chatButton(d).replace('💬 Conversar ','💬 Conversar com entregador ')+deliveryReviewButton(d)+'<p class="form-hint">Guarde este link privado para acompanhar seu pedido, sem login. Não compartilhe com desconhecidos.</p><input class="form-input" readonly id="guest-link" value="'+esc(link)+'"><button class="btn btn-outline" id="guest-copy">Copiar link</button> <button class="btn btn-accent" id="guest-refresh">Atualizar</button> <button class="btn btn-outline" id="guest-new">Voltar ao início</button>'+(d.boost_available?'<div style="margin-top:12px"><p class="form-hint">Ainda aguardando? Você pode aumentar o valor para incentivar o aceite.</p>'+boostButton(d,'id="guest-boost"')+'</div>':'')+(d.status==='AGUARDANDO_ATENDIMENTO'?'<button class="btn btn-danger" id="guest-cancel" style="width:100%;margin-top:12px">Cancelar entrega</button>':'')+'</div></div>';
  restoreMaps(root,saved);mountTracking(root,[d]);bindChat(root,()=>'/api/guest/chat',{token});notifyChat([d],'client');
  bindDeliveryReviews(root,[d],()=>'/api/guest/feedback',{token},()=>renderGuestTracking(root,token,onBack));
  bindCounters(root,[d],()=>'/api/guest/counter',{token},()=>renderGuestTracking(root,token,onBack));
  root.querySelector('#guest-copy').onclick=async()=>{try{await navigator.clipboard.writeText(link);toast('Link copiado.')}catch{root.querySelector('#guest-link').select();toast('Selecione e copie o link.')}};
  root.querySelector('#guest-refresh').onclick=()=>renderGuestTracking(root,token,onBack);
  const boost=root.querySelector('#guest-boost');if(boost)boost.onclick=()=>boostModal(d,'/api/guest/boost',{token},()=>renderGuestTracking(root,token,onBack));
  const poll=()=>{if(!root.isConnected||new URLSearchParams(location.hash.slice(1)).get('acompanhar')!==token)return;if(busy||document.hidden||(document.querySelector('.modal-backdrop')&&!document.querySelector('#cr-chat-form'))){guestPoll=setTimeout(poll,5000);return}renderGuestTracking(root,token,onBack)};
  if(!['ENTREGUE','CANCELADA'].includes(d.status))guestPoll=setTimeout(poll,guestTrackingInterval(!!d.tracking));
  const cancel=root.querySelector('#guest-cancel');
  if(cancel)cancel.onclick=()=>confirmDialog('Deseja cancelar esta entrega? Esta ação não pode ser desfeita.',async()=>{
   if(cancel.disabled)return;cancel.disabled=true;
   try{await api('/api/guest/cancel',{method:'POST',body:{token}});toast('Entrega cancelada.');await renderGuestTracking(root,token,onBack)}
   catch(e){toast(e.message,'error');await renderGuestTracking(root,token,onBack)}
   finally{cancel.disabled=false}
  },{danger:true,title:'Cancelar entrega'});
  root.querySelector('#guest-new').onclick=()=>{history.replaceState(null,'',location.pathname+location.search);onBack()};
 }catch(e){if(already&&root.isConnected&&e.status!==404&&e.status!==403){markTrackingUnavailable(root);guestPoll=setTimeout(()=>{if(root.isConnected&&location.hash.includes(encodeURIComponent(token)))renderGuestTracking(root,token,onBack)},e.status===429?60000:5000);return}root.innerHTML='<div class="card"><div class="card-body"><p>'+esc(e.message)+'</p><button class="btn btn-outline" id="guest-return">Voltar ao início</button></div></div>';root.querySelector('#guest-return').onclick=()=>{history.replaceState(null,'',location.pathname+location.search);onBack()}}finally{if(guestRequest===root)guestRequest=null}
}
