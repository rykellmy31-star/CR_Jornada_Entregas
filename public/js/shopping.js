import {getServiceStatus,serviceBanner} from './service-status.js?v=2.4.77';
import {openChat} from './delivery-chat.js?v=2.4.70';
import {WEEKDAYS,decodeHours,normalizeHours,openingState} from './shop-hours.js?v=2.4.69';
import {addressSelectorMarkup,bindAddressSelector} from './client-addresses.js?v=2.4.69';
import {api,esc,money,state,toast,modal,closeModal} from './core.js';
import {ensureMaps,ensureQr} from './performance.js?v=2.4.87';
import {createPickerMap} from './maps-ui.js?v=2.4.38';
const base='/api/private/shopping',admin='/api/admin/shopping';
const cash=n=>money(Number(n)/100);
const value=n=>Number(n||0)/100;
const cents=s=>Math.round(Number(String(s).replace(',','.'))*100);
const field=(name,label,v='',type='text',extra='')=>'<label class="shop-field">'+label+'<input class="form-input" name="'+name+'" type="'+type+'" value="'+esc(v)+'" '+extra+'></label>';
const select=(name,label,options,v)=>'<label class="shop-field">'+label+'<select name="'+name+'" class="form-select">'+options.map(([k,t])=>'<option value="'+esc(k)+'" '+(String(k)===String(v)?'selected':'')+'>'+esc(t)+'</option>').join('')+'</select></label>';
const check=(name,label,v)=>'<label class="shop-check"><input type="checkbox" name="'+name+'" '+(v?'checked':'')+'> '+label+'</label>';
const card=(title,body)=>'<section class="card"><div class="card-header"><div class="card-title">'+title+'</div></div><div class="card-body">'+body+'</div></section>';
const image=(url,name)=>url?'<img class="shop-photo" src="'+esc(url)+'" alt="'+esc(name)+'" loading="lazy" referrerpolicy="no-referrer">':'<div class="shop-photo shop-placeholder" aria-hidden="true">🛍️</div>';

function photoField(label,existing){
 return '<div class="shop-photo-field"><label class="shop-field">'+label+'<input class="form-input" type="file" data-catalog-photo accept="image/*"></label><div class="shop-photo-preview" data-photo-preview>'+image(existing,label)+'</div><p class="form-hint" data-photo-status role="status">'+(existing?'Foto atual. Selecione outra para substituir.':'Escolha uma foto da galeria ou do computador.')+'</p><button type="button" class="btn btn-outline btn-sm" data-remove-photo '+(!existing?'hidden':'')+'>Remover foto</button></div>';
}
async function compressCatalogPhoto(file,maxSide){
 if(!file||!file.size||file.size>20*1024*1024)throw Error('Selecione uma imagem de até 20 MB.');
 let source,release=()=>{};
 try{
  if(typeof createImageBitmap==='function'){try{source=await createImageBitmap(file);release=()=>source.close()}catch{}}
  if(!source){
   const url=URL.createObjectURL(file);release=()=>URL.revokeObjectURL(url);
   source=await new Promise((resolve,reject)=>{const img=new Image();img.onload=()=>resolve(img);img.onerror=()=>reject(Error('Formato não suportado. Escolha JPG, PNG ou WebP.'));img.src=url;});
  }
  const w=source.width,h=source.height;if(!w||!h||w*h>80000000)throw Error('Imagem muito grande ou inválida.');
  const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');if(!ctx)throw Error('Não foi possível processar a foto.');
  let scale=Math.min(1,maxSide/Math.max(w,h));
  for(let attempt=0;attempt<5;attempt++){
   canvas.width=Math.max(1,Math.round(w*scale));canvas.height=Math.max(1,Math.round(h*scale));
   ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(source,0,0,canvas.width,canvas.height);
   for(const quality of [.84,.72,.60,.48]){
    const webp=canvas.toDataURL('image/webp',quality);
    if(webp.startsWith('data:image/webp;base64,')&&webp.length<=160023){
     const header=atob(webp.split(',')[1].slice(0,24));
     if(header.slice(12,16)==='VP8 ')return webp;
    }
    const encoded=canvas.toDataURL('image/jpeg',quality);
    if(encoded.startsWith('data:image/jpeg;base64,')&&encoded.length<=160023)return encoded;
   }
   scale*=.75;
  }
  throw Error('Não foi possível reduzir a imagem. Escolha outra foto.');
 }finally{release()}
}
function bindCatalogPhoto(form,existing,maxSide){
 const input=form.querySelector('[data-catalog-photo]'),preview=form.querySelector('[data-photo-preview]'),status=form.querySelector('[data-photo-status]'),remove=form.querySelector('[data-remove-photo]');
 let current=existing||'',revision=0,pending=null,error=null;
 const draw=()=>{preview.innerHTML=image(current,'Prévia da foto');remove.hidden=!current;};
 input.onchange=()=>{
  const file=input.files?.[0];if(!file)return;
  const stamp=++revision;error=null;status.textContent='Preparando foto…';remove.hidden=false;
  const job=compressCatalogPhoto(file,maxSide).then(data=>{
   if(stamp!==revision)return;current=data;draw();status.textContent='Foto pronta. Salve o cadastro para enviar.';
  }).catch(e=>{if(stamp===revision){error=e;status.textContent=e.message;remove.hidden=false;}}).finally(()=>{if(pending===job)pending=null});
  pending=job;
 };
 remove.onclick=()=>{revision++;pending=null;error=null;current='';input.value='';draw();status.textContent='Sem foto. Você pode selecionar outra.';};
 return async()=>{while(pending)await pending;if(error)throw error;return current;};
}

const totals=p=>'<div class="shop-totals"><p><span>Subtotal dos produtos</span><strong>'+cash(p.subtotal_cents)+'</strong></p><p><span>Taxa de serviço</span><strong>'+cash(p.service_cents)+'</strong></p><p><span>Taxa de entrega</span><strong>'+cash(p.delivery_cents)+'</strong></p><p class="shop-total"><span>Total da compra</span><strong>'+cash(p.total_cents)+'</strong></p></div>';
const items=p=>'<ul class="shop-items">'+p.items.map(i=>'<li>'+Number(i.qty)+' × '+esc(i.name)+(p.checklist?.[i.id]==='missing'?' (indisponível)':'')+' <span>'+cash(i.qty*i.price_cents)+'</span></li>').join('')+'</ul>';
export function purchaseSummary(p){return p?'<div class="shop-summary"><strong>🛒 Compra · '+esc(p.store.name)+'</strong>'+items(p)+(p.quoted_subtotal_cents!==undefined&&p.quoted_subtotal_cents!==p.subtotal_cents?'<p>Preços do catálogo acima são estimados. O subtotal abaixo foi conferido na compra.</p>':'')+totals(p)+(p.payment?'<p>✓ Recebido em '+(p.payment.method==='PIX'?'Pix':'dinheiro')+' · '+cash(p.payment.amount_cents)+'</p>':'')+'</div>':''}
const status={pending:'Pedido antigo aguardando análise',released:'Liberada para entrega',rejected:'Não liberada',cancelled:'Cancelada'};
const feeFields=(s={},custom=false)=>select('fee_mode','Tipo de taxa de serviço',[...(custom?[['','Usar configuração geral']]:[]),['PERCENT','Porcentagem (%)'],['FIXED','Valor fixo (R$)'],['FREE','Isento']],s.fee_mode??'')+field('fee_value','Valor da taxa (% ou R$)',value(s.fee_value),'number','min="0" step="0.01"')+field('minimum_cents','Taxa mínima (R$)',value(s.minimum_cents),'number','min="0" step="0.01"')+field('courier_cents','Ganho legado (R$) — compras atuais: frete + serviço',value(s.courier_cents),'number','min="0" step="0.01"');
function feeValues(f){return {fee_mode:f.get('fee_mode')||null,fee_value:cents(f.get('fee_value')),minimum_cents:cents(f.get('minimum_cents')),courier_cents:cents(f.get('courier_cents'))}}
async function save(form,fn,after){const button=form.querySelector('[type=submit]');if(button.disabled)return;button.disabled=true;try{await fn(new FormData(form));toast('Salvo com sucesso.');await after?.()}catch(e){toast(e.message,'error')}finally{button.disabled=false}}

function hoursFields(s){
 const old=decodeHours(s.hours),days=old?.days||Array.from({length:7},()=>[]);
 return '<fieldset class="shop-hours"><legend>Horário de funcionamento</legend>'+select('hours_mode','Funcionamento',[['weekly','Por dia da semana'],['always','Aberto 24 horas, todos os dias']],old?.mode||'weekly')+(!old&&s.hours?'<p class="form-hint">Horário anterior (informativo): '+esc(s.hours)+'. Confirme os dias e períodos abaixo.</p>':'')+'<p class="form-hint">Horário de Itanhém-BA. Deixe os períodos vazios para fechar no dia. Ex.: 07:00–11:00 e 13:00–18:00. Use 24:00 para terminar à meia-noite.</p><div data-hours-days>'+[1,2,3,4,5,6,0].map(day=>'<div class="shop-hours-day"><strong>'+WEEKDAYS[day]+'</strong><div class="shop-hours-ranges">'+Array.from({length:4},(_,i)=>'<div class="shop-hours-range" '+(i>=2&&!days[day][i]?'hidden':'')+'>'+field('h_'+day+'_'+i+'_start','Abre',days[day][i]?.start||'','text','placeholder="07:00" inputmode="numeric" maxlength="5"')+field('h_'+day+'_'+i+'_end','Fecha',days[day][i]?.end||'','text','placeholder="11:00" inputmode="numeric" maxlength="5"')+'</div>').join('')+'</div><button type="button" class="btn btn-outline btn-sm" data-add-hours>＋ Período</button></div>').join('')+'</div></fieldset>';
}
function bindHours(form){
 const mode=form.elements.hours_mode,days=form.querySelector('[data-hours-days]');
 const sync=()=>{days.hidden=mode.value==='always';};mode.onchange=sync;sync();
 days.querySelectorAll('[data-add-hours]').forEach(b=>b.onclick=()=>{const next=b.parentElement.querySelector('.shop-hours-range[hidden]');if(next)next.hidden=false;if(!b.parentElement.querySelector('.shop-hours-range[hidden]'))b.hidden=true;});
 return ()=>{
  if(mode.value==='always')return {mode:'always'};
  const result=Array.from({length:7},(_,d)=>Array.from({length:4},(_,i)=>({start:form.elements['h_'+d+'_'+i+'_start'].value.trim(),end:form.elements['h_'+d+'_'+i+'_end'].value.trim()})).filter(r=>r.start||r.end));
  return normalizeHours({mode:'weekly',days:result});
 };
}

async function storeEditor(s,refresh){
 await ensureMaps();
 const m=modal({title:s.id?'Editar estabelecimento':'Cadastrar estabelecimento',body:'<form id="shop-store" class="shop-form">'+field('name','Nome',s.name,'text','required maxlength="100"')+field('category','Categoria',s.category,'text','required placeholder="Mercado, padaria, farmácia..."')+field('street','Rua e bairro',s.street,'text','required')+field('number','Número',s.number,'text','required')+field('phone','WhatsApp do estabelecimento',s.phone,'tel','required')+photoField('Foto da fachada ou logomarca',s.photo)+hoursFields(s)+ '<p>Confirme o ponto real de retirada no mapa.</p><div id="shop-store-map" class="map-box" style="height:250px"></div>'+check('point','Confirmo a localização marcada',!!s.id)+feeFields(s,true)+check('enabled','Estabelecimento disponível',s.enabled)+'<button class="btn btn-accent" type="submit">Salvar estabelecimento</button></form>'});
 const picker=createPickerMap('shop-store-map',{lat:s.lat??-17.1653,lng:s.lng??-40.3306,onPick:()=>{m.querySelector('[name=point]').checked=false}});
 const form=m.querySelector('form'),getPhoto=bindCatalogPhoto(form,s.photo,960),getSchedule=bindHours(form);form.onsubmit=e=>{e.preventDefault();save(form,async f=>{if(!picker||!f.has('point'))throw Error('Confirme o ponto no mapa.');await api(admin+'/stores'+(s.id?'/'+s.id:''),{method:s.id?'PUT':'POST',body:{...Object.fromEntries(f),...picker.getPosition(),...feeValues(f),enabled:f.has('enabled'),schedule:getSchedule(),photo:await getPhoto()}})},()=>{picker?.destroy();closeModal();return refresh()})};
}
function productEditor(s,stores,refresh){
 const m=modal({title:s.id?'Editar produto':'Cadastrar produto',body:'<form class="shop-form">'+select('store_id','Estabelecimento',stores.map(x=>[x.id,x.name]),s.store_id??stores[0]?.id)+field('name','Nome do produto',s.name,'text','required')+field('category','Categoria',s.category,'text','required')+field('description','Descrição',s.description)+photoField('Foto do produto',s.photo)+field('price','Preço unitário (R$)',s.id?value(s.price_cents):'','number','min="0.01" step="0.01" required')+check('enabled','Produto disponível',s.enabled)+'<button class="btn btn-accent" type="submit">Salvar produto</button></form>'});
 const f=m.querySelector('form'),getPhoto=bindCatalogPhoto(f,s.photo,720);f.onsubmit=e=>{e.preventDefault();save(f,async data=>api(admin+'/products'+(s.id?'/'+s.id:''),{method:s.id?'PUT':'POST',body:{...Object.fromEntries(data),store_id:Number(data.get('store_id')),price_cents:cents(data.get('price')),enabled:data.has('enabled'),photo:await getPhoto()}}),()=>{closeModal();return refresh()})};
}
async function renderAdmin(root){
 const d=await api(admin);if(!root.isConnected)return;const refresh=()=>renderAdmin(root);
 root.innerHTML=card('🛒 Modo Compra','<p>O módulo começa desativado. Cadastre os comércios e produtos antes de ativar.</p><form id="shop-settings" class="shop-form">'+check('enabled','Ativar Modo Compra para os clientes',d.settings.enabled)+feeFields(d.settings)+'<button class="btn btn-accent" type="submit">Salvar configuração</button></form><p class="form-hint">O cliente paga o total (produtos, serviço e entrega) ao entregador no recebimento. O entregador realiza a compra e acerta com o estabelecimento.</p>')+card('Pix do recebimento','<p>Informe a chave Pix cadastrada na conta que receberá o dinheiro das compras. O QR Code será gerado pelo entregador com o valor integral atualizado.</p><form id="shop-pix" class="shop-form">'+field('pix_key','Chave Pix',d.pix?.pix_key||'','text','required maxlength="77"')+field('receiver','Nome do recebedor',d.pix?.receiver||'','text','required maxlength="25"')+field('city','Cidade',d.pix?.city||'Itanhém','text','required maxlength="15"')+'<button class="btn btn-accent" type="submit">Salvar Pix</button></form><p class="form-hint">A confirmação do Pix é manual, após verificar o crédito no banco.</p>')+card('Estabelecimentos','<button id="shop-add-store" class="btn btn-accent">Novo estabelecimento</button><div class="shop-admin-list">'+(d.stores.map(s=>'<article class="shop-line">'+image(s.photo,s.name)+'<div><strong>'+esc(s.name)+'</strong><p>'+esc(s.category)+' · '+(s.enabled?(openingState(s.hours).open?'Aberto':'Fechado · '+esc(openingState(s.hours).label)):'Desativado')+'</p><p>'+esc(s.street)+', '+esc(s.number)+'</p><small>'+(s.fee_mode?'Taxa personalizada':'Taxa geral')+'</small></div><button class="btn btn-outline btn-sm" data-shop-store="'+s.id+'">Editar</button></article>').join('')||'<p>Nenhum estabelecimento.</p>')+'</div>')+card('Produtos','<button id="shop-add-product" class="btn btn-accent" '+(!d.stores.length?'disabled':'')+'>Novo produto</button><div class="shop-admin-list">'+(d.products.map(p=>'<article class="shop-line">'+image(p.photo,p.name)+'<div><strong>'+esc(p.name)+'</strong><p>'+esc(d.stores.find(s=>s.id===p.store_id)?.name)+' · '+cash(p.price_cents)+'</p><small>'+(p.enabled?'Disponível':'Indisponível')+'</small></div><button class="btn btn-outline btn-sm" data-shop-product="'+p.id+'">Editar</button></article>').join('')||'<p>Nenhum produto.</p>')+'</div>')+card('Pedidos de compra',d.orders.map(o=>'<article class="shop-order"><h3>#'+o.id+' · '+esc(o.purchase.store.name)+'</h3><p>'+esc(o.customer_name)+' · '+esc(o.delivery_status||status[o.state])+'</p>'+purchaseSummary({...o.purchase,payment:o.payment,checklist:o.checklist})+(o.purchase.payment_flow==='COD'?'<p>Recebimento: '+(o.payment?'Confirmado · '+cash(o.payment.amount_cents):'Pendente')+'</p>':'<p>Pedido legado · Referência: '+esc(o.payment_reference)+'</p>')+(o.actual_cents!==null?'<p>Valor registrado no comprovante: '+cash(o.actual_cents)+'</p><p>Referência: '+esc(o.receipt_ref)+'</p><p>'+o.purchase.items.map(i=>esc(i.name)+': '+(o.checklist[i.id]==='found'?'Encontrado':o.checklist[i.id]==='missing'?'Indisponível':'Não conferido')).join(' · ')+'</p>':'')+(o.receipt?'<img class="shop-receipt" src="'+esc(o.receipt)+'" alt="Comprovante da compra" loading="lazy">':'')+(o.state==='pending'?'<div class="shop-actions"><button class="btn btn-accent" data-shop-release="'+o.id+'">Analisar pedido antigo</button><button class="btn btn-danger" data-shop-reject="'+o.id+'">Não liberar</button></div>':'')+'</article>').join('')||'<p>Nenhum pedido.</p>');
 const pixForm=root.querySelector('#shop-pix');pixForm.onsubmit=e=>{e.preventDefault();save(pixForm,f=>api(admin+'/pix',{method:'PUT',body:Object.fromEntries(f)}),refresh)};
 const form=root.querySelector('#shop-settings');form.onsubmit=e=>{e.preventDefault();save(form,f=>api(admin+'/settings',{method:'PUT',body:{...feeValues(f),enabled:f.has('enabled')}}),refresh)};
 root.querySelector('#shop-add-store').onclick=()=>storeEditor({},refresh).catch(e=>toast(e.message,'error'));
 root.querySelectorAll('[data-shop-store]').forEach(b=>b.onclick=()=>storeEditor(d.stores.find(s=>s.id===Number(b.dataset.shopStore)),refresh).catch(e=>toast(e.message,'error')));
 root.querySelector('#shop-add-product').onclick=()=>productEditor({},d.stores,refresh);
 root.querySelectorAll('[data-shop-product]').forEach(b=>b.onclick=()=>productEditor(d.products.find(p=>p.id===Number(b.dataset.shopProduct)),d.stores,refresh));
 root.querySelectorAll('[data-shop-release],[data-shop-reject]').forEach(b=>b.onclick=()=>{
  const release=b.dataset.shopRelease!==undefined,id=Number(b.dataset.shopRelease??b.dataset.shopReject);
  const m=modal({title:release?'Confirmar pagamento dos produtos':'Recusar pedido',body:'<form class="shop-form">'+(release?'<p>Confirme com o estabelecimento que ele recebeu integralmente o valor dos produtos. O entregador não deve adiantar dinheiro.</p>'+check('confirmed','Pagamento dos produtos confirmado',false):'<p>Se houve pagamento, combine o estorno diretamente com o estabelecimento.</p>')+field('reference',release?'Referência da conferência':'Motivo da recusa','','text','required maxlength="200"')+'<button type="submit" class="btn btn-accent">'+(release?'Liberar para despacho':'Confirmar recusa')+'</button></form>'});
  const f=m.querySelector('form');f.onsubmit=e=>{e.preventDefault();save(f,fd=>api(admin+'/orders/'+id,{method:'POST',body:{decision:release?'release':'reject',confirmed:fd.has('confirmed'),reference:fd.get('reference')}}),()=>{closeModal();return refresh()})}
 });
}
async function renderClient(root){
 const service=await getServiceStatus();
 const [availability,history]=await Promise.all([api(base+'/availability'),api(base+'/orders').catch(e=>{if(e.status===403)return {orders:[]};throw e})]);if(!root.isConnected)return;
 let stores=[],clockOffset=0;
 if(availability.enabled){const d=await api(base);stores=d.stores;clockOffset=(d.server_now||Date.now())-Date.now();if(!root.isConnected)return}
 const historyMarkup=()=>card('Minhas compras',history.orders.map(o=>'<article class="shop-order"><strong>#'+o.id+' · '+esc(o.purchase.store.name)+'</strong><p>'+esc(o.delivery_status||status[o.state])+'</p>'+purchaseSummary({...o.purchase,payment:o.payment,checklist:o.checklist})+(o.state==='pending'?'<button class="btn btn-outline" data-shop-cancel="'+o.id+'">Cancelar solicitação</button>':o.delivery_id?'<button class="btn btn-outline" data-shop-track>Acompanhar entrega</button>':'')+'</article>').join('')||'<p>Nenhuma compra realizada.</p>');
 root.innerHTML=(service.enabled===false?serviceBanner(service):'')+(availability.enabled?card('Onde você deseja comprar?','<input class="form-input" id="shop-search" placeholder="Buscar estabelecimento ou categoria"><div id="shop-stores" class="shop-grid"></div>'):card('Modo Compra','<p>Novas compras estão desativadas.</p>'))+historyMarkup();
 root.querySelectorAll('[data-shop-cancel]').forEach(b=>b.onclick=async()=>{if(!window.confirm('Cancelar esta solicitação antiga? Se já houve pagamento, contate o suporte.'))return;b.disabled=true;try{await api(base+'/orders/'+b.dataset.shopCancel+'/cancel',{method:'POST',body:{}});await renderClient(root)}catch(e){toast(e.message,'error');b.disabled=false}});
 root.querySelectorAll('[data-shop-track]').forEach(b=>b.onclick=()=>window.__crj.switchTab('private-orders'));
 if(!availability.enabled)return;
 const target=root.querySelector('#shop-stores'),search=root.querySelector('#shop-search');
 const draw=()=>{if(!target.isConnected)return;const term=search.value.toLowerCase();
  const entries=stores.map(s=>({...s,...openingState(s.schedule,Date.now()+clockOffset)})).filter(s=>(s.name+' '+s.category).toLowerCase().includes(term)).sort((a,b)=>Number(b.open)-Number(a.open));
  target.innerHTML=entries.map(s=>'<button class="shop-store'+(s.open?'':' shop-store-closed')+'" data-open-store="'+s.id+'" '+(s.open||service.enabled===false?'':'disabled')+'><div class="shop-store-media">'+image(s.photo,s.name)+'<span class="shop-open-badge '+(s.open?'is-open':'is-closed')+'">'+(s.open?'● Aberto':'● Fechado')+'</span></div><div class="shop-store-info"><strong>'+esc(s.name)+'</strong><small>'+esc(s.category)+'</small><small>'+esc(s.label)+'</small><span class="shop-store-action">'+(s.open||service.enabled===false?'Ver produtos <span aria-hidden="true">›</span>':'Indisponível')+'</span></div></button>').join('')||'<p>Nenhum estabelecimento disponível.</p>';
  target.querySelectorAll('[data-open-store]:not(:disabled)').forEach(b=>b.onclick=()=>catalog(root,Number(b.dataset.openStore)).catch(e=>toast(e.message,'error')));
 };
 search.oninput=draw;draw();
 let lastSignature='',busy=false,lastFetch=Date.now();
 const timer=setInterval(async()=>{if(!target.isConnected){clearInterval(timer);return;}if(document.hidden||busy)return;
  if(Date.now()-lastFetch>=30000){busy=true;lastFetch=Date.now();try{const d=await api(base);if(!target.isConnected)return;stores=d.stores;clockOffset=(d.server_now||Date.now())-Date.now();}catch(e){if(e.status===403){clearInterval(timer);if(target.isConnected)void renderClient(root).catch(()=>{});return;}}finally{busy=false;}}
  const sig=JSON.stringify(stores.map(s=>[s.id,s.name,s.category,s.photo,openingState(s.schedule,Date.now()+clockOffset)]));
  if(sig!==lastSignature){lastSignature=sig;draw();}
 },1000);
}
async function catalog(root,id,previousCart=null){
 const service=await getServiceStatus();const {store,products}=await api(base+'/stores/'+id);if(!root.isConnected)return;if(!store.open&&service.enabled!==false){toast('Estabelecimento fechado. '+store.label,'error');return renderClient(root);}
 const cart=previousCart||new Map();
 root.innerHTML=(service.enabled===false?serviceBanner(service):'')+card(esc(store.name),'<button id="shop-back" class="btn btn-outline">← Estabelecimentos</button><p>'+esc(store.street)+', '+esc(store.number)+' · '+esc(store.label)+'</p><input id="shop-product-search" class="form-input" placeholder="Buscar produtos ou categoria"><div id="shop-catalog"></div><div class="shop-cart"><strong id="shop-subtotal"></strong><button id="shop-checkout" class="btn btn-accent">Ver carrinho</button></div>');
 root.querySelector('#shop-back').onclick=()=>renderClient(root);
 const subtotal=()=>products.reduce((sum,p)=>sum+p.price_cents*(cart.get(p.id)||0),0);
 const draw=()=>{const t=root.querySelector('#shop-product-search').value.toLowerCase(),box=root.querySelector('#shop-catalog');box.innerHTML=products.filter(p=>(p.name+' '+p.category+' '+p.description).toLowerCase().includes(t)).map(p=>'<article class="shop-line">'+image(p.photo,p.name)+'<div><strong>'+esc(p.name)+'</strong><small>'+esc(p.category)+'</small><p>'+esc(p.description)+'</p><strong>'+cash(p.price_cents)+'</strong></div><div class="shop-qty"><button class="btn btn-outline btn-sm" data-minus="'+p.id+'" aria-label="Remover unidade">−</button><span>'+Number(cart.get(p.id)||0)+'</span><button class="btn btn-accent btn-sm" data-plus="'+p.id+'" aria-label="Adicionar unidade">+</button></div></article>').join('')||'<p>Nenhum produto disponível.</p>';box.querySelectorAll('[data-minus],[data-plus]').forEach(b=>b.onclick=()=>{const i=Number(b.dataset.minus??b.dataset.plus);cart.set(i,Math.max(0,Math.min(99,(cart.get(i)||0)+(b.dataset.plus?1:-1))));draw()});root.querySelector('#shop-subtotal').textContent='Produtos: '+cash(subtotal());root.querySelector('#shop-checkout').disabled=service.enabled===false||!subtotal();};
 root.querySelector('#shop-product-search').oninput=draw;root.querySelector('#shop-checkout').onclick=()=>checkout(root,store,products,cart,()=>catalog(root,id,cart)).catch(e=>toast(e.message,'error'));draw();
}
async function checkout(root,store,products,cart,back){
 const service=await getServiceStatus();if(service.enabled===false){toast('Novas entregas estão pausadas.','error');return;}
 await ensureMaps();const payer=await api('/api/private/payment-profile').catch(()=>null);if(!root.isConnected)return;
 const list=products.filter(p=>cart.get(p.id)>0).map(p=>({...p,qty:cart.get(p.id)}));
 root.innerHTML=card('Carrinho · '+esc(store.name),'<button id="shop-back" class="btn btn-outline">← Voltar ao catálogo</button>'+items({items:list})+'<p><strong>Produtos: '+cash(list.reduce((s,p)=>s+p.price_cents*p.qty,0))+'</strong></p><form id="shop-checkout-form" class="shop-form">'+addressSelectorMarkup('shop-address-picker','Endereço de entrega')+'<div id="shop-manual-address" class="shop-form">'+field('customer_name','Nome de quem recebe',state.user.name,'text','required')+field('customer_phone','WhatsApp de quem recebe','','tel','required')+field('street','Rua de entrega','','text','required')+field('address_number','Número','','text','required')+field('neighborhood','Bairro')+'<p>Marque o local exato de entrega e confirme.</p><div id="shop-destination" class="map-box" style="height:260px"></div>'+check('point','Confirmo o ponto marcado',false)+'</div>'+select('payment_method','Pagamento na entrega',[['PIX','Pix'],['DINHEIRO','Dinheiro']],'PIX')+(payer?.required&&!payer.email?'<div id="shop-payer-email">'+field('payer_email','Seu e-mail para gerar Pix (salvo para próximas compras)','','email','maxlength="128"')+'</div>':'')+'<button type="submit" class="btn btn-accent">Calcular total</button></form><div id="shop-quote"></div>');
 let quote=null,revision=0,saved=null;const form=root.querySelector('form'),result=root.querySelector('#shop-quote');const clear=()=>{revision++;quote=null;result.innerHTML=''};
 const map=createPickerMap('shop-destination',{lat:-17.1653,lng:-40.3306,onPick:()=>{form.elements.point.checked=false;clear()}});
 const manual=root.querySelector('#shop-manual-address');const payerField=form.elements.payer_email;const payerToggle=()=>{if(payerField){const pix=form.elements.payment_method.value==='PIX';payerField.required=pix;payerField.disabled=!pix;root.querySelector('#shop-payer-email').hidden=!pix;}};payerToggle();form.elements.payment_method.addEventListener('change',payerToggle);
 const fields=['customer_name','customer_phone','street','address_number','neighborhood'];
 const choose=a=>{saved=a;clear();manual.hidden=!!a;manual.style.display=a?'none':'';for(const k of fields)form.elements[k].disabled=!!a;form.elements.point.disabled=!!a;form.elements.point.checked=!!a;if(!a){for(const k of fields)form.elements[k].value=k==='customer_name'?state.user.name:'';requestAnimationFrame(()=>map?.map?.invalidateSize());}};
 for(const k of ['street','address_number','neighborhood'])form.elements[k].addEventListener('input',()=>{form.elements.point.checked=false});
 const destroy=()=>{try{map?.destroy()}catch{}};root.querySelector('#shop-back').onclick=()=>{destroy();back()};form.oninput=clear;
 form.onsubmit=e=>{e.preventDefault();save(form,async f=>{
  if(!saved&&(!map||!f.has('point')))throw Error('Confirme o endereço no mapa.');
  if(payerField&&f.get('payment_method')==='PIX')await api('/api/private/payment-profile',{method:'PUT',body:{email:f.get('payer_email')}});
  const p=saved||map.getPosition(),address=saved?{customer_name:saved.recipient,customer_phone:saved.phone,street:saved.street,address_number:saved.number,neighborhood:saved.neighborhood}:{};
  const stamp=revision,payload={...Object.fromEntries(f),...address,store_id:store.id,items:list.map(i=>({id:i.id,qty:i.qty})),destLat:p.lat,destLng:p.lng};delete payload.payer_email;
  const d=await api(base+'/quote',{method:'POST',body:payload});if(!root.isConnected||revision!==stamp)return;quote=d.quote_id;
  result.innerHTML=totals(d.purchase)+'<p>Você paga o valor total ao entregador quando receber a compra, em Pix ou dinheiro. Não é necessário pagar antecipadamente. Caso haja alteração de itens ou preços, o entregador combinará com você antes de finalizar.</p><form class="shop-form" id="shop-confirm"><button class="btn btn-accent" type="submit">Solicitar compra</button></form>';
  const confirm=result.querySelector('form');confirm.onsubmit=ev=>{ev.preventDefault();save(confirm,async()=>{if(!quote)throw Error('Recalcule o total.');await api(base+'/orders',{method:'POST',body:{quote_id:quote}})},()=>{destroy();return window.__crj.switchTab('private-orders')})};
 },null)};
 await bindAddressSelector(root.querySelector('#shop-address-picker'),choose,{autoDefault:true}).catch(e=>toast(e.message,'error'));
}
export async function render(root){return state.user?.role==='admin'?renderAdmin(root):renderClient(root)}
export function courierPurchaseButton(d){
 if(!d.purchase)return '';
 const p=d.purchase,cod=p.payment_flow==='COD';
 if(d.status==='ENTREGA_ACEITA')return '<section class="cr-flow-shopping" data-flow-shopping="'+d.id+'"><h3>Lista de compras · '+esc(p.store.name)+'</h3><p>Compre os itens abaixo. O estabelecimento não recebe o pedido.</p><form class="shop-form"><div data-shop-step="items">'+p.items.map(i=>'<article class="cr-flow-item"><strong>'+Number(i.qty)+' × '+esc(i.name)+'</strong><small>'+cash(i.qty*i.price_cents)+'</small><input type="hidden" name="item_'+Number(i.id)+'" value="'+esc(p.checklist?.[i.id]||'')+'"><div class="cr-flow-choice"><button type="button" class="btn btn-outline" data-item="'+Number(i.id)+'" data-item-state="found">✓ Encontrado</button><button type="button" class="btn btn-outline" data-item="'+Number(i.id)+'" data-item-state="missing">× Indisponível</button><button type="button" class="btn btn-outline" data-negotiate="'+Number(i.id)+'">Negociar</button></div></article>').join('')+field('actual','Valor real dos produtos (R$)',p.actual_cents==null?value(p.subtotal_cents):value(p.actual_cents),'number','required min="0.01" step="0.01"')+'<p>Negocie alterações pelo chat antes de continuar.</p>'+check('customer_agreed','O cliente concordou com as alterações (se houver)',false)+'<button type="button" class="btn btn-accent" data-receipt-step>Continuar para comprovante</button></div><div data-shop-step="receipt" hidden><h3>Comprovante da compra</h3><p>Fotografe a nota fiscal ou escolha uma imagem.</p><div class="cr-flow-receipt" data-receipt-preview>Nenhuma foto adicionada</div><input name="camera" type="file" accept="image/jpeg,image/png" capture="environment" hidden><input name="gallery" type="file" accept="image/jpeg,image/png" hidden><div class="cr-flow-choice"><button type="button" class="btn btn-outline" data-pick="camera">Tirar foto</button><button type="button" class="btn btn-outline" data-pick="gallery">Galeria</button></div>'+field('receipt_ref','Referência do comprovante (opcional)',p.receipt_ref||'')+'<button type="button" class="btn btn-outline" data-items-step>Voltar aos produtos</button><button type="submit" class="btn btn-accent">Confirmar compra e coleta</button></div></form></section>';
 if(d.managed_payment)return '';
 if(!cod||!['PEDIDO_COLETADO','SAIU_PARA_ENTREGA'].includes(d.status))return '';
 return '<div class="shop-summary">'+totals(p)+(p.payment?'<p>✓ Recebido '+cash(p.payment.amount_cents)+' em '+(p.payment.method==='PIX'?'Pix':'dinheiro')+'</p>':d.status==='SAIU_PARA_ENTREGA'?'<div class="shop-actions"><button class="btn btn-accent" data-shopping-pay="'+d.id+'" data-pay-method="PIX">Gerar Pix</button><button class="btn btn-outline" data-shopping-pay="'+d.id+'" data-pay-method="DINHEIRO">Receber em dinheiro</button></div>':'<p>O recebimento estará disponível ao iniciar a entrega.</p>')+'</div>';
}
export function bindCourierShopping(root,deliveries,refresh){
 root.querySelectorAll('[data-flow-shopping]').forEach(box=>{
  if(box.dataset.bound)return;box.dataset.bound='1';const d=deliveries.find(x=>Number(x.id)===Number(box.dataset.flowShopping)),p=d?.purchase;if(!p)return;const f=box.querySelector('form');let receipt='',pending=null;
  const draft='cr-list-'+state.user.id+'-'+d.id;
  try{
   const saved=JSON.parse(sessionStorage.getItem(draft)||'null');
   if(saved&&Date.now()-saved.at<86400000)for(const item of p.items){
    const v=saved.items[item.id];
    if(['found','missing'].includes(v))f.elements['item_'+item.id].value=v;
   }
  }catch{}
  const choose=()=>box.querySelectorAll('[data-item-state]').forEach(b=>{const selected=f.elements['item_'+b.dataset.item].value===b.dataset.itemState;b.classList.toggle('cr-flow-selected',selected);b.setAttribute('aria-pressed',String(selected));});
  choose();box.querySelectorAll('[data-item-state]').forEach(b=>b.onclick=()=>{f.elements['item_'+b.dataset.item].value=b.dataset.itemState;choose();
   try{sessionStorage.setItem(draft,JSON.stringify({at:Date.now(),items:Object.fromEntries(p.items.map(i=>[i.id,f.elements['item_'+i.id].value]))}))}catch{}
   if(!navigator.onLine)toast('Lista local. Reconecte para confirmar a compra.');
  });
  box.querySelectorAll('[data-negotiate]').forEach(b=>b.onclick=()=>{const i=p.items.find(x=>Number(x.id)===Number(b.dataset.negotiate));openChat('/api/courier/deliveries/'+d.id+'/chat',{},'courier','Sobre '+(i?.name||'este item')+': ')});
  const items=box.querySelector('[data-shop-step="items"]'),proof=box.querySelector('[data-shop-step="receipt"]');const setStep=isReceipt=>{items.hidden=isReceipt;proof.hidden=!isReceipt;box.closest('#cr-courier-cards')?.scrollTo(0,0)};
  box.querySelector('[data-receipt-step]').onclick=()=>{if(!p.items.every(i=>['found','missing'].includes(f.elements['item_'+i.id].value))||!p.items.some(i=>f.elements['item_'+i.id].value==='found')){toast('Confira todos os itens e mantenha pelo menos um encontrado.','error');return}if(!f.elements.actual.reportValidity())return;const changed=cents(f.elements.actual.value)!==p.quoted_subtotal_cents||p.items.some(i=>f.elements['item_'+i.id].value==='missing');if(changed&&!f.elements.customer_agreed.checked){toast('Confirme o acordo com o cliente.','error');return}setStep(true)};
  box.querySelector('[data-items-step]').onclick=()=>setStep(false);
  box.querySelectorAll('[data-pick]').forEach(b=>b.onclick=()=>f.elements[b.dataset.pick].click());
  for(const name of ['camera','gallery'])f.elements[name].onchange=()=>{const file=f.elements[name].files?.[0];if(!file)return;const preview=box.querySelector('[data-receipt-preview]');preview.textContent='Preparando imagem…';const task=compressCatalogPhoto(file,1100).then(v=>{if(pending!==task)return;receipt=v;preview.innerHTML='<img alt="Foto do comprovante" src="'+v+'">' }).catch(e=>{if(pending===task){receipt='';preview.textContent=e.message}});pending=task;};
  f.onsubmit=e=>{e.preventDefault();save(f,async fd=>{if(pending)await pending;const checklist={};p.items.forEach(i=>checklist[i.id]=fd.get('item_'+i.id));if(!receipt&&!p.receipt_ref)throw Error('Adicione a foto do comprovante.');await api('/api/courier/deliveries/'+d.id+'/shopping',{method:'PUT',body:{checklist,actual_cents:cents(fd.get('actual')),customer_agreed:fd.has('customer_agreed'),receipt_ref:fd.get('receipt_ref'),receipt}});try{sessionStorage.removeItem(draft)}catch{}await api('/api/courier/deliveries/'+d.id+'/status',{method:'PATCH',body:{status:'PEDIDO_COLETADO'}});try{await api('/api/courier/deliveries/'+d.id+'/status',{method:'PATCH',body:{status:'SAIU_PARA_ENTREGA'}})}catch(e){toast('Compra coletada. Toque em iniciar entrega para continuar.','error')}},refresh)};
 })
}

export function bindShoppingPayment(root,deliveries,refresh){
 root.querySelectorAll('[data-shopping-pay]').forEach(b=>b.onclick=async()=>{
  b.disabled=true;try{
   const id=Number(b.dataset.shoppingPay),method=b.dataset.payMethod,endpoint='/api/courier/deliveries/'+id+'/shopping/payment';
   const d=await api(endpoint);
   if(d.payment){toast('Recebimento já registrado.');await refresh();return;}
   if(method==='PIX'&&!d.pix){toast('Cadastre sua chave Pix em Administrador → Modo Compra → Pix do recebimento.','error');return;}
   const m=modal({title:method==='PIX'?'Receber via Pix':'Receber em dinheiro',body:'<div class="shop-totals"><p class="shop-total"><span>Total a receber</span><strong>'+cash(d.total_cents)+'</strong></p></div>'+(method==='PIX'?'<p>Recebedor: '+esc(d.receiver)+'</p><div id="shop-pix-qr" style="display:grid;place-items:center;background:#fff;padding:10px"></div><label class="shop-field">Pix copia e cola<textarea class="form-input" id="shop-pix-code" readonly rows="4">'+esc(d.pix)+'</textarea></label><button class="btn btn-outline" id="shop-copy-pix">Copiar código Pix</button><p>Verifique no aplicativo do banco se o valor foi creditado. Gerar o Pix não confirma o pagamento.</p>':'<p>Confira o dinheiro recebido e entregue o troco, se necessário.</p>')+'<form class="shop-form">'+check('received','Confirmo que recebi integralmente '+cash(d.total_cents),false)+'<button class="btn btn-accent" type="submit">Confirmar recebimento</button></form>'});
   const form=m.querySelector('form');form.onsubmit=e=>{e.preventDefault();save(form,async fd=>{if(!fd.has('received'))throw Error('Confirme o recebimento antes de continuar.');await api(endpoint,{method:'POST',body:{method,amount_cents:d.total_cents,confirmed:true}})},()=>{closeModal();return refresh()})};
   if(method==='PIX'){
    m.querySelector('#shop-copy-pix').onclick=async()=>{try{await navigator.clipboard.writeText(d.pix);toast('Código Pix copiado.')}catch{m.querySelector('#shop-pix-code').select();toast('Selecione e copie o código.')}};
    try{await ensureQr();if(!m.querySelector('#shop-pix-qr'))return;const qr=window.qrcode(0,'M');qr.addData(d.pix);qr.make();m.querySelector('#shop-pix-qr').innerHTML=qr.createSvgTag(4,16);}catch{m.querySelector('#shop-pix-qr').textContent='Use o Pix copia e cola abaixo.'}
   }
  }catch(e){toast(e.message,'error')}finally{b.disabled=false;}
 });
}
