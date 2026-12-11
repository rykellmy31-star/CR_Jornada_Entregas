import {normalizeStreet,normalizeText,normalizeNumber,parseAddress} from '../../public/js/address-search.js';
const schema="CREATE TABLE IF NOT EXISTS map_address_observations (id INTEGER PRIMARY KEY AUTOINCREMENT,delivery_id INTEGER NOT NULL,stage TEXT NOT NULL,courier_id INTEGER NOT NULL,street TEXT NOT NULL,street_key TEXT NOT NULL,number TEXT NOT NULL,locality TEXT NOT NULL,locality_key TEXT NOT NULL,lat REAL NOT NULL,lng REAL NOT NULL,accuracy REAL NOT NULL,deviation REAL NOT NULL,state TEXT NOT NULL DEFAULT 'PENDING',created_at TEXT NOT NULL DEFAULT (datetime('now')),UNIQUE(delivery_id,stage))";
const q=(db,s,...p)=>db.prepare(s).bind(...p);
const all=async(db,s,...p)=>(await q(db,s,...p).all()).results||[];
async function ensure(db){await db.prepare(schema).run();await db.prepare('CREATE INDEX IF NOT EXISTS idx_map_address_observations ON map_address_observations(street_key,number,locality_key,state)').run()}
const inRegion=(lat,lng)=>typeof lat==='number'&&typeof lng==='number'&&Number.isFinite(lat)&&Number.isFinite(lng)&&lat>=-17.50&&lat<=-16.80&&lng>=-40.65&&lng<=-40.05;
export function distance(a,b){const r=Math.PI/180,dy=(b.lat-a.lat)*r,dx=(b.lng-a.lng)*r,v=Math.sin(dy/2)**2+Math.cos(a.lat*r)*Math.cos(b.lat*r)*Math.sin(dx/2)**2;return 12742000*Math.asin(Math.sqrt(Math.min(1,v)))}
export function validObservation(p,now=Date.now()){return p?.confirmed===true&&inRegion(p.lat,p.lng)&&typeof p.accuracy==='number'&&p.accuracy>0&&p.accuracy<=20&&Number.isFinite(p.at)&&p.at<=now+5000&&now-p.at<=60000}
function identity(address,number,locality=''){
 const p=parseAddress(String(address||''));
 const street=p.street.trim(),n=normalizeNumber(number||p.number),area=String(locality||p.locality||'').trim();
 if(street.length<3||street.length>150||area.length>100||!/^\d{1,6}[A-Z]?$/.test(n)||!normalizeStreet(street))return null;
 return {street,number:n,locality:area,street_key:normalizeStreet(street),locality_key:normalizeText(area)==='itanhem'?'':normalizeText(area)};
}
export async function recordObservation(db,d,userId,stage,sample){
 if(!validObservation(sample)||!['pickup','dropoff'].includes(stage))return {saved:false};
 let addr,original;
 if(stage==='pickup'){
  original={lat:d.origin_lat,lng:d.origin_lng};
  const exists=await q(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='private_orders'").first();
  const p=exists?await q(db,'SELECT pickup_address FROM private_orders WHERE delivery_id=?',d.id).first():null;
  if(p){const raw=String(p.pickup_address||''),m=raw.match(/,\s*n[º°o]\s*(\d+[A-Za-z0-9 ]*)$/i);addr=m?identity(raw.slice(0,m.index),m[1]):null;}
  else{const p=await q(db,'SELECT street,address_number,neighborhood FROM pharmacies WHERE id=?',d.pharmacy_id).first();if(p)addr=identity(p.street,p.address_number,p.neighborhood)}
 }else{original={lat:d.dest_lat,lng:d.dest_lng};addr=identity(d.street,d.address_number,d.neighborhood)}
 if(!addr||!inRegion(original.lat,original.lng))return {saved:false};
 await ensure(db);
 const r=await q(db,'INSERT OR IGNORE INTO map_address_observations(delivery_id,stage,courier_id,street,street_key,number,locality,locality_key,lat,lng,accuracy,deviation) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',d.id,stage,userId,addr.street,addr.street_key,addr.number,addr.locality,addr.locality_key,Number(sample.lat.toFixed(6)),Number(sample.lng.toFixed(6)),sample.accuracy,Math.round(distance(original,sample))).run();
 return {saved:Number(r.meta?.changes||0)>0};
}
export function selectVerified(rows){
 const live=rows.filter(r=>r.state!=='REJECTED'),approved=live.filter(r=>r.state==='APPROVED').sort((a,b)=>b.id-a.id);
 if(approved.length)return approved[0];
 const eligible=live.filter(r=>r.deviation<=500&&r.accuracy<=20);
 for(const a of eligible){const peers=eligible.filter(b=>distance(a,b)<=25);if(!peers.some(b=>b.courier_id!==a.courier_id&&b.delivery_id!==a.delivery_id))continue;if(live.some(b=>distance(a,b)>40))continue;return peers.sort((a,b)=>a.accuracy-b.accuracy||b.id-a.id)[0]}
 return null;
}
export async function learnedSearch(db,address){
 const p=parseAddress(address),number=normalizeNumber(p.number);
 if(!/^\d{1,6}[A-Z]?$/.test(number)||!normalizeStreet(p.street))return [];
 await ensure(db);
 const rows=await all(db,"SELECT * FROM map_address_observations WHERE street_key=? AND number=? AND state<>'REJECTED' ORDER BY id DESC LIMIT 500",normalizeStreet(p.street),number);
 const groups=new Map(),locality=normalizeText(p.locality);
 for(const r of rows){if(locality&&locality!=='itanhem'&&r.locality_key!==locality)continue;if(!groups.has(r.locality_key))groups.set(r.locality_key,[]);groups.get(r.locality_key).push(r)}
 const result=[];
 for(const group of groups.values()){const r=selectVerified(group);if(r)result.push({street:r.street,house_number:r.number,requested_number:r.number,neighborhood:r.locality,city:'Itanhém',state:'BA',lat:r.lat,lng:r.lng,source:'crj_learned',accuracy:'numero',requires_marker_confirmation:true,label:r.street+', '+r.number+' — '+(r.locality||'bairro não informado')+' (local verificado CR Jornada)'})}
 return result.slice(0,8);
}
export async function adminObservations(db){await ensure(db);return {observations:await all(db,"SELECT id,street,number,locality,lat,lng,accuracy,deviation,state,created_at FROM map_address_observations ORDER BY CASE state WHEN 'PENDING' THEN 0 WHEN 'APPROVED' THEN 1 ELSE 2 END,id DESC LIMIT 200")}}
export async function reviewObservation(db,body){
 await ensure(db);if(!Number.isSafeInteger(body?.id)||!['APPROVED','REJECTED'].includes(body.state))return false;
 const row=await q(db,'SELECT * FROM map_address_observations WHERE id=?',body.id).first();if(!row)return false;
 const lat=body.lat===undefined?row.lat:body.lat,lng=body.lng===undefined?row.lng:body.lng;if(!inRegion(lat,lng))return false;
 if(body.state==='APPROVED')await db.batch([q(db,"UPDATE map_address_observations SET state='REJECTED' WHERE street_key=? AND number=? AND locality_key=? AND id<>? AND state='APPROVED'",row.street_key,row.number,row.locality_key,row.id),q(db,"UPDATE map_address_observations SET state='APPROVED',lat=?,lng=? WHERE id=?",lat,lng,row.id)]);
 else await q(db,"UPDATE map_address_observations SET state='REJECTED' WHERE id=?",row.id).run();return true;
}
