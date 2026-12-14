const q=(db,s,...p)=>db.prepare(s).bind(...p);
export const PAUSED_MESSAGE='Estamos preparando o início das entregas! Por enquanto, conheça nossa plataforma e envie suas sugestões.';
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store, max-age=0'}});
export async function serviceStatus(db){
 const exists=await q(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='delivery_service_control'").first();
 const row=exists?await q(db,'SELECT enabled,updated_at FROM delivery_service_control WHERE id=1').first():null;
 return {enabled:row?Number(row.enabled)===1:true,updated_at:row?.updated_at||null,message:PAUSED_MESSAGE};
}
export const pausedResponse=()=>json({error:PAUSED_MESSAGE,code:'DELIVERIES_PAUSED'},409);
export async function serviceControl(db,method,body,user){
 if(user?.role!=='admin')return json({error:'Acesso negado.'},403);
 if(method==='GET')return json(await serviceStatus(db));
 if(method!=='PUT')return json({error:'Método inválido.'},405);
 if(typeof body?.enabled!=='boolean')return json({error:'Informe se as entregas estão ativas.'},400);
 // The trigger is the atomic final guard for all paths, including quotes created before pausing.
 await db.batch([
 db.prepare("CREATE TABLE IF NOT EXISTS delivery_service_control(id INTEGER PRIMARY KEY CHECK(id=1),enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),updated_at TEXT NOT NULL DEFAULT(datetime('now')),updated_by INTEGER)"),
 db.prepare("CREATE TRIGGER IF NOT EXISTS delivery_service_pause_guard BEFORE INSERT ON deliveries WHEN EXISTS(SELECT 1 FROM delivery_service_control WHERE id=1 AND enabled=0) BEGIN SELECT RAISE(ABORT,'DELIVERIES_PAUSED'); END"),
 q(db,"INSERT INTO delivery_service_control(id,enabled,updated_by) VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET enabled=excluded.enabled,updated_at=datetime('now'),updated_by=excluded.updated_by",body.enabled?1:0,user.id)
 ]);
 return json(await serviceStatus(db));
}
export async function publicService(db){return json(await serviceStatus(db))}
