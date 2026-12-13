const safeText=(el,v)=>{if(el)el.textContent=v};
const get=async(body)=>{const r=await fetch(body?'/api/public/region':'/api/public/region?visit=1',{cache:'no-store',...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});if(!r.ok)throw Error('Localização temporariamente indisponível');return r.json()};
const states='AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' ');
export function regionMarkup(){return '<section id="store-region" class="store-city-only" aria-label="Sua cidade"><button class="store-city-badge" type="button" data-region-toggle aria-expanded="false" aria-label="Sua cidade. Toque para corrigir a localização"><svg aria-hidden="true" viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/></svg><strong data-region-city aria-live="polite">Identificando cidade…</strong></button><div data-region-options hidden><p data-region-status role="status"></p><button type="button" class="store-region-change" data-region-locate>Usar minha localização</button><details data-region-manual><summary>Informar outra cidade</summary><form data-region-form><label>Cidade<input name="city" required maxlength="100" placeholder="Nome da cidade"></label><label>Estado<select name="state" required><option value="">UF</option>'+states.map(s=>'<option value="'+s+'">'+s+'</option>').join('')+'</select></label><button type="submit" class="store-region-change">Consultar</button></form></details></div></section>'}

export function mountRegion(root,{geo=globalThis.navigator?.geolocation,lookup=get}={}){
 const box=root.querySelector('#store-region');if(!box)return;
 const city=box.querySelector('[data-region-city]'),status=box.querySelector('[data-region-status]'),button=box.querySelector('[data-region-locate]'),form=box.querySelector('[data-region-form]'),toggle=box.querySelector('[data-region-toggle]'),options=box.querySelector('[data-region-options]');
 const open=v=>{options.hidden=!v;toggle.setAttribute('aria-expanded',String(v))};toggle.onclick=()=>open(options.hidden);
 let epoch=0,shown=null,working=false,visitId=null;
 const show=d=>{
  if(!box.isConnected)return;shown=d;
  safeText(city,d.city||'Cidade não identificada');
  toggle.title=d.source==='network'&&d.city?'Cidade aproximada pela conexão. Toque para corrigir.':d.source==='manual'?'Cidade informada. Toque para corrigir.':'Sua cidade. Toque para corrigir.';
  box.dataset.coverage=d.available===true?'yes':d.available===false?'no':'unknown';
  const prefix=d.source==='network'?'Pela sua conexão, ':d.source==='manual'?'Para a cidade informada, ':'';
  safeText(status,d.available===true?prefix+'atendemos esta região!':d.available===false?prefix+'no momento não atendemos esta região. Você ainda pode acompanhar pedidos ou solicitar uma entrega na região atendida.':'Não foi possível confirmar sua cidade. Use a localização ou informe a cidade manualmente.');
  // Visiting from another city does not imply the delivery address is outside the service area.
 };
 const fallback=()=>{if(shown){show(shown);if(shown.source==='network')status.textContent+=' Confirme a cidade se necessário.';}else show({available:null,source:'unknown'});};
 async function locate(){
  if(working)return;const stamp=++epoch;
  if(!geo){fallback();return}
  working=true;button.disabled=true;safeText(status,'Verificando a cidade pelo navegador…');
  try{
   const p=await new Promise((resolve,reject)=>geo.getCurrentPosition(resolve,reject,{enableHighAccuracy:false,maximumAge:60000,timeout:10000}));
   // Only city-level lookup. No continuous tracking, and no precise GPS in query strings.
   const d=await lookup({source:'browser',visit_id:visitId,lat:Number(p.coords.latitude.toFixed(3)),lng:Number(p.coords.longitude.toFixed(3))});
   if(stamp===epoch){if(d.city)show(d);else fallback();}
  }catch{if(stamp===epoch)fallback();}
  finally{working=false;button.disabled=false;}
 }
 button.onclick=()=>void locate();
 form.onsubmit=async e=>{e.preventDefault();const stamp=++epoch;try{const d=await lookup({source:'manual',city:form.elements.city.value,state:form.elements.state.value});if(stamp===epoch){show(d);box.querySelector('[data-region-manual]').open=false;open(false)}}catch{if(stamp===epoch)fallback()}};
 // Show network estimate immediately when possible, then request permission once.
 const initial=epoch;void lookup().then(d=>{if(initial===epoch){visitId=d.visit_id||null;show(d);void locate()}}).catch(()=>{if(initial===epoch)void locate()});
}
