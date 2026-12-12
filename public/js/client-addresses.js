import {api,esc,state,toast,modal,closeModal} from './core.js';
import {ensureMaps} from './performance.js?v=2.4.65';
import {createPickerMap} from './maps-ui.js?v=2.4.38';
import {freshPosition} from './fresh-location.js';
const base='/api/private/addresses';
export async function getAddresses(){return (await api(base)).addresses||[]}
const field=(name,label,value='',type='text',extra='')=>'<label class="shop-field">'+label+'<input class="form-input" name="'+name+'" type="'+type+'" value="'+esc(value)+'" '+extra+'></label>';
const summary=a=>[a.street,a.number,a.neighborhood].filter(Boolean).join(', ');
export async function editAddress(a={},onSaved){
 await ensureMaps();
 const m=modal({title:a.id?'Editar endereço':'Adicionar endereço',body:'<form class="shop-form" id="address-editor">'+field('label','Identificação (Casa, Trabalho...)',a.label||'','text','required maxlength="50"')+field('street','Rua',a.street||'','text','required maxlength="160"')+field('number','Número',a.number||'','text','required maxlength="30" pattern="[0-9][A-Za-z0-9 ]*"')+field('neighborhood','Bairro',a.neighborhood||'','text','maxlength="80"')+field('recipient','Nome de quem recebe',a.recipient||state.user?.name||'','text','required maxlength="100"')+field('phone','WhatsApp',a.phone||'','tel','required maxlength="22"')+'<button type="button" class="btn btn-outline" id="addr-gps">Usar minha localização atual</button><p>Marque o imóvel no mapa. Confirme a localização e o número antes de salvar.</p><div id="address-editor-map" class="map-box" style="height:260px"></div><label class="shop-check"><input type="checkbox" name="confirmed" required '+(a.id?'checked':'')+'> Confirmo que o ponto corresponde ao endereço</label><button class="btn btn-accent" type="submit">Salvar endereço</button></form>'});
 const form=m.querySelector('form'),confirmed=form.elements.confirmed;
 const picker=createPickerMap('address-editor-map',{lat:a.lat??-17.1653,lng:a.lng??-40.3306,onPick:()=>{confirmed.checked=false}});
 if(!picker){closeModal();throw Error('Não foi possível abrir o mapa. Tente novamente.')}
 for(const k of ['street','number','neighborhood'])form.elements[k].addEventListener('input',()=>{confirmed.checked=false});
 const gps=m.querySelector('#addr-gps');gps.onclick=async()=>{gps.disabled=true;try{const p=await freshPosition(navigator.geolocation);if(!form.isConnected)return;picker.setPosition(p.coords.latitude,p.coords.longitude);picker.setAccuracy?.(p.coords.accuracy);confirmed.checked=false;toast('Confira o ponto e confirme o endereço.')}catch(e){toast(e.message,'error')}finally{gps.disabled=false}};
 // Dispose even when the user dismisses the modal without saving.
 const observer=new MutationObserver(()=>{if(!form.isConnected){observer.disconnect();try{picker.destroy()}catch{}}});observer.observe(document.body,{childList:true,subtree:true});
 form.onsubmit=async e=>{e.preventDefault();const b=form.querySelector('[type=submit]');if(b.disabled)return;b.disabled=true;try{
  const f=new FormData(form),payload={...Object.fromEntries(f),...picker.getPosition(),confirmed:confirmed.checked};
  const r=await api(base+(a.id?'/'+a.id:''),{method:a.id?'PUT':'POST',body:payload});
  closeModal();toast('Endereço salvo.');await onSaved?.(r.address);
 }catch(e){toast(e.message,'error')}finally{b.disabled=false}};
}
export function addressSelectorMarkup(id,label='Endereços salvos'){
 return '<div class="saved-address-picker" id="'+id+'"><label class="shop-field">'+label+'<select class="form-select" data-address-select><option value="">Preencher outro endereço</option></select></label><button type="button" class="btn btn-outline btn-sm" data-address-add>＋ Adicionar endereço</button><p class="form-hint" data-address-description aria-live="polite"></p></div>';
}
export async function bindAddressSelector(box,onSelect,{autoDefault=false,addresses=null}={}){
 if(!box)return;
 const select=box.querySelector('[data-address-select]'),description=box.querySelector('[data-address-description]');
 let rows=addresses;
 const fill=(chosen='')=>{
  if(!box.isConnected)return;
  select.replaceChildren(new Option('Preencher outro endereço',''),...rows.map(a=>new Option(a.label+' · '+summary(a)+(a.is_default?' (Principal)':''),String(a.id))));
  select.value=String(chosen||'');
 };
 const choose=()=>{const a=rows.find(x=>String(x.id)===select.value)||null;description.textContent=a?summary(a)+' · '+a.recipient:'';onSelect(a)};
 rows=rows||await getAddresses();if(!box.isConnected)return;
 fill(autoDefault?(rows.find(a=>a.is_default)||rows[0])?.id:'');
 select.onchange=choose;
 box.querySelector('[data-address-add]').onclick=()=>editAddress({},async a=>{rows=await getAddresses();if(box.isConnected){fill(a.id);choose()}}).catch(e=>toast(e.message,'error'));
 if(select.value)choose();
}
export async function render(root){
 const rows=await getAddresses();if(!root.isConnected)return;
 root.innerHTML='<section class="card"><div class="card-header"><div class="card-title">📍 Meus endereços</div></div><div class="card-body"><p>Salve seus locais de entrega para não precisar digitar tudo novamente. Você pode escolher um endereço principal.</p><button class="btn btn-accent" id="new-address">＋ Adicionar endereço</button><div class="saved-address-list">'+(rows.map(a=>'<article class="shop-order"><strong>'+esc(a.label)+'</strong>'+(a.is_default?' <span class="status-badge">Principal</span>':'')+'<p>'+esc(summary(a))+'</p><p>'+esc(a.recipient)+' · '+esc(a.phone)+'</p><div class="shop-actions"><button class="btn btn-outline btn-sm" data-edit-address="'+a.id+'">Editar</button>'+(a.is_default?'':'<button class="btn btn-outline btn-sm" data-main-address="'+a.id+'">Definir principal</button>')+'<button class="btn btn-danger btn-sm" data-remove-address="'+a.id+'">Excluir</button></div></article>').join('')||'<p>Nenhum endereço salvo.</p>')+'</div></div></section>';
 const refresh=()=>render(root);
 root.querySelector('#new-address').onclick=()=>editAddress({},refresh).catch(e=>toast(e.message,'error'));
 root.querySelectorAll('[data-edit-address]').forEach(b=>b.onclick=()=>editAddress(rows.find(a=>a.id===Number(b.dataset.editAddress)),refresh).catch(e=>toast(e.message,'error')));
 for(const [attr,method,suffix] of [['mainAddress','PUT','/default'],['removeAddress','DELETE','']]){
  root.querySelectorAll(attr==='mainAddress'?'[data-main-address]':'[data-remove-address]').forEach(b=>b.onclick=async()=>{if(method==='DELETE'&&!window.confirm('Excluir este endereço salvo? Seus pedidos anteriores serão preservados.'))return;b.disabled=true;try{await api(base+'/'+b.dataset[attr]+suffix,{method});await refresh()}catch(e){toast(e.message,'error');b.disabled=false}});
 }
}
