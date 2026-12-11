/* Read and update vector feature names without redrawing streets. */
(function(){
 let cache=null,pending=null,last=0;
 const listeners=new Set();
 async function load(force=false){
  if(pending)return pending;
  if(!force&&cache&&Date.now()-last<30000)return cache;
  pending=fetch('/api/maps/street-names',{cache:'no-store'}).then(r=>{if(!r.ok)throw Error('Nomes indisponíveis');return r.json()}).then(d=>{
   if(!Array.isArray(d.names))throw Error('Nomes inválidos');
   const next=new Map(d.names.map(x=>[String(x.source_id),x]));
   const changed=JSON.stringify([...next])!==JSON.stringify([...(cache||new Map())]);cache=next;last=Date.now();
   if(changed)for(const fn of listeners)try{fn()}catch(e){}
   return cache;
  }).finally(()=>{pending=null});
  return pending;
 }
 const originals=new WeakMap();
 window.crjStreetNames={load,get:id=>cache?.get(String(id)),all:()=>[...(cache||new Map()).values()]};
 window.crjApplyStreetNameRules=function(layer){
  if(!layer?.labelRules||layer.__crjNames)return;
  layer.__crjNames=true;
  for(const rule of layer.labelRules){
   if(rule.dataLayer!=='roads')continue;
   const filter=rule.filter;
   rule.filter=(z,f)=>{
    if(f?.props&&f.id!=null){
     if(!originals.has(f))originals.set(f,{name:f.props.name,pt:f.props['name:pt']});
     const original=originals.get(f),override=cache?.get(String(f.id));
     if(override){f.props.name=override.name;f.props['name:pt']=override.name}
     else {if(original.name===undefined)delete f.props.name;else f.props.name=original.name;if(original.pt===undefined)delete f.props['name:pt'];else f.props['name:pt']=original.pt;}
    }
    return !filter||filter(z,f);
   };
  }
  layer.clearLayout?.();
 };
 window.crjBindStreetNames=function(map,getLayer){
  let disposed=false;
  const redraw=()=>{const l=getLayer();if(l){l.clearLayout?.();l.rerenderTiles?.()}};
  listeners.add(redraw);
  const refresh=()=>load(true).catch(()=>{});
  const timer=setInterval(()=>{if(!map.getContainer().isConnected){dispose();return}load().catch(()=>{})},35000);
  window.addEventListener('crj-street-names-changed',refresh);
  function dispose(){if(disposed)return;disposed=true;listeners.delete(redraw);clearInterval(timer);window.removeEventListener('crj-street-names-changed',refresh)}
  map.once('unload',dispose);load().catch(()=>{});
 };
 // The renderer caches vector geometry in source tile pixel coordinates.
 // Convert the hit geometry back to geographic coordinates using the same tile math.
 window.crjPickBaseStreet=function(map,latlng,layer){
  if(!layer?.queryTileFeaturesDebug)return [];
  const z=Math.max(0,Math.min(Math.round(map.getZoom())-1,15));
  const scale=2**z,px=map.project(latlng,z),tx=Math.floor(px.x/256),ty=Math.floor(px.y/256);
  const hits=layer.queryTileFeaturesDebug(latlng.lng,latlng.lat,16);
  const chosen=new Map();
  const dist=(p,a,b)=>{const dx=b.x-a.x,dy=b.y-a.y,t=Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/(dx*dx+dy*dy||1)));return Math.hypot(p.x-a.x-t*dx,p.y-a.y-t*dy)};
  const clicked=map.latLngToContainerPoint(latlng);
  for(const list of hits.values())for(const hit of list){
   const f=hit.feature;if(hit.layerName!=='roads'||f.geomType!==2||f.id==null||!Number.isSafeInteger(Number(f.id)))continue;
   const kind=f.props.kind,detail=f.props.kind_detail;
   if(!['major_road','minor_road','highway','path','other'].includes(kind)||['steps','rail','railway','ferry'].includes(detail))continue;
   const lines=f.geom.map(line=>line.map(p=>map.unproject(L.point(tx*256+p.x/2,ty*256+p.y/2),z))).filter(line=>line.length>=2);
   let best=Infinity,bestLine=null;
   for(const line of lines){const pp=line.map(p=>map.latLngToContainerPoint(p));for(let i=1;i<pp.length;i++){const d=dist(clicked,pp[i-1],pp[i]);if(d<best){best=d;bestLine=line}}}
   if(!bestLine||best>24)continue;
   const id=String(f.id),original=originals.get(f),oldName=original?(original.pt||original.name||''):(f.props['name:pt']||f.props.name||'');
   const override=cache?.get(id);
   const item={source_id:id,name:override?.name||oldName,original_name:override?.original_name??oldName,revision:override?.revision||0,detail,lines,distance:best};
   if(!chosen.has(id)||chosen.get(id).distance>best)chosen.set(id,item);
  }
  return [...chosen.values()].sort((a,b)=>a.distance-b.distance).slice(0,8);
 };
})();
