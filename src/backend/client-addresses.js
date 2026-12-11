// Private address book. A saved address is a reusable snapshot, never a public location.
const q=(db,s,...p)=>db.prepare(s).bind(...p);
const one=(db,s,...p)=>q(db,s,...p).first();
const all=async(db,s,...p)=>(await q(db,s,...p).all()).results||[];
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'}});
const err=(error,status=400)=>json({error},status);
const schema=[
 "CREATE TABLE IF NOT EXISTS client_addresses(id INTEGER PRIMARY KEY AUTOINCREMENT,user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,label TEXT NOT NULL,street TEXT NOT NULL,number TEXT NOT NULL,neighborhood TEXT NOT NULL DEFAULT '',recipient TEXT NOT NULL,phone TEXT NOT NULL,lat REAL NOT NULL,lng REAL NOT NULL,is_default INTEGER NOT NULL DEFAULT 0 CHECK(is_default IN (0,1)),updated_at TEXT NOT NULL DEFAULT(datetime('now')))",
 "CREATE INDEX IF NOT EXISTS client_addresses_user ON client_addresses(user_id,id)",
 "CREATE UNIQUE INDEX IF NOT EXISTS client_addresses_default ON client_addresses(user_id) WHERE is_default=1"
];
async function ensure(db){if(!await one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='client_addresses'"))await db.batch(schema.map(s=>db.prepare(s)))}
const str=(v,max)=>typeof v==='string'&&v.trim().length<=max?v.trim():'';
const phone=v=>{const n=String(v??'').replace(/\D/g,'');return /^(?:55)?\d{10,11}$/.test(n)?(n.length<=11?'55'+n:n):''};
export function normalizeSavedAddress(b,center){
 const label=str(b.label,50),street=str(b.street,160),number=str(b.number,30),neighborhood=str(b.neighborhood??'',80),recipient=str(b.recipient,100),tel=phone(b.phone),lat=b.lat,lng=b.lng;
 if(!label||!street||!/^\d+[A-Za-z0-9 ]*$/.test(number)||!recipient||!tel||typeof lat!=='number'||typeof lng!=='number'||!Number.isFinite(lat)||!Number.isFinite(lng)||Math.abs(lat)>90||Math.abs(lng)>180||b.confirmed!==true)throw Error('Informe o endereço, contato e confirme o ponto exato no mapa.');
 if(center&&Number.isFinite(center.default_lat)&&Number.isFinite(center.default_lng)&&(Math.abs(lat-center.default_lat)>.25||Math.abs(lng-center.default_lng)>.25))throw Error('Endereço fora da região atendida.');
 return {label,street,number,neighborhood,recipient,phone:tel,lat,lng};
}
export async function addressBookRoute(db,{path,method,body,user}){
 if(user.role!=='private_client')return err('Acesso negado.',403);
 await ensure(db);
 const base='/api/private/addresses',uid=user.id;
 if(path===base&&method==='GET'){
  const addresses=await all(db,'SELECT id,label,street,number,neighborhood,recipient,phone,lat,lng,is_default FROM client_addresses WHERE user_id=? ORDER BY is_default DESC,id ASC',uid);
  return json({addresses});
 }
 const m=path.match(/^\/api\/private\/addresses\/(\d+)(\/default)?$/);
 const id=m?Number(m[1]):null;
 if(m&&!await one(db,'SELECT id FROM client_addresses WHERE id=? AND user_id=?',id,uid))return err('Endereço não encontrado.',404);
 if(m&&m[2]&&method==='PUT'){
  await db.batch([q(db,'UPDATE client_addresses SET is_default=0 WHERE user_id=? AND EXISTS(SELECT 1 FROM client_addresses WHERE id=? AND user_id=?)',uid,id,uid),q(db,'UPDATE client_addresses SET is_default=1 WHERE id=? AND user_id=?',id,uid)]);
  return json({ok:true});
 }
 if(m&&!m[2]&&method==='DELETE'){
  await db.batch([q(db,'DELETE FROM client_addresses WHERE id=? AND user_id=?',id,uid),q(db,'UPDATE client_addresses SET is_default=1 WHERE id=(SELECT min(id) FROM client_addresses WHERE user_id=?) AND user_id=? AND NOT EXISTS(SELECT 1 FROM client_addresses WHERE user_id=? AND is_default=1)',uid,uid,uid)]);
  return json({ok:true});
 }
 if((path===base&&method==='POST')||(m&&!m[2]&&method==='PUT')){
  let a;try{a=normalizeSavedAddress(body,await one(db,'SELECT default_lat,default_lng FROM api_configurations WHERE id=1'))}catch(e){return err(e.message)}
  const vals=[a.label,a.street,a.number,a.neighborhood,a.recipient,a.phone,a.lat,a.lng];
  if(method==='POST'){
   const r=await q(db,'INSERT INTO client_addresses(user_id,label,street,number,neighborhood,recipient,phone,lat,lng,is_default) SELECT ?,?,?,?,?,?,?,?,?,CASE WHEN NOT EXISTS(SELECT 1 FROM client_addresses WHERE user_id=?) THEN 1 ELSE 0 END WHERE (SELECT count(*) FROM client_addresses WHERE user_id=?)<20',uid,...vals,uid,uid).run();
   if(!r.meta?.changes)return err('Limite de 20 endereços atingido.',409);
   return json({ok:true,address:{...a,id:r.meta.last_row_id}},201);
  }
  const r=await q(db,"UPDATE client_addresses SET label=?,street=?,number=?,neighborhood=?,recipient=?,phone=?,lat=?,lng=?,updated_at=datetime('now') WHERE id=? AND user_id=?",...vals,id,uid).run();
  return r.meta?.changes?json({ok:true,address:{...a,id}}):err('Endereço não encontrado.',404);
 }
 return err('Rota não encontrada.',404);
}
