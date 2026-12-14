const q=(db,s,...p)=>db.prepare(s).bind(...p),one=(db,s,...p)=>q(db,s,...p).first();
const exists=(db,t)=>one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name=?",t);
export const SLOT_LIMIT=30;
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
export async function preregistrationStatus(db,uid=null){
 const ready=await exists(db,'private_clients');
 const slots=await exists(db,'customer_preregistrations');
 const used=slots?Number((await one(db,'SELECT count(*) AS n FROM customer_preregistrations')).n):0;
 const registered=ready?Number((await one(db,'SELECT count(*) AS n FROM private_clients')).n):0;
 const count=Math.min(SLOT_LIMIT,Math.max(used,registered));
 const mine=uid&&slots?await one(db,'SELECT slot,reserved_at FROM customer_preregistrations WHERE user_id=?',uid):null;
 const client=uid&&ready?await one(db,'SELECT user_id FROM private_clients WHERE user_id=?',uid):null;
 return {limit:SLOT_LIMIT,remaining:SLOT_LIMIT-count,reserved:!!mine,slot:mine?.slot||null,reserved_at:mine?.reserved_at||null,can_confirm:!!client&&!mine};
}
// Reserve once per account, honoring the original registration order even for accounts
// created before this feature. Slot numbers are permanent and never reissued.
export async function reservePreregistration(db,uid){
 if(!await exists(db,'private_clients'))return preregistrationStatus(db,uid);
 await db.batch([
 db.prepare("CREATE TABLE IF NOT EXISTS customer_preregistrations(user_id INTEGER PRIMARY KEY,slot INTEGER NOT NULL UNIQUE CHECK(slot BETWEEN 1 AND 30),reserved_at TEXT NOT NULL DEFAULT(datetime('now')))"),
 db.prepare("INSERT OR IGNORE INTO customer_preregistrations(user_id,slot) SELECT p.user_id, base.n+row_number() OVER(ORDER BY p.user_id) FROM private_clients p CROSS JOIN (SELECT coalesce(max(slot),0) AS n FROM customer_preregistrations) base WHERE NOT EXISTS(SELECT 1 FROM customer_preregistrations s WHERE s.user_id=p.user_id) ORDER BY p.user_id LIMIT (SELECT max(0,30-coalesce(max(slot),0)) FROM customer_preregistrations)")
 ]);
 return preregistrationStatus(db,uid);
}
export async function preregistrationRoute(db,method,user){
 if(user?.role!=='private_client')return json({error:'Acesso negado.'},403);
 if(method==='GET')return json(await preregistrationStatus(db,user.id));
 if(method==='POST')return json(await reservePreregistration(db,user.id));
 return json({error:'Método inválido.'},405);
}
export async function publicPreregistration(db){const {limit,remaining}=await preregistrationStatus(db);return json({limit,remaining})}
