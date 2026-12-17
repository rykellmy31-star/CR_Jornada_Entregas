import {plan} from './stop-plan.js?v=2.4.87';
import {managedChargeMarkup,bindManagedCharges} from './courier-wallet.js?v=2.4.70';
import {courierPurchaseButton,bindCourierShopping,bindShoppingPayment} from './shopping.js?v=2.4.87';
import {mountCourierMap,updateCourierMap,updateCourierExtras,setCourierAvailability} from './courier-map.js?v=2.4.87';
import {chatButton,bindChat,notifyChat} from './delivery-chat.js?v=2.4.70';
import {api,esc,toast,state,money,modal,closeModal,confirmDialog,emptyState,statusBadge,playChime} from './core.js';
import {enablePushNotifications,disablePushNotifications,getPushState,isIosWithoutInstall} from './push-client.js';
let busy=false;export const isBusy=()=>busy;
const input=(id,label,value='',type='text')=>'<div class="form-group"><label class="form-label" for="'+id+'">'+label+'</label><input class="form-input" id="'+id+'" type="'+type+'" value="'+esc(String(value??''))+'"></div>';
const modes=selected=>['FIXED','PER_KM','MONTHLY'].map(x=>'<option value="'+x+'" '+(x===selected?'selected':'')+'>'+({FIXED:'Por entrega',PER_KM:'Por km',MONTHLY:'Mensal'})[x]+'</option>').join('');
const payoutLabels={CONTRACT:'Seguir remuneração padrão',FULL:'Valor integral',PERCENT:'Descontar taxa percentual',FIXED_FEE:'Descontar taxa fixa',INCLUDED:'Sem repasse adicional'};
const act=async(fn,refresh,button)=>{if(busy)return;busy=true;const label=button?.textContent;if(button){button.disabled=true;button.textContent='Confirmando…'}try{await fn();toast('Atualizado com sucesso.');await refresh()}catch(e){toast(e.message,'error');if(e.status===409)try{await refresh()}catch{}}finally{busy=false;if(button?.isConnected){button.disabled=false;button.textContent=label}}};
export async function render(c,{view}={}){
 if(state.user.role==='admin'){try{return await admin(c)}catch(e){if(e.status!==503)throw e;c.innerHTML='<div class="card"><div class="card-body"><h2>Ativar módulo de entregadores</h2><p>Cria novas tabelas sem apagar os dados existentes.</p><button class="btn btn-accent" id="c-init">Ativar módulo</button></div></div>';c.querySelector('#c-init').onclick=()=>act(()=>api('/api/admin/couriers/initialize',{method:'POST'}),()=>render(c));return}}
 if(view==='notifications')return notificationSettings(c);
 if(view==='history')return courierHistory(c);
 return courier(c);
}
async function admin(c){
 const data=await api('/api/admin/couriers'), list=data.couriers||[], refresh=()=>admin(c);
 const label=x=>x.pay_mode==='MONTHLY'?' / mês':x.pay_mode==='PER_KM'?' / km':' / entrega';
 c.innerHTML=`
 <div class="card">
  <div class="card-header courier-list-header">
    <div><div class="card-title">🏍️ Entregadores cadastrados</div><span class="form-hint">${list.length} cadastrado(s) · ${list.filter(x=>x.is_active&&x.available).length} disponível(is)</span></div>
    <button class="btn btn-accent btn-sm" id="new-courier">＋ Novo entregador</button>
  </div>
  <div class="card-body">
   <div class="courier-list">${list.length?list.map(x=>`
    <article class="courier-list-item">
     <div class="courier-list-main">
      <div class="courier-list-name"><strong>${esc(x.name)}</strong><span class="status-badge ${!x.is_active?'status-CANCELADA':x.available?'status-ATIVO':'status-AGUARDANDO_ATENDIMENTO'}">${!x.is_active?'Desativado':x.available?'Disponível':'Offline'}</span></div>
      <div class="form-hint">Login: ${esc(x.username)} · WhatsApp: ${esc(x.whatsapp)}</div>
      <div class="courier-list-details"><span>${x.establishments_enabled===0?'Somente aplicativo':money(x.pay_rate)+label(x)}</span><span>${Number(x.completed)} entregas concluídas</span></div><div class="form-hint">Particulares e Modo Compra: ${payoutLabels[x.private_pay_mode]||payoutLabels.CONTRACT}${x.private_pay_mode==='PERCENT'?' ('+Number(x.private_fee)+'%)':x.private_pay_mode==='FIXED_FEE'?' ('+money(x.private_fee)+')':''}</div>
     </div>
     <div class="courier-list-actions">
      <button class="btn btn-outline btn-sm" data-edit="${x.user_id}">Editar</button> <button class="btn btn-outline btn-sm" data-profile-photo="${x.user_id}">Foto do perfil</button>
      <button class="btn btn-accent btn-sm" data-payout="${x.user_id}">Configurar repasse</button>
      <button class="btn btn-outline btn-sm" data-toggle="${x.user_id}">${x.is_active?'Desativar':'Ativar'}</button>
      <button class="btn btn-danger btn-sm" data-delete="${x.user_id}">Excluir</button>
     </div>
    </article>`).join(''):emptyState('Nenhum entregador cadastrado. Toque em Novo entregador para começar.')}</div>
  </div>
 </div>
 <div class="card"><div class="card-header"><div class="card-title">Distribuição e alertas</div><button class="btn btn-outline btn-sm" id="courier-config">Configurar</button></div><div class="card-body"><p class="form-hint">Defina como as solicitações serão distribuídas e os avisos enviados aos motoboys.</p></div></div>
 <div class="card"><div class="card-header"><div class="card-title">Entregas em aberto</div><button class="btn btn-outline btn-sm" id="courier-assign">Gerenciar</button></div><div class="card-body"><p>${data.deliveries.length} entrega(s) em aberto</p></div></div>`;
 const find=id=>list.find(x=>Number(x.user_id)===Number(id));
 c.querySelector('#new-courier').onclick=()=>courierModal(null,refresh);
 c.querySelectorAll('[data-payout]').forEach(el=>el.onclick=()=>payoutModal(find(el.dataset.payout),refresh));
 c.querySelectorAll('[data-profile-photo]').forEach(el=>el.onclick=()=>profilePhotoModal(find(el.dataset.profilePhoto)));
 c.querySelectorAll('[data-edit]').forEach(el=>el.onclick=()=>courierModal(find(el.dataset.edit),refresh));
 c.querySelectorAll('[data-toggle]').forEach(el=>el.onclick=()=>{const x=find(el.dataset.toggle);confirmDialog((x.is_active?'Desativar ':'Ativar ')+x.name+'?',()=>act(()=>api('/api/admin/couriers/'+x.user_id,{method:'PUT',body:{is_active:!x.is_active}}),refresh),{danger:!!x.is_active,title:x.is_active?'Desativar entregador':'Ativar entregador'})});
 c.querySelectorAll('[data-delete]').forEach(el=>el.onclick=()=>{const x=find(el.dataset.delete);confirmDialog('Excluir '+x.name+'? Cadastros com histórico de entregas ou ofertas devem ser desativados para preservar os registros.',()=>act(()=>api('/api/admin/couriers/'+x.user_id,{method:'DELETE'}),refresh),{danger:true,title:'Excluir entregador'})});
 c.querySelector('#courier-config').onclick=async()=>{try{const s=await api('/api/admin/couriers/settings');settingsModal(s.settings,refresh)}catch(e){toast(e.message,'error')}};
 c.querySelector('#courier-assign').onclick=()=>assignModal(data,refresh);
}
function payoutModal(x,refresh){
 const root=modal({title:'Repasse — '+esc(x.name),body:'<p class="form-hint">Vale para entregas particulares e Modo Compra. No Modo Compra, o desconto do aplicativo incide somente sobre o frete. A taxa de serviço é repassada integralmente ao entregador, e os produtos são reembolsados à parte.</p><div class="form-group" style="margin-top:12px"><label class="form-label" for="payout-mode">Como repassar</label><select class="form-select" id="payout-mode">'+Object.entries(payoutLabels).map(([k,v])=>'<option value="'+k+'" '+(k===(x.private_pay_mode||'CONTRACT')?'selected':'')+'>'+esc(v)+'</option>').join('')+'</select></div><div id="payout-fee-wrap">'+input('payout-fee','Taxa do aplicativo',x.private_fee??0)+'</div><div id="payout-example" class="form-hint" style="margin:12px 0"></div>',footer:'<button class="btn btn-accent" id="payout-save">Salvar repasse</button>'});
 const mode=root.querySelector('#payout-mode'),fee=root.querySelector('#payout-fee'),btn=root.querySelector('#payout-save');
 fee.inputMode='decimal';
 const update=()=>{const m=mode.value,n=Number(fee.value.replace(',','.')),tax=['PERCENT','FIXED_FEE'].includes(m);root.querySelector('#payout-fee-wrap').hidden=!tax;root.querySelector('label[for="payout-fee"]').textContent=m==='PERCENT'?'Taxa do aplicativo (%)':'Taxa do aplicativo (R$)';const valid=!tax||(fee.value.trim()!==''&&Number.isFinite(n)&&n>=0&&n<=(m==='PERCENT'?100:100000)&&Math.abs(n*100-Math.round(n*100))<1e-7);btn.disabled=!valid;const net=m==='FULL'?4:m==='INCLUDED'?0:m==='PERCENT'?Math.max(0,4-Math.round(4*n)/100):m==='FIXED_FEE'?Math.max(0,4-n):null;root.querySelector('#payout-example').textContent=!valid?'Informe uma taxa válida.':net===null?'Segue a remuneração contratada.':'Exemplo: cliente paga R$ 4,00; entregador recebe '+money(net)+'; diferença '+money(4-net)+'.'};
 mode.onchange=update;fee.oninput=update;update();
 btn.onclick=async()=>{if(busy||btn.disabled)return;busy=true;btn.disabled=true;try{await api('/api/admin/couriers/'+x.user_id,{method:'PUT',body:{private_pay_mode:mode.value,private_fee:['PERCENT','FIXED_FEE'].includes(mode.value)?fee.value:0}});closeModal();toast('Repasse salvo. Ofertas ainda não aceitas serão atualizadas.');await refresh()}catch(e){toast(e.message,'error');update()}finally{busy=false}};
}
function courierModal(x,refresh){
 const editing=!!x;
 const root=modal({title:editing?'Editar entregador':'Cadastrar novo entregador',body:`
 <form id="courier-form" class="form-grid">
 ${input('cn','Nome',x?.name||'')}
 ${editing?'<div class="form-group"><label class="form-label">Login</label><div>'+esc(x.username)+'</div></div>':input('cu','Login')}
 ${input('cw','WhatsApp com DDI',x?.whatsapp||'','tel')}
 ${input('cp',editing?'Nova senha (opcional)':'Senha (mín. 10 caracteres)','','password')}
 <div class="form-group full-width"><label><input type="checkbox" id="c-establishments" ${x?.establishments_enabled===0?'':'checked'}> Atender estabelecimentos parceiros (farmácias etc.)</label><p class="form-hint">Desative para trabalhar somente com entregas particulares e Modo Compra, sem remuneração fixa dos estabelecimentos.</p></div><div class="form-group" id="c-mode-wrap"><label class="form-label" for="cm">Remuneração dos estabelecimentos</label><select class="form-select" id="cm">${modes(x?.pay_mode||'FIXED')}</select></div>
 <div id="c-rate-wrap">${input('cr','Valor (R$)',x?.pay_rate??0)}</div>
 <div class="form-group full-width"><label class="form-label" for="c-private-mode">Repasse de particulares e Modo Compra</label><select class="form-select" id="c-private-mode">${Object.entries(payoutLabels).map(([k,v])=>'<option value="'+k+'" '+(k===(x?.private_pay_mode||'CONTRACT')?'selected':'')+'>'+v+'</option>').join('')}</select><p class="form-hint">Valor integral: 100% do frete. Taxa percentual ou fixa: desconto apenas sobre o frete. No Modo Compra, a taxa de serviço é sempre do entregador; os produtos são reembolsados à parte. Seguir remuneração padrão usa o frete integral nas compras; Sem repasse adicional exclui o frete, mas não o serviço.</p></div><div id="c-private-fee-wrap" hidden>${input('c-private-fee','Taxa do aplicativo',x?.private_fee??0)}</div>
 ${editing?`<label><input type="checkbox" id="c-active" ${x.is_active?'checked':''}> Ativo</label><label><input type="checkbox" id="c-push-enabled" ${x.push_enabled?'checked':''}> Push</label><label><input type="checkbox" id="c-wa-enabled" ${x.whatsapp_enabled?'checked':''}> WhatsApp</label>`:''}
 <div class="form-group full-width"><button class="btn btn-accent" type="submit" id="c-submit">${editing?'Salvar alterações':'Cadastrar entregador'}</button></div>
 </form>`});
 const f=root.querySelector('#courier-form'),v=id=>root.querySelector('#'+id).value;
 for(const id of ['cn','cw','cr',...(editing?[]:['cu','cp'])])root.querySelector('#'+id).required=true;
 root.querySelector('#cp').minLength=10;root.querySelector('#cr').inputMode='decimal';
 const scope=root.querySelector('#c-establishments');const updateScope=()=>{for(const id of ['c-mode-wrap','c-rate-wrap'])root.querySelector('#'+id).hidden=!scope.checked;root.querySelector('#cr').required=scope.checked;};scope.onchange=updateScope;updateScope();
 const fee=root.querySelector('#c-private-fee');fee.inputMode='decimal';const updateFee=()=>{const mode=v('c-private-mode');root.querySelector('#c-private-fee-wrap').hidden=!['PERCENT','FIXED_FEE'].includes(mode);fee.required=['PERCENT','FIXED_FEE'].includes(mode);root.querySelector('label[for="c-private-fee"]').textContent=mode==='PERCENT'?'Taxa do aplicativo (%)':'Taxa do aplicativo (R$)';};root.querySelector('#c-private-mode').onchange=updateFee;updateFee();
 f.onsubmit=async e=>{e.preventDefault();if(busy)return;busy=true;const btn=root.querySelector('#c-submit');btn.disabled=true;try{
  const body={name:v('cn'),whatsapp:v('cw'),password:v('cp'),pay_mode:v('cm'),pay_rate:v('cr')||0,establishments_enabled:scope.checked,private_pay_mode:v('c-private-mode'),private_fee:v('c-private-fee')};
  if(editing)Object.assign(body,{is_active:root.querySelector('#c-active').checked,push_enabled:root.querySelector('#c-push-enabled').checked,whatsapp_enabled:root.querySelector('#c-wa-enabled').checked});else body.username=v('cu');
  await api('/api/admin/couriers'+(editing?'/'+x.user_id:''),{method:editing?'PUT':'POST',body});closeModal();toast(editing?'Entregador atualizado.':'Entregador cadastrado.');await refresh();
 }catch(e){toast(e.message,'error')}finally{busy=false;btn.disabled=false}};
}
function settingsModal(settings,refresh){
 const root=modal({title:'Distribuição e alertas',body:`<div class="form-grid"><div class="form-group"><label class="form-label" for="c-mode">Modalidade</label><select class="form-select" id="c-mode">${['MANUAL','AUTO','FREE'].map(x=>'<option value="'+x+'" '+(x===settings.mode?'selected':'')+'>'+({MANUAL:'Manual',AUTO:'Automática',FREE:'Livre'})[x]+'</option>').join('')}</select></div>${input('c-delay','WhatsApp após (segundos)',settings.whatsapp_delay_seconds,'number')}${input('c-timeout','Expiração da oferta (segundos)',settings.offer_timeout_seconds,'number')}${input('c-sound','Repetir som (segundos)',settings.sound_seconds,'number')}${input('c-repeat','Repetir Push (segundos, mín. 120)',settings.push_seconds,'number')}${input('c-boost-after','Sugerir aumento após (minutos)',settings.boost_after_minutes,'number')}${input('c-bonus','Adicional sugerido (R$)',settings.suggested_bonus,'number')}<label><input type="checkbox" id="c-custom" ${settings.custom_bonus?'checked':''}> Permitir valor personalizado</label></div><p class="form-hint">O cron de 2 minutos torna o atraso do WhatsApp aproximado. Use 0 para envio imediato ou expiração acima de 2 minutos.</p>`,footer:'<button class="btn btn-accent" id="c-save">Salvar</button>'});
 root.querySelector('#c-save').onclick=()=>act(async()=>{await api('/api/admin/couriers/settings',{method:'PUT',body:{mode:root.querySelector('#c-mode').value,whatsapp_delay_seconds:Number(root.querySelector('#c-delay').value),offer_timeout_seconds:Number(root.querySelector('#c-timeout').value),sound_seconds:Number(root.querySelector('#c-sound').value),push_seconds:Number(root.querySelector('#c-repeat').value),boost_after_minutes:Number(root.querySelector('#c-boost-after').value),suggested_bonus:Number(root.querySelector('#c-bonus').value),custom_bonus:root.querySelector('#c-custom').checked}});closeModal()},refresh);
}
function assignModal(data,refresh){
 const root=modal({title:'Distribuir entregas',body:data.deliveries.length?data.deliveries.map(d=>`<form class="form-grid courier-assignment" data-assign="${d.id}"><div><strong>${esc(d.order_code)} · ${esc(d.pharmacy_name)}</strong><div>${statusBadge(d.status)}</div></div><select class="form-select" name="courier" required><option value="">Selecione um entregador</option>${data.couriers.filter(x=>x.is_active&&x.available).map(x=>'<option value="'+x.user_id+'" '+(x.user_id===d.courier_user_id?'selected':'')+'>'+esc(x.name)+'</option>').join('')}</select><button class="btn btn-outline" type="submit">Atribuir / transferir</button></form>`).join(''):emptyState('Nenhuma entrega em aberto.')});
 root.querySelectorAll('[data-assign]').forEach(f=>f.onsubmit=e=>{e.preventDefault();act(async()=>{await api('/api/admin/couriers/assign/'+f.dataset.assign,{method:'POST',body:{courier_user_id:Number(f.elements.courier.value)}});closeModal()},refresh)});
}
async function notificationSettings(c){
 const [device,config,me]=await Promise.all([getPushState(),api('/api/push/config'),api('/api/courier/me')]);
 if(!c.isConnected)return;
 const refresh=()=>notificationSettings(c);
 const ready=config.enabled&&config.has_keys&&device.supported&&device.permission==='granted'&&device.subscribed;
 const status=!config.enabled||!config.has_keys?'Serviço ainda não ativado pelo administrador':!device.supported||isIosWithoutInstall()?'Instale o aplicativo na tela de início':device.permission==='denied'?'Permissão bloqueada no aparelho':ready?'Notificações ativadas neste aparelho':'Notificações ainda não ativadas neste aparelho';
 c.innerHTML='<div class="card"><div class="card-body"><h2>Notificações</h2><p class="form-hint">'+esc(status)+'</p><div class="courier-settings-actions"><button class="btn btn-accent" id="c-push">'+(ready?'Reativar notificações':'Ativar notificações')+'</button><button class="btn btn-outline" id="c-test">Testar Push</button>'+(device.subscribed?'<button class="btn btn-outline" id="c-push-off">Desativar neste aparelho</button>':'')+'<button class="btn btn-outline" id="c-sound-on">Ativar som</button></div><p class="form-hint">No iPhone, instale o aplicativo na tela de início e abra pelo ícone. O som funciona com o app aberto; Push depende das permissões do aparelho.</p><p class="form-hint">Avisos de ofertas por Push: '+(me.courier.push_enabled?'Habilitados pelo administrador':'Desativados pelo administrador')+' · WhatsApp: '+(me.courier.whatsapp_enabled?'Habilitado':'Desativado')+'</p></div></div>';
 const option=document.createElement('label');
 option.className='card card-body';
 option.innerHTML='<span><input type="checkbox"> Priorizar coletas próximas</span><small>Enquanto estiver online com o mapa aberto, compartilhar minha região aproximada para desempate na distribuição automática. A posição vale por 90 segundos.</small>';
 c.append(option);
 const key='cr-area-'+state.user.id,box=option.querySelector('input');
 box.checked=localStorage.getItem(key)==='1';
 box.onchange=()=>{
  localStorage.setItem(key,box.checked?'1':'0');
  if(!box.checked)api('/api/courier/area',{method:'PUT',body:{clear:true}}).catch(()=>toast('Posição anterior expira em 90 segundos.'));
 };
 c.querySelector('#c-push').onclick=()=>act(()=>enablePushNotifications(),refresh);
 c.querySelector('#c-push-off')?.addEventListener('click',()=>act(()=>disablePushNotifications(),refresh));
 c.querySelector('#c-test').onclick=async()=>{if(busy)return;busy=true;try{const r=await api('/api/push/test',{method:'POST'});if(!r.ok)throw Error(r.note||'Push não entregue ao provedor.');toast('Envio aceito. Confira se a notificação chegou ao celular.')}catch(e){toast(e.message,'error',10000)}finally{busy=false}};
 c.querySelector('#c-sound-on').onclick=async()=>{const played=await playChime(1);toast(played?'Som habilitado neste aparelho.':'Não foi possível ativar o som. Confira as permissões.',played?'success':'error')};
}
function counterModal(d,refresh){
 const current=Number(d.courier_pay)||0,total=Number(d.customer_total)||0;
 const root=modal({title:d.counter_state?'Enviar nova proposta':'Propor outro valor',body:'<p>Você recebe atualmente: <strong>'+money(current)+'</strong></p><label class="form-label" for="desired-pay">Quanto deseja receber?</label><input class="form-input" id="desired-pay" inputmode="decimal" value="'+(current+0.5).toFixed(2).replace('.',',')+'"><p style="margin-top:12px">Novo preço para o cliente: <strong id="counter-total"></strong></p><p class="form-hint">A taxa atual do aplicativo permanece. A proposta vale por até 5 minutos e não reserva a entrega.</p>',footer:'<button class="btn btn-accent" id="counter-send">Enviar proposta</button>'});
 const input=root.querySelector('#desired-pay'),btn=root.querySelector('#counter-send');
 const amount=()=>Number(input.value.replace(',','.'));
 const calc=()=>{const desired=amount(),valid=Number.isFinite(desired)&&desired>current&&desired-current<=100&&Math.abs(desired*100-Math.round(desired*100))<1e-7;root.querySelector('#counter-total').textContent=valid?money(total+desired-current):'—';btn.disabled=!valid;};
 input.oninput=calc;calc();
 btn.onclick=async()=>{if(busy||btn.disabled)return;busy=true;btn.disabled=true;try{await api('/api/courier/deliveries/'+d.id+'/counter',{method:'POST',body:{desired_pay:amount(),expected_pay:current,expected_total:total}});closeModal();toast('Proposta enviada. Aguarde a decisão do cliente.');await refresh()}catch(e){toast(e.message,'error');if(e.status===409){closeModal();await refresh()}else calc()}finally{busy=false}};
}
function mapLink(lat,lng,address,label){
 const hasPoint=lat!==null&&lat!==undefined&&lng!==null&&lng!==undefined&&Number.isFinite(Number(lat))&&Number.isFinite(Number(lng))&&Math.abs(Number(lat))<=90&&Math.abs(Number(lng))<=180;
 const target=hasPoint?lat+','+lng:address;
 if(!target)return '';
 return '<a class="btn btn-outline btn-sm" target="_blank" rel="noopener noreferrer" href="https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(target)+'">'+esc(label)+'</a> ';
}
function routePreview(pickup,dropoff){
 return '<div class="offer-route"><div class="offer-stop"><span class="offer-dot pickup"></span><div><span class="form-hint">Coleta</span><strong>'+esc(pickup||'Endereço não informado')+'</strong></div></div><div class="offer-stop"><span class="offer-dot dropoff"></span><div><span class="form-hint">Entrega</span><strong>'+esc(dropoff||'Endereço não informado')+'</strong></div></div></div>';
}
const previewCache=new Map(),previewPending=new Set();
const km=m=>m==null?'—':(m/1000).toLocaleString('pt-BR',{maximumFractionDigits:2})+' km';
function previewText(r){return 'Até a coleta: '+km(r?.approach?.distance_meters)+' · Entrega: '+km(r?.delivery?.distance_meters)+' · Total: '+km(r?.total?.distance_meters)+(r?.total?.duration_seconds!=null?' · ~'+Math.ceil(r.total.duration_seconds/60)+' min':'')+(r?.note?' · '+r.note:'')}
function position(){const n=window.__crjNativePosition;if(n&&Date.now()-n.at<60000)return Promise.resolve(n);if(window.__crjNativeApp||!navigator.geolocation)return Promise.resolve({});return new Promise(resolve=>navigator.geolocation.getCurrentPosition(p=>resolve({lat:p.coords.latitude,lng:p.coords.longitude,accuracy:p.coords.accuracy}),()=>resolve({}),{maximumAge:30000,timeout:5000,enableHighAccuracy:false}))}
async function fillPreview(d,c){const id=d.id,key=String(id);let cached=previewCache.get(key);if(!cached||Date.now()-cached.at>60000){if(previewPending.has(key))return;previewPending.add(key);try{const pos=await position();const r=await api('/api/courier/deliveries/'+id+'/route-preview',{method:'POST',body:pos});cached={at:Date.now(),r};previewCache.set(key,cached)}catch(e){cached={at:Date.now(),r:{note:e.message}};previewCache.set(key,cached)}finally{previewPending.delete(key)}}const el=c.querySelector('[data-route-info="'+id+'"]');if(el)el.textContent=previewText(cached.r)}
function showRoute(d){const r=previewCache.get(String(d.id))?.r;const root=modal({title:'Trajeto real',body:'<p>'+esc(previewText(r))+'</p><div id="courier-route-map" style="height:280px;border-radius:12px"></div><p class="form-hint">Azul: até a coleta. Verde: coleta até entrega.</p>'});if(!window.L)return;const lines=[r?.approach?.geometry,r?.delivery?.geometry].filter(x=>Array.isArray(x)&&x.length>1);if(!lines.length)return;const map=L.map(root.querySelector('#courier-route-map')).setView(lines[0][0],14);window.crjAddBasemap(map);for(const [line,color] of [[r?.approach?.geometry,'#2563eb'],[r?.delivery?.geometry,'#009568']])if(Array.isArray(line)&&line.length>1)L.polyline(line,{color,weight:5}).addTo(map);map.fitBounds(L.latLngBounds(lines.flat()),{padding:[20,20]});setTimeout(()=>map.invalidateSize(),200)}
const paymentLabel=method=>({PIX:'Pix',DINHEIRO:'Dinheiro',CARTAO_CREDITO:'Cartão de crédito',CARTAO_DEBITO:'Cartão de débito',JA_PAGO:'Já pago',A_COMBINAR:'A combinar'}[method]||method||'Não informado');
function offerCard(d,me,extra=false){
 const amount=Number(d.courier_pay)||0;
 const earnings=d.purchase?(amount>0?'Você recebe '+money(amount):'Sem repasse adicional'):d.is_private&&d.private_pay_mode!=='CONTRACT'?(amount>0?'Você recebe '+money(amount):'Sem repasse adicional'):me.courier.pay_mode==='MONTHLY'?(amount>0?'Adicional '+money(amount):'Inclusa no mensal'):'Você recebe '+money(amount);
 const pickup=d.pickup_preview||(d.is_private?'Endereço não informado':d.pharmacy_name)||'Endereço não informado';
 const dropoff=d.dropoff_preview||d.neighborhood||'Endereço não informado';
 return '<div class="card" id="courier-delivery-'+d.id+'"><div class="card-body"><strong>'+esc(d.purchase?'🛒 Compra · '+d.purchase.store.name:d.is_private?'Entrega particular':d.pharmacy_name)+'</strong><div class="form-hint offer-code">'+esc(d.order_code)+'</div>'+routePreview(pickup,dropoff)+'<p><strong>Pagamento: '+esc(paymentLabel(d.payment_method))+'</strong></p><div class="offer-summary"><span>'+(String(d.routing_provider||'').match(/^(osrm|openrouteservice)/)&&Number(d.outbound_distance_meters)>0?km(d.outbound_distance_meters):'Rota a calcular')+(d.package_count?' · '+Number(d.package_count)+' pacote(s)':'')+(d.purchase?' · '+d.purchase.items.reduce((sum,i)=>sum+i.qty,0)+' itens':'')+'</span><strong>'+esc(earnings)+'</strong></div>'+(d.purchase?'<div class="shop-totals"><p><span>Produtos (valor para compra)</span><strong>'+money(d.purchase.subtotal_cents/100)+'</strong></p><p><span>Taxa de serviço</span><strong>'+money(d.purchase.service_cents/100)+'</strong></p><p><span>Taxa de entrega</span><strong>'+money(d.purchase.delivery_cents/100)+'</strong></p><p class="shop-total"><span>Total do cliente</span><strong>'+money(d.purchase.total_cents/100)+'</strong></p></div>':'')+'<p class="form-hint" data-route-info="'+d.id+'">Calculando trajeto real…</p><button class="btn btn-outline btn-sm" data-route-map="'+d.id+'">Ver mapa</button><button class="btn btn-outline btn-sm" data-decline="'+d.id+'">Recusar</button><button class="btn btn-accent" style="width:100%;margin-top:12px" data-accept="'+d.id+'">'+(extra?'Aceitar mais uma entrega':d.purchase?'Aceitar compra':'Aceitar entrega')+'</button>'+(d.is_private&&!d.purchase?((d.counter_state?'<p class="form-hint" style="margin-top:8px">'+(d.counter_state==='PENDING'?'🔕 Contraproposta enviada. Aguardando resposta do cliente (alerta pausado).':d.counter_state==='REJECTED'?'Contraproposta recusada.':'Contraproposta encerrada.')+'</p>':'')+(!d.counter_state||['REJECTED','EXPIRED'].includes(d.counter_state)?'<button class="btn btn-outline" style="width:100%;margin-top:8px" data-counter="'+d.id+'">'+(d.counter_state?'Enviar nova proposta':'Propor outro valor')+'</button>':'')):'')+'</div></div>';
}
async function courierHistory(c){return (await import('./courier-history.js?v=2.4.72')).renderHistory(c)}
let lastSound=0,lastOfferKey='';const pendingProposals=new Map();const courierReads=new WeakMap();const extraReads=new WeakMap();
function refreshExtras(c,shell){let x=extraReads.get(c);if(!x||x.session!==state.token){x={session:state.token,earnAt:0,placesAt:0};extraReads.set(c,x)}const now=Date.now();for(const [key,ttl,path,field] of [['earn',15000,'/api/courier/earnings','earnings'],['places',120000,'/api/courier/establishments','establishments']]){if(x[key+'Pending']||now-x[key+'At']<ttl)continue;x[key+'Pending']=true;x[key+'At']=now;void api(path).then(result=>{if(c.isConnected&&x.session===state.token)updateCourierExtras(shell,{[field]:result[field]})}).catch(()=>{}).finally(()=>{x[key+'Pending']=false})}}
async function freshLearningPosition(){
 const valid=p=>p&&Number.isFinite(p.lat)&&Number.isFinite(p.lng)&&Number.isFinite(p.accuracy)&&p.accuracy>0&&p.accuracy<=20&&Number.isFinite(p.at)&&Date.now()-p.at<=20000&&p.at<=Date.now()+5000;
 if(window.__crjNativeApp){const p=window.__crjNativePosition;return valid(p)?{lat:p.lat,lng:p.lng,accuracy:p.accuracy,at:p.at}:null}
 if(!navigator.geolocation)return null;
 return new Promise(resolve=>navigator.geolocation.getCurrentPosition(p=>{const x={lat:p.coords.latitude,lng:p.coords.longitude,accuracy:p.coords.accuracy,at:p.timestamp};resolve(valid(x)?x:null)},()=>resolve(null),{enableHighAccuracy:true,maximumAge:0,timeout:8000}));
}
async function confirmStop(d,status,refresh){
 if(busy||!d)return;
 if(!['PEDIDO_COLETADO','ENTREGUE'].includes(status))return act(()=>api('/api/courier/deliveries/'+d.id+'/status',{method:'PATCH',body:{status}}),refresh);
 busy=true;let p=null;try{p=await freshLearningPosition()}catch(e){}finally{busy=false}
 const pickup=status==='PEDIDO_COLETADO',lat=pickup?d.origin_lat:d.dest_lat,lng=pickup?d.origin_lng:d.dest_lng;
 const address=pickup?(d.pickup_preview||d.private_pickup?.pickup_address||[d.pharmacy_street,d.pharmacy_number].filter(Boolean).join(' ')):(d.dropoff_preview||[d.street,d.address_number,d.neighborhood].filter(Boolean).join(' '));
 let metres=null;if(p&&lat!=null&&lng!=null){const dy=(p.lat-Number(lat))*111195,dx=(p.lng-Number(lng))*111195*Math.cos(p.lat*Math.PI/180);metres=Math.round(Math.hypot(dx,dy))}
 const canLearn=p&&metres!==null;
 const askCode=!pickup&&d.code_required;
 const codeField=askCode?'<label for="stop-code">Código de entrega do cliente</label><input id="stop-code" class="form-input cr-pin-input" type="text" inputmode="numeric" autocomplete="off" maxlength="4" placeholder="0000" required>':'';
 const r=modal({title:pickup?'Confirmar coleta':'Confirmar entrega',body:codeField+'<p><strong>'+esc(address||'Endereço informado')+'</strong></p>'+(canLearn?'<p>GPS atual: precisão de '+Math.round(p.accuracy)+' m. '+(metres>20?'Você está a '+metres+' m do ponto marcado.':'Você está próximo do ponto marcado.')+'</p><p>Você está realmente em frente ao imóvel correto? Confirme somente no endereço real. O mapa poderá aprender para futuras entregas.</p>':'<p>GPS sem precisão suficiente. Você pode concluir sem ensinar o mapa.</p>'),footer:'<button class="btn btn-outline" id="stop-cancel">Cancelar</button><button class="btn btn-outline" id="stop-skip">Confirmar sem salvar GPS</button>'+(canLearn?'<button class="btn btn-accent" id="stop-learn">Sim, estou no local correto</button>':'')});
 const pin=r.querySelector('#stop-code');
 if(pin){pin.oninput=()=>{pin.value=pin.value.replace(/[^0-9]/g,'').slice(0,4)};pin.focus()}
 const submit=learn=>{
  if(pin&&!/^\d{4}$/.test(pin.value)){pin.focus();toast('Digite os 4 números do código de entrega.','error');return}
  closeModal();return act(async()=>{const result=await api('/api/courier/deliveries/'+d.id+'/status',{method:'PATCH',body:{status,delivery_code:pin?.value,...(learn?{address_observation:{...p,confirmed:true}}:{})}});if(learn)toast(result.address_learning?.saved?'Local registrado para verificação.':'Status atualizado, mas GPS não registrado.');},refresh)};
 r.querySelector('#stop-cancel').onclick=closeModal;r.querySelector('#stop-skip').onclick=()=>submit(false);const yes=r.querySelector('#stop-learn');if(yes)yes.onclick=()=>submit(true);
}

function flowTitle(d){return d.status==='ENTREGA_ACEITA'?(d.flow_stage==='PICKUP'?(d.purchase?'Realizando a compra':'Você chegou à coleta'):(d.purchase?'Siga para o estabelecimento':'Siga para a coleta')):d.status==='PEDIDO_COLETADO'?'Coleta concluída':d.flow_stage==='DESTINATION'?'Você chegou ao destino':'Siga para o destino'}
function guidedCard(d){
 const pickup=d.status==='ENTREGA_ACEITA',arrived=d.flow_stage===(pickup?'PICKUP':'DESTINATION'),kind=d.purchase?'Modo Compra':d.private_pickup?'Entrega particular':'Entrega de estabelecimento';
 const address=pickup?(d.pickup_preview||[d.pharmacy_street,d.pharmacy_number].filter(Boolean).join(' ')):(d.dropoff_preview||[d.street,d.address_number,d.neighborhood].filter(Boolean).join(' '));
 const contact=pickup?(d.purchase?.store?.name||d.private_pickup?.pickup_contact||d.pharmacy_name):d.customer_name;
 const coords=pickup?[d.origin_lat,d.origin_lng]:[d.dest_lat,d.dest_lng],chat=chatButton(d).replace('Conversar ','Conversar com cliente ');
 const btn=(label,attrs)=>'<button type="button" class="btn btn-accent cr-flow-main" '+attrs+'>'+label+'</button>';
 let action='';
 if(pickup&&!arrived)action=btn('Cheguei ao local','data-arrive="'+d.id+'" data-arrival-stage="PICKUP"');
 else if(pickup&&d.purchase)action=courierPurchaseButton(d);
 else if(pickup)action=btn('Confirmar coleta','data-status="'+d.id+'" data-next="PEDIDO_COLETADO"');
 else if(d.status==='PEDIDO_COLETADO')action=btn('Iniciar entrega','data-status="'+d.id+'" data-next="SAIU_PARA_ENTREGA"');
 else if(!arrived)action=btn('Cheguei ao destino','data-arrive="'+d.id+'" data-arrival-stage="DESTINATION"');
 else{const paid=d.managed_payment?d.managed_charge?.status==='paid':d.purchase?.payment_flow==='COD'?!!d.purchase.payment:true;action=courierPurchaseButton(d)+managedChargeMarkup(d)+btn('Finalizar entrega','data-status="'+d.id+'" data-next="ENTREGUE" '+(paid?'':'disabled'));}
 return '<article class="cr-flow-card" id="courier-delivery-'+d.id+'"><div class="cr-flow-kicker">'+esc(kind)+' · '+esc(d.order_code)+'</div><h3>'+esc(flowTitle(d))+'</h3><div class="cr-flow-address"><strong>'+esc(contact||'Endereço')+'</strong><p>'+esc(address)+'</p>'+(d.complement&&!pickup?'<p>'+esc(d.complement)+'</p>':'')+mapLink(coords[0],coords[1],address,'Abrir navegação')+'</div><div class="cr-flow-trip"><span>Seu ganho <strong>'+money(d.courier_pay)+'</strong></span><span data-active-route="'+d.id+'">Calculando trajeto…</span></div>'+(!pickup&&arrived?'<p>Pagamento: '+esc(paymentLabel(d.payment_method))+' · '+money(d.purchase?.total_cents!=null?d.purchase.total_cents/100:d.private_pickup?d.private_delivery_fee:d.merchandise_value)+'</p>':'')+chat+action+(pickup?'<button type="button" class="btn btn-outline btn-sm cr-flow-abandon" data-abandon="'+d.id+'">Abandonar corrida</button>':'')+'</article>';
}
async function courier(c){
 const seq=(courierReads.get(c)||0)+1;courierReads.set(c,seq);
 const shell=mountCourierMap(c);refreshExtras(c,shell);
 const data=await api('/api/courier/deliveries?live=1'),me=data.courier?data:await api('/api/courier/me');if(!c.isConnected||courierReads.get(c)!==seq)return;const online=Number(me.courier.available)===1;window.__crjNativeOnline=online;window.__crjNativeActive=data.deliveries.some(d=>['ENTREGA_ACEITA','PEDIDO_COLETADO','SAIU_PARA_ENTREGA'].includes(d.status));const refresh=()=>courier(c);
 const key=data.offers.filter(o=>o.counter_state!=='PENDING').map(o=>o.id+':'+o.courier_pay).sort().join(',');if(!window.__crjNativeApp&&key&&!document.hidden&&(key!==lastOfferKey||Date.now()-lastSound>=Number(data.sound_seconds||30)*1000)){playChime(2);lastSound=Date.now()}lastOfferKey=key;
 for(const [id,previous] of pendingProposals){const accepted=data.deliveries.find(d=>d.id===id&&['ENTREGA_ACEITA','PEDIDO_COLETADO','SAIU_PARA_ENTREGA'].includes(d.status));const offer=data.offers.find(o=>o.id===id);if(accepted){toast('Contraproposta aceita! Confira a corrida em andamento.');pendingProposals.delete(id);}else if(offer?.counter_state==='REJECTED'||offer?.counter_state==='EXPIRED'){toast(offer.counter_state==='REJECTED'?'O cliente recusou a contraproposta.':'Prazo da contraproposta encerrado.');pendingProposals.delete(id);}else if(!offer){pendingProposals.delete(id);}}
 for(const o of data.offers)if(o.counter_state==='PENDING')pendingProposals.set(o.id,true);
 const next={ENTREGA_ACEITA:['PEDIDO_COLETADO','Confirmar coleta'],PEDIDO_COLETADO:['SAIU_PARA_ENTREGA','Iniciar entrega'],SAIU_PARA_ENTREGA:['ENTREGUE','Confirmar entrega']};
 const {ordered:activeDeliveries,groups}=plan(data.deliveries.filter(d=>next[d.status]));
 const sequence=activeDeliveries.length>1?'<p class="form-hint">Sequência sugerida por proximidade · '+groups.map(g=>g.map(d=>esc(d.order_code)).join(' + ')).join(' → ')+'</p>':'';
 if(!c.isConnected||!shell.isConnected)return;
 updateCourierMap(shell,{online,active:activeDeliveries,offers:data.offers,previewCache});
 const count=activeDeliveries.length;
 const offers=data.offers.map(d=>offerCard(d,me,count>0)).join('');
 const extra=count&&offers?'<details class="cr-extra-offer"><summary><strong>'+(data.offers.length===1?'Entrega adicional':data.offers.length+' ofertas adicionais')+'</strong><span>'+count+(count===1?' entrega em andamento':' entregas em andamento')+' · Se aceitar mais uma, serão '+(count+1)+'.</span></summary>'+offers+'</details>':'';
 const cards=extra+sequence+activeDeliveries.map(d=>guidedCard(d)).join('')+(!count&&offers?'<h3>Novas corridas</h3>'+offers:'');
 const sheet=shell.querySelector('#cr-courier-cards');
 const buying=activeDeliveries.some(d=>d.status==='ENTREGA_ACEITA'&&d.purchase&&d.flow_stage==='PICKUP');
 shell.classList.toggle('cr-flow-active',activeDeliveries.length>0);shell.classList.toggle('cr-flow-buying',buying);
 if(sheet.dataset.cards!==cards){const scroll=sheet.scrollTop,expanded=sheet.querySelector('.cr-extra-offer')?.open;const kept=[...sheet.querySelectorAll('[data-flow-shopping]')];sheet.innerHTML=cards;
 const detail=sheet.querySelector('.cr-extra-offer');
 if(detail)detail.open=expanded??true;
 for(const old of kept){const fresh=sheet.querySelector('[data-flow-shopping="'+old.dataset.flowShopping+'"]');if(fresh)fresh.replaceWith(old)}sheet.dataset.cards=cards;sheet.scrollTop=detail&&expanded===undefined?0:scroll;}
 const first=activeDeliveries[0];const banner=shell.querySelector('#cr-flow-heading');if(banner){banner.hidden=!first;banner.textContent=first?flowTitle(first):'';}
 c.querySelectorAll('[data-arrive]').forEach(b=>b.onclick=()=>act(()=>api('/api/courier/deliveries/'+b.dataset.arrive+'/arrival',{method:'POST',body:{stage:b.dataset.arrivalStage}}),refresh,b));


 bindChat(c,id=>'/api/courier/deliveries/'+id+'/chat',{},'courier');notifyChat(data.deliveries,'courier');
 c.querySelector('#c-available').onclick=async()=>{if(busy)return;busy=true;courierReads.set(c,(courierReads.get(c)||0)+1);setCourierAvailability(shell,online,true);let confirmed=online;try{const result=await api('/api/courier/availability',{method:'PUT',body:{available:!online}});confirmed=result.available===true;window.__crjNativeOnline=confirmed;setCourierAvailability(shell,confirmed,false);toast(confirmed?'Você está online.':'Você está offline.');}catch(e){toast(e.message,'error');setCourierAvailability(shell,null,false);}finally{try{await refresh()}catch(e){setCourierAvailability(shell,null,false);toast('Não foi possível confirmar a disponibilidade. Atualize a tela.','error')}busy=false;}};

 c.querySelector('#c-refresh').onclick=()=>{if(!busy)refresh().catch(e=>toast(e.message,'error'))};
 for(const d of data.offers)fillPreview(d,c);for(const k of previewCache.keys())if(!data.offers.some(d=>String(d.id)===k))previewCache.delete(k);
 c.querySelectorAll('[data-route-map]').forEach(b=>b.onclick=()=>showRoute(data.offers.find(d=>d.id===Number(b.dataset.routeMap))));
 c.querySelectorAll('[data-decline]').forEach(b=>b.onclick=()=>act(()=>api('/api/courier/deliveries/'+b.dataset.decline+'/decline',{method:'POST',body:{}}),refresh,b));
 c.querySelectorAll('[data-counter]').forEach(b=>b.onclick=()=>{const d=data.offers.find(x=>x.id===Number(b.dataset.counter));if(d)counterModal(d,refresh)});
 c.querySelectorAll('[data-accept]').forEach(b=>b.onclick=()=>act(()=>api('/api/courier/deliveries/'+b.dataset.accept+'/accept',{method:'POST',body:{expected_pay:data.offers.find(d=>d.id===Number(b.dataset.accept))?.courier_pay}}),refresh,b));
 c.querySelectorAll('[data-abandon]').forEach(b=>b.onclick=()=>{
  const id=Number(b.dataset.abandon),r=modal({title:'Abandonar corrida',body:'<p>A entrega voltará para a fila. Você não receberá por esta corrida.</p><div class="form-group"><label class="form-label" for="abandon-reason">Motivo da desistência</label><select class="form-input" id="abandon-reason" required><option value="">Selecione um motivo</option><option value="MISTAKE">Aceitei por engano</option><option value="PAY">Valor da corrida</option><option value="UNEXPECTED">Imprevisto pessoal</option><option value="VEHICLE">Problema com o veículo</option><option value="ADDRESS">Problema com o endereço</option><option value="OTHER">Outro motivo</option></select></div><div class="form-group"><label class="form-label" for="abandon-detail">Detalhes (opcional, obrigatório em Outro motivo)</label><textarea class="form-input" id="abandon-detail" maxlength="300" rows="3"></textarea></div>',footer:'<button class="btn btn-outline" id="abandon-back">Continuar corrida</button><button class="btn btn-danger" id="abandon-confirm">Confirmar desistência</button>'});
  r.querySelector('#abandon-back').onclick=closeModal;
  r.querySelector('#abandon-confirm').onclick=async()=>{if(busy)return;const reason=r.querySelector('#abandon-reason').value,detail=r.querySelector('#abandon-detail').value.trim();if(!reason||(reason==='OTHER'&&!detail)){toast('Informe o motivo da desistência.','error');return;}busy=true;const btn=r.querySelector('#abandon-confirm');btn.disabled=true;try{await api('/api/courier/deliveries/'+id+'/abandon',{method:'POST',body:{reason,detail}});closeModal();toast('Corrida devolvida à fila.');await refresh()}catch(e){toast(e.message,'error');if(e.status===409||e.status===404){closeModal();await refresh()}}finally{busy=false;btn.disabled=false;}};
 });
 bindCourierShopping(c,activeDeliveries,refresh);
 bindManagedCharges(c,refresh);
 bindShoppingPayment(c,activeDeliveries,refresh);
 c.querySelectorAll('[data-status]').forEach(b=>b.onclick=()=>confirmStop(activeDeliveries.find(d=>Number(d.id)===Number(b.dataset.status)),b.dataset.next,refresh));
}

async function profilePhotoModal(x){
 try{const endpoint='/api/admin/couriers/'+x.user_id+'/photo',data=await api(endpoint);
 const root=modal({title:'Foto do perfil — '+x.name,body:'<p>Esta foto será exibida aos clientes durante uma entrega. Use uma foto autorizada do próprio entregador.</p><div id="cr-profile-preview" class="cr-track-avatar">'+(data.photo?'<img alt="Foto atual" src="'+esc(data.photo)+'">':'Sem foto')+'</div><input type="file" id="cr-profile-file" accept="image/*" class="form-input"><p class="form-hint">A imagem será redimensionada automaticamente.</p>',footer:'<button class="btn btn-outline" id="cr-profile-remove">Remover foto</button> <button class="btn btn-accent" id="cr-profile-save">Salvar foto</button>'});
 let photo=data.photo||null,loading=false;const file=root.querySelector('#cr-profile-file'),save=root.querySelector('#cr-profile-save'),remove=root.querySelector('#cr-profile-remove'),preview=root.querySelector('#cr-profile-preview');
 file.onchange=async()=>{const f=file.files?.[0];if(!f)return;loading=true;save.disabled=true;let url;try{if(f.size>15000000)throw Error('Imagem muito grande.');url=URL.createObjectURL(f);const img=new Image();img.src=url;await img.decode();const canvas=document.createElement('canvas');canvas.width=canvas.height=320;const side=Math.min(img.width,img.height);canvas.getContext('2d').drawImage(img,(img.width-side)/2,(img.height-side)/2,side,side,0,0,320,320);photo=canvas.toDataURL('image/jpeg',.78);preview.innerHTML='<img alt="Prévia" src="'+photo+'">';}catch(e){toast(e.message||'Foto inválida.','error')}finally{if(url)URL.revokeObjectURL(url);loading=false;save.disabled=false}};
 const persist=async v=>{if(loading||busy)return;await act(async()=>{await api(endpoint,{method:'PUT',body:{photo:v}});closeModal()},async()=>{})};save.onclick=()=>persist(photo);remove.onclick=()=>persist(null);
 }catch(e){toast(e.message,'error')}
}
