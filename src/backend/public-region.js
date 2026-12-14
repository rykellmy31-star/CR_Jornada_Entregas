import {recordAccess,refineAccess} from './storefront-accesses.js';
import {reverseCity} from './maps.js';
const norm=v=>String(v||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase().replace(/\s+/g,' ');
const clean=v=>String(v||'').trim().slice(0,100);
const UF={acre:'AC',alagoas:'AL',amapa:'AP',amazonas:'AM',bahia:'BA',ceara:'CE','distrito federal':'DF','espirito santo':'ES',goias:'GO',maranhao:'MA','mato grosso':'MT','mato grosso do sul':'MS','minas gerais':'MG',para:'PA',paraiba:'PB',parana:'PR',pernambuco:'PE',piaui:'PI','rio de janeiro':'RJ','rio grande do norte':'RN','rio grande do sul':'RS',rondonia:'RO',roraima:'RR','santa catarina':'SC','sao paulo':'SP',sergipe:'SE',tocantins:'TO'};
export function serviceCities(env={}){
 let list;try{list=JSON.parse(env.SERVICE_CITIES||'null')}catch{}
 if(!Array.isArray(list)||!list.length)list=[{city:'Itanhém',state:'BA'}];
 const valid=list.map(x=>({city:clean(x?.city),state:stateCode(x?.state)})).filter(x=>x.city&&Object.values(UF).includes(x.state));
 return valid.length?valid:[{city:'Itanhém',state:'BA'}];
}
function stateCode(v){const s=clean(v);return UF[norm(s)]||s.replace(/^BR-/i,'').toUpperCase();}
export function assessRegion(location,env={}){
 const areas=serviceCities(env),city=clean(location?.city),state=stateCode(location?.state),country=clean(location?.country).toUpperCase(),source=location?.source||'unknown';
 const known=!!city&&(country==='BR'?Object.values(UF).includes(state):!!country);
 const found=known&&country==='BR'?areas.find(a=>norm(a.city)===norm(city)&&a.state===state):null;
 return {city:found?.city||city||null,state:state||null,country:country||null,source,available:known?!!found:null,areas};
}
const json=(x,status=200)=>new Response(JSON.stringify(x),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store, max-age=0'}});
export async function publicRegion(request,env={}){
 if(request.method==='GET'){
  const cf=request.cf||{};
  const region=assessRegion({city:cf.city,state:cf.regionCode||cf.region,country:cf.country,source:'network'},env);let visit_id=null;if(new URL(request.url).searchParams.get('visit')==='1')try{visit_id=await recordAccess(env.DB,request,region,new URL(request.url).searchParams.get('page')==='preregistration'?'preregistration':'storefront')}catch{}return json({...region,visit_id});
 }
 if(request.method!=='POST')return json({error:'Método não permitido.'},405);
 if(Number(request.headers.get('Content-Length')||0)>1024)return json({error:'Solicitação inválida.'},413);
 let b;try{const raw=await request.text();if(raw.length>1024)return json({error:'Solicitação inválida.'},413);b=JSON.parse(raw)}catch{return json({error:'Solicitação inválida.'},400)}
 if(!b||typeof b!=='object')return json({error:'Solicitação inválida.'},400);
 if(b.source==='manual')return json(assessRegion({city:b.city,state:b.state,country:'BR',source:'manual'},env));
 if(b.source!=='browser'||![b.lat,b.lng].every(Number.isFinite)||Math.abs(b.lat)>90||Math.abs(b.lng)>180)return json({error:'Localização inválida.'},400);
 const loc=await reverseCity(b.lat,b.lng);
 const region=assessRegion(loc?{...loc,source:'browser'}:{source:'unknown'},env);if(request.headers.get('Sec-GPC')!=='1'&&request.headers.get('DNT')!=='1')try{await refineAccess(env.DB,b.visit_id,region)}catch{}return json(region);
}
