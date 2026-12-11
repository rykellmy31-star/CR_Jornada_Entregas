/* Locally stored street edits: no third-party calls; shared refresh per page. */
(function(){
 let cached=null,pending=null,last=0;
 async function data(force=false){
  if(pending)return pending;
  if(!force&&cached&&Date.now()-last<30000)return cached;
  pending=fetch('/api/maps/street-edits',{cache:'no-store'}).then(r=>{if(!r.ok)throw Error('Street edits unavailable');return r.json()}).then(d=>{if(d.type!=='FeatureCollection'||!Array.isArray(d.features))throw Error('Invalid streets');cached=d;last=Date.now();return d}).finally(()=>{pending=null});
  return pending;
 }
 window.crjAttachStreetEdits=function(map){
  const L=window.L,group=L.layerGroup().addTo(map);let disposed=false,signature='',seq=0;
  function clear(){group.clearLayers();signature=''}
  async function refresh(force=false){
   if(disposed)return;
   if(!map.getContainer().isConnected){dispose();return}
   if(map.getZoom()<14){clear();return}
   const n=++seq;
   try{const d=await data(force);if(disposed||n!==seq||map.getZoom()<14)return;const visible=d.features.filter(f=>f.geometry?.type==='LineString'&&f.geometry.coordinates?.length>=2&&L.latLngBounds(f.geometry.coordinates.map(p=>[p[1],p[0]])).intersects(map.getBounds().pad(.3)));
    const key=JSON.stringify(visible.map(f=>[f.id,f.properties.revision]));if(key===signature)return;clear();signature=key;
    visible.forEach(f=>{const pts=f.geometry.coordinates.map(p=>[p[1],p[0]]),p=f.properties;L.polyline(pts,{color:'#64748b',weight:7,opacity:.9,interactive:false}).addTo(group);L.polyline(pts,{color:'#fff',weight:4,opacity:1,interactive:false}).addTo(group);
     const middle=pts[Math.floor(pts.length/2)];const span=document.createElement('span');span.textContent=p.name;span.title=p.kind==='correction'?'Correção CR Jornada':'Rua CR Jornada';
     L.marker(middle,{interactive:false,keyboard:false,icon:L.divIcon({className:'cr-overture-road-name cr-own-road-name',html:span,iconSize:[0,0],iconAnchor:[0,0]})}).addTo(group);
    });
   }catch(e){/* keep previous valid layer on temporary network failure */}
  }
  const change=()=>refresh(true),move=()=>refresh();
  const timer=setInterval(()=>refresh(),35000);
  const observer=new MutationObserver(()=>{if(!map.getContainer().isConnected)dispose()});observer.observe(document.body,{childList:true,subtree:true});
  function dispose(){if(disposed)return;disposed=true;clearInterval(timer);observer.disconnect();window.removeEventListener('crj-streets-changed',change);map.off('moveend zoomend',move);}
  map.on('moveend zoomend',move);map.once('unload',dispose);window.addEventListener('crj-streets-changed',change);refresh();
 };
})();
