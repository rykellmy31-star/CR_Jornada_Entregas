/* Own streets are vector features in the same native renderer as the original roads. */
(function(){
 let cached=[],pending=null,last=0,signature='';
 const listeners=new Set();
 window.crjLoadStreetEdits=(force=false)=>data(force);
 function prepare(f){
  if(f.geometry?.type!=='LineString'||!Array.isArray(f.geometry.coordinates)||f.geometry.coordinates.length<2)return null;
  const coords=f.geometry.coordinates,latlngs=coords.map(p=>L.latLng(p[1],p[0]));
  return {id:-Number(f.id),name:String(f.properties?.name||''),latlngs,bounds:L.latLngBounds(latlngs)};
 }
 async function data(force=false){
  if(pending)return pending;
  if(!force&&last&&Date.now()-last<30000)return cached;
  pending=fetch('/api/maps/street-edits',{cache:'no-store'}).then(r=>{if(!r.ok)throw Error('Street edits unavailable');return r.json()}).then(d=>{
   if(d.type!=='FeatureCollection'||!Array.isArray(d.features))throw Error('Invalid streets');
   const next=JSON.stringify(d.features);last=Date.now();
   if(next!==signature){cached=d.features.map(prepare).filter(Boolean);signature=next;for(const fn of listeners)try{fn()}catch(e){}}
   return cached;
  }).finally(()=>{pending=null});
  return pending;
 }
 // Clip lines to each source tile, including a small buffer for joined strokes.
 function clipLine(points,min,max,Point){
  const lines=[];let current=null;
  for(let i=1;i<points.length;i++){
   const a=points[i-1],b=points[i],dx=b.x-a.x,dy=b.y-a.y;
   let lo=0,hi=1,ok=true;
   for(const [p,q] of [[-dx,a.x-min],[dx,max-a.x],[-dy,a.y-min],[dy,max-a.y]]){
    if(p===0){if(q<0){ok=false;break}}
    else {const t=q/p;if(p<0)lo=Math.max(lo,t);else hi=Math.min(hi,t);if(lo>hi){ok=false;break}}
   }
   if(!ok){current=null;continue}
   const start=new Point(a.x+lo*dx,a.y+lo*dy),end=new Point(a.x+hi*dx,a.y+hi*dy);
   if(Math.hypot(end.x-start.x,end.y-start.y)<1e-6)continue;
   const prev=current?.[current.length-1];
   if(!prev||Math.hypot(prev.x-start.x,prev.y-start.y)>1e-6){current=[start];lines.push(current)}
   current.push(end);
   if(hi<1)current=null;
  }
  return lines;
 }
 function augment(tile,map){
  if(!tile?.data||tile.z<14||!cached.length)return tile;
  const size=tile.dim/tile.scale,buffer=16,Point=tile.origin.constructor;
  const nw=map.unproject(L.point(tile.origin.x-buffer*tile.scale,tile.origin.y-buffer*tile.scale),tile.z);
  const se=map.unproject(L.point(tile.origin.x+tile.dim+buffer*tile.scale,tile.origin.y+tile.dim+buffer*tile.scale),tile.z);
  const bounds=L.latLngBounds(nw,se),added=[];
  for(const street of cached){
   if(!bounds.intersects(street.bounds))continue;
   const pts=street.latlngs.map(p=>{const q=map.project(p,tile.z);return {x:(q.x-tile.origin.x)/tile.scale,y:(q.y-tile.origin.y)/tile.scale}});
   const geom=clipLine(pts,-buffer,size+buffer,Point);
   if(!geom.length)continue;
   const all=geom.flat();
   added.push({id:street.id,geomType:2,geom,numVertices:all.length,bbox:{minX:Math.min(...all.map(p=>p.x)),minY:Math.min(...all.map(p=>p.y)),maxX:Math.max(...all.map(p=>p.x)),maxY:Math.max(...all.map(p=>p.y))},props:{kind:'minor_road',kind_detail:'residential',sort_rank:400,min_zoom:13,name:street.name,'name:pt':street.name,crj_own:true}});
  }
  if(!added.length)return tile;
  // Never mutate the PMTiles cache or source geometry.
  const layers=new Map(tile.data);layers.set('roads',[...(layers.get('roads')||[]),...added]);
  return {...tile,data:layers};
 }
 window.crjInstallNativeStreets=function(layer,map){
  if(!layer?.views||layer.__crjOwnStreets)return;
  layer.__crjOwnStreets=true;
  for(const view of layer.views.values()){
   const original=view.getDisplayTile.bind(view);
   view.getDisplayTile=async coord=>augment(await original(coord),map);
  }
 };
 window.crjAttachStreetEdits=function(map){
  const fallbackGroup=L.layerGroup().addTo(map);let disposed=false;
  const isDark=()=>map.getContainer().closest('.cr-courier-map-shell')?.classList.contains('dark');
  function fallback(){
   fallbackGroup.clearLayers();
   if(map.__crjLocalLayer||map.getZoom()<14)return;
   const z=map.getZoom(),bounds=map.getBounds().pad(.2),dark=isDark();
   for(const street of cached){
    if(!bounds.intersects(street.bounds))continue;
    L.polyline(street.latlngs,{color:dark?'#54565a':'#fff',weight:Math.max(1,Math.min(12,8*1.6**(z-18))),opacity:1,interactive:false,lineCap:'round',lineJoin:'round'}).addTo(fallbackGroup);
    if(z<16)continue;
    const p=street.latlngs.map(x=>map.project(x,z));
    let a,b,max=0;
    for(let i=1;i<p.length;i++){const len=p[i].distanceTo(p[i-1]);if(len>max){max=len;a=p[i-1];b=p[i]}}
    if(!a||max<street.name.length*6)continue;
    let angle=Math.atan2(b.y-a.y,b.x-a.x)*180/Math.PI;if(angle>90)angle-=180;if(angle<-90)angle+=180;
    const span=document.createElement('span');span.textContent=street.name;span.style.transform='translate(-50%,-50%) rotate('+angle+'deg)';
    L.marker(map.unproject(a.add(b).divideBy(2),z),{interactive:false,keyboard:false,icon:L.divIcon({className:'cr-native-fallback-label',html:span,iconSize:[0,0]})}).addTo(fallbackGroup);
   }
  }
  function redraw(){const layer=map.__crjLocalLayer;if(layer){layer.clearLayout?.();layer.rerenderTiles?.()}fallback()}
  listeners.add(redraw);
  const change=()=>data(true).catch(()=>{}),move=()=>{fallback();data().catch(()=>{})};
  const timer=setInterval(()=>{if(!map.getContainer().isConnected){dispose();return}data().catch(()=>{})},35000);
  function dispose(){if(disposed)return;disposed=true;listeners.delete(redraw);clearInterval(timer);window.removeEventListener('crj-streets-changed',change);map.off('moveend zoomend crjbasemapchange',move)}
  map.on('moveend zoomend crjbasemapchange',move);map.once('unload',dispose);window.addEventListener('crj-streets-changed',change);move();
 };
})();
