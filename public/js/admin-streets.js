import {api,toast,downloadText} from './core.js';
let activeCleanup;
export function mountStreetEditor(root){
 activeCleanup?.();
 const el=root.querySelector('#cr-street-editor');
 if(!el||!window.L)return;
 el.innerHTML='<div class="cr-street-toolbar"><button class="btn btn-accent" data-act="new">＋ Nova rua</button><button class="btn btn-outline" data-act="correct">✎ Desenhar correção</button><button class="btn btn-outline" data-act="reload">Atualizar</button><button class="btn btn-outline" data-act="export">Exportar GeoJSON</button></div><p class="form-hint">Toque diretamente em qualquer rua do mapa para editar ou adicionar seu nome. Para desenhar uma rua que ainda não existe, use Nova rua. O mapa original permanece preservado.</p><div class="cr-street-map" aria-label="Editor de ruas"></div><div class="cr-street-form" hidden><div class="form-grid"><label>Nome da rua<input class="form-control" data-name maxlength="150" placeholder="Ex.: Rua das Flores"></label><label data-old-wrap>Nome anterior<input class="form-control" data-old maxlength="150" placeholder="Sem nome, se não houver"></label></div><p data-hint class="form-hint"></p><div class="cr-street-toolbar"><button class="btn btn-outline" data-act="undo">Desfazer ponto</button><button class="btn btn-outline" data-act="clear">Redesenhar</button><button class="btn btn-accent" data-act="save">Salvar rua</button><button class="btn btn-outline" data-act="cancel">Cancelar</button><button class="btn btn-outline" data-act="delete" hidden>Excluir correção</button></div></div><p data-status class="form-hint" role="status"></p><input class="form-control" data-search placeholder="Buscar nas ruas cadastradas"><div data-list class="cr-street-list"></div>';
 const q=s=>el.querySelector(s),map=L.map(q('.cr-street-map'),{maxZoom:19}).setView([-17.1653,-40.3306],16);
 window.crjAddBasemap(map,{streetEditor:true});
 const existing=L.layerGroup().addTo(map),draft=L.layerGroup().addTo(map),selectedBase=L.layerGroup().addTo(map);
 let features=[],current=null,points=[],busy=false,disposed=false,loadSeq=0;
 const setStatus=s=>q('[data-status]').textContent=s;
 const form=q('.cr-street-form'),name=q('[data-name]'),old=q('[data-old]');
 const buttons=[...el.querySelectorAll('button[data-act]')];
 function lock(value){busy=value;buttons.forEach(b=>b.disabled=value)}
 function redraw(){draft.clearLayers();if(!current)return;const coords=points.map(p=>[p[1],p[0]]);
 if(coords.length>1)L.polyline(coords,{color:'#2563eb',weight:6,dashArray:'8 5',interactive:false}).addTo(draft);
 coords.forEach((p,i)=>{const m=L.marker(p,{draggable:!busy,icon:L.divIcon({className:'cr-street-vertex',html:'<span></span>',iconSize:[20,20],iconAnchor:[10,10]})}).addTo(draft);m.on('dragend',()=>{const a=m.getLatLng();points[i]=[a.lng,a.lat];redraw()});});
 q('[data-hint]').textContent=points.length+' ponto(s). Toque no mapa para adicionar; arraste os pontos para ajustar o traçado.';
 }
 function select(f,focus=true){if(busy)return;current=f?{id:f.id,revision:f.properties.revision,kind:f.properties.kind}:{kind:'new'};points=f?f.geometry.coordinates.map(p=>p.slice()):[];name.value=f?.properties.name||'';old.value=f?.properties.original_name||'';form.hidden=false;q('[data-old-wrap]').hidden=current.kind!=='correction';q('[data-act=delete]').hidden=!current.id;redraw();if(f&&focus)map.fitBounds(L.latLngBounds(points.map(p=>[p[1],p[0]])),{maxZoom:18,padding:[35,35]});}
 function cancel(){selectedBase.clearLayers();map.closePopup();current=null;points=[];draft.clearLayers();form.hidden=true;}
 function drawExisting(){existing.clearLayers();features.forEach(f=>{const p=f.properties;const l=L.geoJSON(f,{style:{color:p.kind==='new'?'#0f766e':'#d97706',weight:6,opacity:.9}}).addTo(existing);l.on('click',e=>{L.DomEvent.stopPropagation(e);select(f)});const tip=document.createElement('span');tip.textContent=p.name;l.bindTooltip(tip);});}
 function list(){const term=q('[data-search]').value.trim().toLocaleLowerCase('pt-BR');const box=q('[data-list]');box.replaceChildren();const matches=features.filter(f=>(f.properties.name+' '+f.properties.original_name).toLocaleLowerCase('pt-BR').includes(term));if(!matches.length){box.textContent='Nenhuma rua cadastrada nesta busca.';return;}matches.forEach(f=>{const b=document.createElement('button');b.type='button';b.className='btn btn-outline cr-street-row';b.textContent=f.properties.name+' · '+(f.properties.kind==='new'?'Nova rua':'Correção');b.onclick=()=>select(f);box.append(b);});}
 async function load(){const id=++loadSeq;const data=await api('/api/admin/map-streets');if(disposed||id!==loadSeq)return;features=data.features||[];drawExisting();list();setStatus(features.length+' ruas/correções próprias ativas.');window.crjStreetNames.load().then(()=>{if(!disposed&&window.crjStreetNames.legacy().length)setStatus(features.length+' ruas/correções próprias. Edições antigas sem localização foram preservadas para revisão: toque na rua correta para reaplicar o nome.');}).catch(()=>{});}
 async function pick(e){
  if(busy||current)return;
  if(map.getZoom()<16){toast('Aproxime o mapa para selecionar uma rua.','error');return;}
  if(!map.__crjLocalLayer){toast('Aguarde o mapa próprio carregar.','error');return;}
  try{await window.crjStreetNames.load()}catch(e){toast('Não foi possível consultar os nomes.','error');return}
  if(disposed||current)return;
  const hits=window.crjPickBaseStreet(map,e.latlng,map.__crjLocalLayer);
  if(!hits.length){toast('Nenhuma rua localizada nesse ponto. Toque no traçado da rua.','error');return;}
  const box=document.createElement('div');box.className='cr-street-popup';
  const title=document.createElement('strong');title.textContent=hits.length===1?'Nome da rua':'Selecione a rua';box.append(title);
  function edit(item){
   selectedBase.clearLayers();item.lines.forEach(line=>L.polyline(line,{color:'#2563eb',weight:7,interactive:false}).addTo(selectedBase));box.replaceChildren();
   const t=document.createElement('strong');t.textContent=item.name?'Editar nome da rua':'Adicionar nome à rua';box.append(t);
   const label=document.createElement('label');label.textContent='Nome';const input=document.createElement('input');input.className='form-control';input.maxLength=150;input.placeholder='Digite o nome correto';input.value=item.name;label.append(input);box.append(label);if(item.legacy_name&&item.legacy_name!==item.name){const note=document.createElement('p');note.className='form-hint';note.textContent='Nome anterior de edição sem localização: '+item.legacy_name+'. Confirme apenas se for correto neste trecho.';box.append(note);const use=document.createElement('button');use.className='btn btn-outline btn-sm';use.textContent='Usar nome da edição anterior';use.onclick=()=>{input.value=item.legacy_name};box.append(use);}
   const row=document.createElement('div');row.className='cr-street-toolbar';box.append(row);
   function action(text,fn){const b=document.createElement('button');b.type='button';b.className='btn btn-outline btn-sm';b.textContent=text;b.onclick=fn;row.append(b);return b;}
   const save=action('Salvar nome',async()=>{const name=input.value.trim();if(!name){toast('Informe o nome da rua.','error');return}await persist({source_id:item.source_id,scope:item.scope,coordinates:item.coordinates,name,original_name:item.original_name,revision:item.revision});});save.className='btn btn-accent btn-sm';
   if(item.revision)action('Restaurar original',()=>persist({source_id:item.source_id,scope:item.scope,revision:item.revision,reset:true}));
   action('Cancelar',()=>map.closePopup());
   async function persist(body){if(busy)return;busy=true;row.querySelectorAll('button').forEach(b=>b.disabled=true);try{await api('/api/admin/map-street-names',{method:'PUT',body});await window.crjStreetNames.load(true);window.dispatchEvent(new Event('crj-street-names-changed'));map.closePopup();toast(body.reset?'Nome original restaurado.':'Nome salvo no mapa.');await load();}catch(e){toast(e.message,'error')}finally{busy=false;row.querySelectorAll('button').forEach(b=>b.disabled=false)}}
  }
  if(hits.length===1||hits[1].distance-hits[0].distance>7)edit(hits[0]);else hits.forEach(item=>{const b=document.createElement('button');b.type='button';b.className='btn btn-outline btn-sm';b.textContent=(item.name||'Rua sem nome')+' · '+(item.detail||'trecho');b.onclick=()=>edit(item);box.append(b);});
  L.popup({maxWidth:300,closeButton:true}).setLatLng(e.latlng).setContent(box).openOn(map);
 }
 map.on('popupclose',()=>selectedBase.clearLayers());
 map.on('click',e=>{if(!current){pick(e);return;}if(busy)return;if(points.length>=250){toast('Limite de 250 pontos.','error');return;}points.push([e.latlng.lng,e.latlng.lat]);redraw()});
 q('[data-search]').oninput=list;
 q('[data-act=new]').onclick=()=>{select(null);current.kind='new';q('[data-old-wrap]').hidden=true;name.focus()};
 q('[data-act=correct]').onclick=()=>{select(null);current.kind='correction';q('[data-old-wrap]').hidden=false;old.focus()};
 q('[data-act=undo]').onclick=()=>{points.pop();redraw()};
 q('[data-act=clear]').onclick=()=>{points=[];redraw()};
 q('[data-act=cancel]').onclick=cancel;
 q('[data-act=reload]').onclick=()=>load().catch(e=>toast(e.message,'error'));
 q('[data-act=export]').onclick=async()=>{try{const data=await api('/api/admin/map-streets');const names=await api('/api/admin/map-street-names');data.street_names=names.names;data.legacy_street_names=names.legacy||[];downloadText('cr-jornada-ruas.geojson',JSON.stringify(data,null,2),'application/geo+json');}catch(e){toast(e.message,'error')}};
 q('[data-act=save]').onclick=async()=>{if(!current||busy)return;lock(true);try{const body={name:name.value,original_name:old.value,kind:current.kind,coordinates:points,revision:current.revision};await api('/api/admin/map-streets'+(current.id?'/'+current.id:''),{method:current.id?'PUT':'POST',body});cancel();window.dispatchEvent(new Event('crj-streets-changed'));await load();toast('Rua salva e disponibilizada no mapa.');}catch(e){toast(e.message,'error')}finally{lock(false)}};
 q('[data-act=delete]').onclick=async()=>{if(!current?.id||busy||!confirm('Excluir esta correção? O mapa original será mantido.'))return;lock(true);try{await api('/api/admin/map-streets/'+current.id,{method:'DELETE',body:{revision:current.revision}});cancel();window.dispatchEvent(new Event('crj-streets-changed'));await load();toast('Correção excluída.');}catch(e){toast(e.message,'error')}finally{lock(false)}};
 const observer=new MutationObserver(()=>{if(!el.isConnected)cleanup()});observer.observe(document.body,{childList:true,subtree:true});
 function cleanup(){if(disposed)return;disposed=true;observer.disconnect();map.remove()}
 activeCleanup=cleanup;
 setTimeout(()=>{if(!disposed)map.invalidateSize()},200);
 load().catch(e=>setStatus(e.message));
}
