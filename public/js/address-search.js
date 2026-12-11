// Strict street/number matching. Nearby records are references, never exact addresses.
export const normalizeText=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
export function normalizeStreet(s){return normalizeText(s).replace(/^(r|av|avd|tv|trav|pc|pca|est|rod)\s+/,(_,x)=>({r:'rua',av:'avenida',avd:'avenida',tv:'travessa',trav:'travessa',pc:'praca',pca:'praca',est:'estrada',rod:'rodovia'}[x])+' ')}
export const normalizeNumber=s=>String(s||'').trim().toUpperCase().replace(/\s+/g,'').replace(/^0+(?=\d)/,'');
export function parseAddress(text){
 const parts=String(text||'').trim().split(/\s*,\s*|\s+-\s+/).filter(Boolean);
 let street=parts.shift()||'',number='',locality='';
 if(parts.length&&/^\d+[A-Za-z]?$/.test(parts[0].replace(/\s+/g,'')))number=parts.shift();
 else if(!parts.length){const m=street.match(/^(.*?\S)\s+(\d{1,6}\s*[A-Za-z]?)$/);if(m){street=m[1];number=m[2]}}
 locality=parts.join(' - ');
 return {street:street.trim(),number:normalizeNumber(number),locality};
}
function isSameStreet(a,b){return normalizeStreet(a)===normalizeStreet(b)}
function nice(s){return String(s||'').toLocaleLowerCase('pt-BR').replace(/(^|\s)(\p{L})/gu,(_,a,b)=>a+b.toLocaleUpperCase('pt-BR'))}
function metres(a,b){const dy=(a[0]-b[0])*111195,dx=(a[1]-b[1])*111195*Math.cos((a[0]+b[0])*Math.PI/360);return Math.hypot(dx,dy)}
function nearLine(lat,lng,coords){
 const sx=111195*Math.cos(lat*Math.PI/180),sy=111195;
 let best=Infinity;
 for(let i=1;i<coords.length;i++){const a=coords[i-1],b=coords[i],ax=(a[0]-lng)*sx,ay=(a[1]-lat)*sy,bx=(b[0]-lng)*sx,by=(b[1]-lat)*sy,dx=bx-ax,dy=by-ay,t=Math.max(0,Math.min(1,-(ax*dx+ay*dy)/(dx*dx+dy*dy||1)));best=Math.min(best,Math.hypot(ax+t*dx,ay+t*dy))}
 return best;
}
export function findLocalAddresses(query,dataset,corrections=[],edits=[]){
 let q=parseAddress(query);
 const groups=dataset?.groups||[];
 const raw=String(query||'').trim();
 if(!raw.includes(',')&&groups.some(g=>isSameStreet(g.street,raw)))q={street:raw,number:'',locality:''};
 const wanted=normalizeStreet(q.street),n=/^\d+$/.test(q.number)?Number(q.number):null,results=[];
 if(!wanted)return {query:q,results:[]};
 const scoped=corrections.filter(x=>x.scope&&Array.isArray(x.coordinates)&&x.coordinates.length>=2);
 for(const g of groups){
  if(!g.street||!Array.isArray(g.points))continue;
  if(q.locality&&normalizeText(q.locality)!=='itanhem'&&!normalizeText(g.locality).includes(normalizeText(q.locality)))continue;
  const relevant=scoped.filter(x=>isSameStreet(x.original_name,g.street)&&!isSameStreet(x.original_name,x.name));
  const same=isSameStreet(g.street,q.street);
  const relevantRenames=relevant.filter(x=>isSameStreet(x.name,q.street));
  if(!same&&!relevantRenames.length)continue;
  const pts=g.points.filter(p=>p.length>=3&&p.every(Number.isFinite)).filter(p=>{
   const hits=relevant.filter(x=>nearLine(p[1],p[2],x.coordinates)<=25);
   if(hits.length)return hits.every(x=>isSameStreet(x.name,q.street));
   return same;
  });
  if(!pts.length)continue;
  const street=same?nice(g.street):q.street,locality=nice(g.locality),base={street,city:'Itanhém',state:'BA',neighborhood:locality,source:'ibge_cnefe_2022'};
  const exact=n===null?[]:pts.filter(p=>p[0]===n);
  if(exact.length){
   const unique=[];
   for(const p of exact){if(unique.some(u=>metres([p[1],p[2]],[u[1],u[2]])<8))continue;unique.push(p)}
   for(const p of unique.slice(0,4))results.push({...base,lat:p[1],lng:p[2],house_number:q.number,requested_number:q.number,accuracy:'numero',requires_marker_confirmation:true,label:street+', '+q.number+' — '+locality+' (número cadastrado no IBGE)'});
   continue;
  }
  const nearby=n===null?[]:pts.filter(p=>Math.abs(p[0]-n)<=10).sort((a,b)=>(Math.abs(a[0]-n)-Math.abs(b[0]-n))||((a[0]%2!==n%2)-(b[0]%2!==n%2)));
  if(nearby.length){const p=nearby[0];results.push({...base,lat:p[1],lng:p[2],house_number:'',requested_number:q.number,reference_number:String(p[0]),accuracy:'aproximado',requires_marker_confirmation:true,label:street+' — '+locality+' (referência: nº '+p[0]+', confirme nº '+q.number+')'});continue}
  const p=pts[Math.floor(pts.length/2)];
  results.push({...base,lat:p[1],lng:p[2],house_number:'',requested_number:q.number,accuracy:'logradouro',requires_marker_confirmation:true,label:street+' — '+locality+(q.number?' (número não localizado)':' (selecione o imóvel)')});
 }
 // New/corrected streets without a corresponding numbered record: use the real trace only.
 for(const row of [...scoped,...edits.map(f=>({name:f.properties?.name,coordinates:f.geometry?.coordinates}))]){
  if(q.locality&&normalizeText(q.locality)!=='itanhem')continue;
  if(!isSameStreet(row.name,q.street)||!Array.isArray(row.coordinates)||row.coordinates.length<2)continue;
  const p=row.coordinates[Math.floor(row.coordinates.length/2)];
  if(!p||!p.every(Number.isFinite)||results.some(r=>nearLine(r.lat,r.lng,row.coordinates)<40))continue;
  results.push({street:row.name,city:'Itanhém',state:'BA',neighborhood:'',lat:p[1],lng:p[0],house_number:'',requested_number:q.number,source:'cr_jornada',accuracy:'logradouro',requires_marker_confirmation:true,label:row.name+' — mapa próprio (confirme o imóvel)'});
 }
 const priority={numero:0,aproximado:1,logradouro:2};
 return {query:q,results:results.sort((a,b)=>priority[a.accuracy]-priority[b.accuracy]).slice(0,12)};
}
export function filterExternalAddresses(results,query,city='Itanhém'){
 const q=typeof query==='string'?parseAddress(query):query;
 return (results||[]).filter(r=>r&&Number.isFinite(Number(r.lat))&&Number.isFinite(Number(r.lng))&&r.lat!==null&&r.lng!==null&&isSameStreet(r.street,q.street)&&normalizeText(r.city)===normalizeText(city)&&(!q.locality||normalizeText(q.locality)===normalizeText(city)||normalizeText(r.neighborhood).includes(normalizeText(q.locality))))
 .filter(r=>!q.number||!r.house_number||normalizeNumber(r.house_number)===q.number)
 .map(r=>{const exact=!!q.number&&normalizeNumber(r.house_number)===q.number&&r.accuracy==='numero';return {...r,house_number:exact?q.number:'',requested_number:q.number,accuracy:exact?'numero':'logradouro',requires_marker_confirmation:true,label:[r.street,exact?q.number:'',r.neighborhood,r.city].filter(Boolean).join(' — ')+(exact?' (confirme no mapa)':' (número não localizado)')}});
}
let indexPromise;
export async function searchLocalAddresses(query){
 if(!indexPromise)indexPromise=fetch('/maps/cnefe-itanhem.json?v=20240520').then(r=>{if(!r.ok)throw Error('Cadastro indisponível');return r.json()}).then(d=>{if(!Array.isArray(d.groups))throw Error('Cadastro inválido');return d}).catch(e=>{indexPromise=null;throw e});
 const [dataset,names,edits]=await Promise.all([indexPromise,fetch('/api/maps/street-names',{cache:'no-store'}).then(r=>r.ok?r.json():{names:[]}).catch(()=>({names:[]})),fetch('/api/maps/street-edits',{cache:'no-store'}).then(r=>r.ok?r.json():{features:[]}).catch(()=>({features:[]}))]);
 return findLocalAddresses(query,dataset,names.names||[],edits.features||[]);
}
