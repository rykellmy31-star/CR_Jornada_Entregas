const q=(db,s,...p)=>db.prepare(s).bind(...p),one=(db,s,...p)=>q(db,s,...p).first(),all=async(db,s,...p)=>(await q(db,s,...p).all()).results||[];
const exists=(db,t)=>one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name=?",t);
const json=(x,status=200)=>new Response(JSON.stringify(x),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
export async function arrive(db,id,uid,stage){
 if(!['PICKUP','DESTINATION'].includes(stage))return json({error:'Etapa inválida.'},400);
 await db.prepare("CREATE TABLE IF NOT EXISTS courier_flow_stage(delivery_id INTEGER PRIMARY KEY REFERENCES deliveries(id),courier_id INTEGER NOT NULL,accepted_at TEXT,stage TEXT NOT NULL CHECK(stage IN ('PICKUP','DESTINATION')),updated_at TEXT NOT NULL DEFAULT(datetime('now')))").run();
 const status=stage==='PICKUP'?'ENTREGA_ACEITA':'SAIU_PARA_ENTREGA';
 const r=await q(db,"INSERT INTO courier_flow_stage(delivery_id,courier_id,accepted_at,stage) SELECT id,courier_user_id,accepted_at,? FROM deliveries WHERE id=? AND courier_user_id=? AND status=? ON CONFLICT(delivery_id) DO UPDATE SET courier_id=excluded.courier_id,accepted_at=excluded.accepted_at,stage=excluded.stage,updated_at=datetime('now')",stage,id,uid,status).run();
 return r.meta?.changes?json({ok:true,stage}):json({error:'Entrega alterada. Atualize a corrida.'},409);
}
export async function flowStages(db,ids){
 if(!ids.length||!await exists(db,'courier_flow_stage'))return new Map();
 const rows=await all(db,"SELECT f.delivery_id,f.stage FROM courier_flow_stage f JOIN deliveries d ON d.id=f.delivery_id AND d.courier_user_id=f.courier_id AND d.accepted_at IS f.accepted_at WHERE f.delivery_id IN ("+ids.map(()=>'?').join(',')+")",...ids);
 return new Map(rows.map(r=>[r.delivery_id,r.stage]));
}
const cleanEmail=v=>{const s=String(v||'').trim().toLowerCase();return s.length<=128&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)?s:''};
export async function payerEmail(db,uid){
 if(!uid)return '';
 if(await exists(db,'private_payment_profile')){const row=await one(db,'SELECT email FROM private_payment_profile WHERE user_id=?',uid);if(cleanEmail(row?.email))return cleanEmail(row.email);}
 const user=await one(db,'SELECT email FROM users WHERE id=?',uid);return cleanEmail(user?.email);
}
export async function savePayerEmail(db,uid,input){
 const email=cleanEmail(input);if(!email)return '';
 await db.prepare("CREATE TABLE IF NOT EXISTS private_payment_profile(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,email TEXT NOT NULL)").run();
 await q(db,'INSERT INTO private_payment_profile(user_id,email) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET email=excluded.email',uid,email).run();
 return email;
}
