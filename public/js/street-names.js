/* Street name corrections scoped by actual vector line geometry. */
(function(){
 let cache=new Map(),legacy=new Map(),byId=new Map(),pending=null,last=0;
 const listeners=new Set();
 async function load(force=false){
  if(pending)return pending;
  if(!force&&last&&Date.now()-last<30000)return cache;
  pending=fetch('/api/maps/street-names',{cache:'no-store'}).then(r=>{if(!r.ok)throw Error('Nomes indisponíveis');return r.json()}).then(d=>{
   if(!Array.isArray(d.names))throw Error('Nomes inválidos');
   const next=new Map(d.names.filter(x=>x.scope).map(x=>[x.scope,x]));
   const changed=JSON.stringify([...next])!==JSON.stringify([...cache]);cache=next;last=Date.now();
   legacy=new Map((d.legacy||[]).map(x=>[String(x.source_id),x]));byId=new Map();
   for(const x of cache.values()){const k=String(x.source_id);if(!byId.has(k))byId.set(k,[]);byId.get(k).push(x)}
   if(changed)for(const fn of listeners)try{fn()}catch(e){}
   return cache;
  }).finally(()=>{pending=null});
  return pending;
 }
 function hash(s){let a=2166136261,b=0x9e3779b9;for(let i=0;i<s.length;i++){a=Math.imul(a^s.charCodeAt(i),16777619);b=Math.imul(b^s.charCodeAt(i),2246822519)}return (a>>>0).toString(16).padStart(8,'0')+(b>>>0).toString(16).padStart(8,'0')}
 function scopeOf(id,tile,line){const p=line.map(p=>Math.round(p.x*1024)+','+Math.round(p.y*1024));const a=p.join(';'),b=p.slice().reverse().join(';');return [id,tile.z,tile.x,tile.y,hash(a<b?a:b)].join(':')}
 function geo(map,tile,line,size){return line.map(p=>map.unproject(L.point(tile.x*256+p.x*256/size,tile.y*256+p.y*256/size),tile.z))}
 function distance(p,a,b){const dx=b.x-a.x,dy=b.y-a.y,t=Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/(dx*dx+dy*dy||1)));return Math.hypot(p.x-a.x-t*dx,p.y-a.y-t*dy)}
 function match(id,scope,coords,map){
  if(cache.has(scope))return cache.get(scope);
  // Only match a neighbouring tile's overlapping geometry, never an entire ID or name.
  const candidates=byId.get(String(id))||[];
  const p=coords.map(x=>map.project(x,19));
  const matches=[];
  for(const row of candidates){
   if(!Array.isArray(row.coordinates)||row.coordinates.length<2)continue;
   const q=row.coordinates.map(x=>map.project(L.latLng(x[1],x[0]),19));
   let total=0,covered=0;
   for(let i=1;i<p.length;i++){
    const a=p[i-1],b=p[i],len=a.distanceTo(b),steps=Math.max(1,Math.min(100,Math.ceil(len/10)));
    for(let j=0;j<steps;j++){const t=(j+.5)/steps,pt=L.point(a.x+(b.x-a.x)*t,a.y+(b.y-a.y)*t);total+=len/steps;if(q.slice(1).some((v,k)=>distance(pt,q[k],v)<12))covered+=len/steps}
   }
   if(total>0&&covered/total>=.85)matches.push(row);
  }
  return matches.length===1?matches[0]:null;
 }
 window.crjStreetNames={load,get:scope=>cache.get(scope),all:()=>[...cache.values()],legacy:()=>[...legacy.values()]};
 window.crjApplyStreetNameRules=function(layer,map){
  if(!layer?.views||layer.__crjNames)return;
  layer.__crjNames=true;
  for(const view of layer.views.values()){
   const original=view.getDisplayTile.bind(view);
   view.getDisplayTile=async coord=>{
    const tile=await original(coord);
    if(!cache.size||!tile?.data||tile.z<16)return tile;
    const roads=tile.data.get('roads');if(!roads)return tile;
    let changed=false;const result=[];
    for(const f of roads){
     if(f.geomType!==2||!byId.has(String(f.id))){result.push(f);continue}
     const scoped=f.geom.map(line=>({line,override:match(f.id,scopeOf(f.id,tile.dataTile,line),geo(map,tile.dataTile,line,view.tileCache.tileSize),map)}));
     if(!scoped.some(x=>x.override)){result.push(f);continue}
     changed=true;
     for(const {line,override} of scoped)result.push({...f,geom:[line],numVertices:line.length,props:override?{...f.props,name:override.name,'name:pt':override.name}:f.props});
    }
    if(!changed)return tile;
    const data=new Map(tile.data);data.set('roads',result);return {...tile,data};
   };
  }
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
 window.crjPickBaseStreet=function(map,latlng,layer){
  if(!layer?.queryTileFeaturesDebug||!layer.views)return [];
  const hits=layer.queryTileFeaturesDebug(latlng.lng,latlng.lat,28),chosen=new Map(),clicked=map.latLngToContainerPoint(latlng);
  for(const [key,list] of hits){
   const view=layer.views.get(key);if(!view)continue;
   const z=Math.max(0,Math.min(Math.round(map.getZoom())-view.levelDiff,view.maxDataLevel));
   const px=map.project(latlng,z),tile={z,x:Math.floor(px.x/256),y:Math.floor(px.y/256)};
   for(const hit of list){
    const f=hit.feature;if(hit.layerName!=='roads'||f.geomType!==2||f.id==null||!Number.isSafeInteger(Number(f.id))||Number(f.id)<0)continue;
    const kind=f.props.kind,detail=f.props.kind_detail;
    if(!['major_road','minor_road','highway','path','other'].includes(kind)||['steps','rail','railway','ferry'].includes(detail))continue;
    for(const line of f.geom){
     if(line.length<2)continue;
     const ll=geo(map,tile,line,view.tileCache.tileSize),pp=ll.map(p=>map.latLngToContainerPoint(p));let best=Infinity;
     for(let i=1;i<pp.length;i++)best=Math.min(best,distance(clicked,pp[i-1],pp[i]));
     if(best>24)continue;
     const id=String(f.id),scope=scopeOf(id,tile,line),override=match(id,scope,ll,map),oldName=f.props['name:pt']||f.props.name||'';
     const coordinates=override?.coordinates||ll.map(p=>[p.lng,p.lat]);
     const item={source_id:id,scope:override?.scope||scope,name:override?.name||oldName,original_name:override?.original_name??oldName,revision:override?.revision||0,legacy_name:!override?legacy.get(id)?.name:null,detail,lines:[ll],coordinates,distance:best};
     if(!chosen.has(item.scope)||chosen.get(item.scope).distance>best)chosen.set(item.scope,item);
    }
   }
  }
  return [...chosen.values()].sort((a,b)=>a.distance-b.distance).slice(0,8);
 };
})();
