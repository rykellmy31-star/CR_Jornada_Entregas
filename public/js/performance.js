// Load a feature only when needed; share in-flight imports and retry failed loads.
export function lazyFeature(loader,prepare=()=>Promise.resolve()){
 let module,pending;
 const preload=()=>{
  if(module)return Promise.resolve(module);
  if(!pending)pending=Promise.resolve().then(loader).then(m=>{module=m;return m}).catch(e=>{pending=null;throw e});
  return pending;
 };
 return {preload,isBusy:()=>module?.isBusy?.()??false,async render(root,options){
  const [m]=await Promise.all([preload(),prepare(options)]);
  if(root.isConnected!==false)return m.render(root,options);
 },async call(name,...args){const m=await preload();return m[name](...args)}};
}
const scripts=new Map();
function script(src){
 if(scripts.has(src))return scripts.get(src);
 const p=new Promise((resolve,reject)=>{
  const node=document.createElement('script');node.src=src;node.async=false;
  node.onload=()=>resolve();node.onerror=()=>{node.remove();scripts.delete(src);reject(Error('Não foi possível carregar um recurso. Tente novamente.'))};
  document.head.appendChild(node);
 });
 scripts.set(src,p);return p;
}
let maps,qr;
export function ensureMaps(){
 if(!maps)maps=(async()=>{
  // Leaflet must execute before the regional renderer and map overlays.
  await script('/vendor/leaflet/leaflet.js');
  await script('/vendor/regional-map/renderer.js?v=2.4.68');
  await Promise.all([script('/js/street-overlay.js?v=2.4.68'),script('/js/street-names.js?v=2.4.68')]);
  await script('/js/regional-basemap.js?v=2.4.68');
  if(!window.L||!window.crjAddBasemap)throw Error('Mapa indisponível. Tente novamente.');
 })().catch(e=>{maps=null;throw e});
 return maps;
}
export function ensureQr(){
 if(!qr)qr=script('/vendor/qrcode/qrcode.js').then(()=>script('/vendor/qrcode/qrcode_UTF8.js')).catch(e=>{qr=null;throw e});
 return qr;
}
export const pollingInterval=role=>['courier','private_client'].includes(role)?4000:8000;
export const guestTrackingInterval=active=>active?4000:6000;
// A slow request may never overlap the next tick.
export function singleFlight(fn){
 let pending=null;
 return (...args)=>{
  if(pending)return pending;
  pending=Promise.resolve().then(()=>fn(...args)).finally(()=>{pending=null});
  return pending;
 };
}

// History remains available when new purchases are disabled.
export const shoppingNavLabel=status=>status?.enabled===true?'Modo Compra':status?.has_orders===true?'Minhas compras':null;
