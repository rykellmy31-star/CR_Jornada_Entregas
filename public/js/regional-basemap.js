/* Regional PMTiles snapshot, read in memory since Workers assets ignore Range headers. */
(function(){
 const path='/maps/itanhem-regiao.pmtiles?v=20261210';
 const attribution='<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">&copy; OpenStreetMap</a> · Protomaps · Mapa próprio 10/12/2026';
 let archivePromise, labelsPromise;
 function labels(){if(!labelsPromise)labelsPromise=Promise.all(['/maps/overture-labels.geojson?v=20261118','/maps/ibge-itanhem-labels.geojson?v=20240607'].map(url=>fetch(url).then(r=>{if(!r.ok)throw Error('Labels unavailable');return r.json()}).then(d=>{if(d.type!=='FeatureCollection'||!Array.isArray(d.features))throw Error('Invalid labels');return d.features}).catch(()=>[]))).then(parts=>({type:'FeatureCollection',features:parts.flat()}));return labelsPromise;}
 function archive(){
  if(!archivePromise)archivePromise=(async()=>{
   const lib=window.CRJRegionalMap;if(!lib||!lib.PMTiles||!lib.leafletLayer)throw Error('Regional renderer unavailable');
   const response=await fetch(path,{signal:typeof AbortSignal!=='undefined'&&AbortSignal.timeout?AbortSignal.timeout(20000):undefined});
   if(!response.ok)throw Error('Regional archive unavailable');
   const bytes=await response.arrayBuffer();
   if(bytes.byteLength<127||bytes.byteLength>26214400||new TextDecoder().decode(bytes.slice(0,7))!=='PMTiles')throw Error('Invalid archive');
   const source={getKey:()=>path,getBytes:async(offset,length)=>{
    if(!Number.isSafeInteger(offset)||!Number.isSafeInteger(length)||offset<0||length<0||offset>bytes.byteLength)throw Error('Invalid range');
    return {data:bytes.slice(offset,Math.min(offset+length,bytes.byteLength))};
   }};
   const p=new lib.PMTiles(source);const h=await p.getHeader();
   if(h.specVersion!==3||h.tileType!==1)throw Error('Unsupported map');
   return {p,h};
  })().catch(e=>{archivePromise=null;throw e});
  return archivePromise;
 }
 window.crjAddBasemap=function(map,options={}){
  const L=window.L;
  const fallback=L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'&copy; OpenStreetMap contributors'});
  let local=null,disposed=false,loading=false,broken=false,theme='',ticket=0,timer=null,observer=null,labelLayer=null,ready=false;
  const region=L.latLngBounds([-17.50,-40.65],[-16.80,-40.05]);
  const dark=()=>map.getContainer().closest('.cr-courier-map-shell')?.classList.contains('dark')?'dark':'light';
  const showFallback=()=>{if(!map.hasLayer(fallback))fallback.addTo(map)};
  function removeLabels(){if(labelLayer){map.removeLayer(labelLayer);labelLayer=null}}
  function refreshLabels(){
   if(disposed||!ready||!local||map.getZoom()<16){removeLabels();return}
   if(labelLayer)return;
   const id=ticket;
   labels().then(data=>{
    if(!data||disposed||!ready||ticket!==id||labelLayer||map.getZoom()<16)return;
    labelLayer=L.geoJSON(data,{pointToLayer:(feature,latlng)=>{
     const label=document.createElement('span');label.textContent=String(feature.properties?.name||'');
     const marker=L.marker(latlng,{interactive:false,keyboard:false,icon:L.divIcon({className:'cr-overture-road-name',html:label,iconSize:[0,0],iconAnchor:[0,0]})});return marker;
    },attribution:'<a href="https://overturemaps.org/" target="_blank" rel="noopener">Overture Maps Foundation</a> (ODbL) · <a href="https://www.ibge.gov.br/geociencias/organizacao-do-territorio/malhas-territoriais/28971-base-de-faces-de-logradouros-do-brasil.html" target="_blank" rel="noopener">IBGE Censo 2022</a>'}).addTo(map);
   });
  }
  function removeLocal(){map.__crjLocalLayer=null;ready=false;removeLabels();ticket++;clearTimeout(timer);if(local){map.removeLayer(local);local=null;}theme='';map.fire('crjbasemapchange');}
  function fail(){if(disposed)return;broken=true;removeLocal();showFallback()}
  function refresh(){
   if(disposed)return;
   const inside=map.getZoom()>=10&&region.contains(map.getBounds());
   if(!inside||broken){removeLocal();showFallback();return}
   const style=dark();
   if(local&&theme===style){refreshLabels();return;}
   if(loading)return;
   loading=true;
   archive().then(({p,h})=>{
    if(disposed||broken||map.getZoom()<10||!region.contains(map.getBounds()))return;
    const selected=dark();removeLocal();showFallback();
    const id=++ticket;
    const next=window.CRJRegionalMap.leafletLayer({url:p,flavor:selected,lang:'pt',maxZoom:19,maxDataZoom:h.maxZoom,attribution,className:'cr-regional-tiles'});
    window.crjApplyStreetNameRules?.(next,map);
    if(!options.streetEditor)window.crjInstallNativeStreets?.(next,map);
    local=next;map.__crjLocalLayer=next;theme=selected;map.fire('crjbasemapchange');
    next.on('tileerror',()=>{if(id===ticket)fail()});
    next.once('load',()=>{if(!disposed&&id===ticket){clearTimeout(timer);if(map.hasLayer(fallback))map.removeLayer(fallback);ready=true;refreshLabels()}});
    timer=setTimeout(()=>{if(id===ticket)fail()},15000);
    next.addTo(map);
   }).catch(fail).finally(()=>{loading=false});
  }
  showFallback();map.on('moveend zoomend resize',refresh);
  const shell=map.getContainer().closest('.cr-courier-map-shell');
  if(shell){observer=new MutationObserver(refresh);observer.observe(shell,{attributes:true,attributeFilter:['class']})}
  map.once('unload',()=>{disposed=true;ready=false;removeLabels();clearTimeout(timer);observer?.disconnect();map.off('moveend zoomend resize',refresh)});
  window.crjBindStreetNames?.(map,()=>local);
  refresh();if(!options.streetEditor)window.crjAttachStreetEdits?.(map);return fallback;
 };
})();