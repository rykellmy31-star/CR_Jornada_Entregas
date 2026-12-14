const q=(db,s,...p)=>db.prepare(s).bind(...p),one=(db,s,...p)=>q(db,s,...p).first(),all=async(db,s,...p)=>(await q(db,s,...p).all()).results||[];
const exists=(db,t)=>one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name=?",t);
const json=(x,status=200)=>new Response(JSON.stringify(x),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
export function validProfilePhoto(s){if(typeof s!=='string'||s.length>160000||!/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(s))return false;try{const b=atob(s.split(',')[1]);return b.length>4&&b.charCodeAt(0)===255&&b.charCodeAt(1)===216&&b.charCodeAt(b.length-2)===255&&b.charCodeAt(b.length-1)===217}catch{return false}}
export async function profilePhotoRoute(db,id,method,body){
 if(!await one(db,'SELECT user_id FROM couriers WHERE user_id=?',id))return json({error:'Entregador não encontrado.'},404);
 if(method==='GET')return json({photo:await exists(db,'courier_profile_photos')?(await one(db,'SELECT photo FROM courier_profile_photos WHERE user_id=?',id))?.photo||null:null});
 if(method!=='PUT')return json({error:'Método inválido.'},405);
 if(body?.photo!==null&&!validProfilePhoto(body?.photo))return json({error:'Use uma foto JPEG válida de até 120 KB.'},400);
 await db.prepare('CREATE TABLE IF NOT EXISTS courier_profile_photos(user_id INTEGER PRIMARY KEY REFERENCES couriers(user_id) ON DELETE CASCADE,photo TEXT NOT NULL)').run();
 if(body.photo===null)await q(db,'DELETE FROM courier_profile_photos WHERE user_id=?',id).run();else await q(db,'INSERT INTO courier_profile_photos(user_id,photo) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET photo=excluded.photo',id,body.photo).run();
 return json({ok:true});
}
export async function trackingProfile(db,id){
 const row=await one(db,"SELECT d.courier_user_id AS uid,u.name,d.estimated_duration_minutes,d.outbound_distance_meters,d.return_distance_meters,d.accepted_at,d.created_at FROM deliveries d JOIN users u ON u.id=d.courier_user_id WHERE d.id=? AND d.status IN ('ENTREGA_ACEITA','PEDIDO_COLETADO','SAIU_PARA_ENTREGA')",id);
 if(!row)return null;
 const completed=await one(db,"SELECT count(*) AS n FROM deliveries WHERE courier_user_id=? AND status='ENTREGUE'",row.uid);
 const score=await exists(db,'customer_feedback')?await one(db,'SELECT avg(courier_rating) AS rating,count(courier_rating) AS reviews FROM customer_feedback WHERE courier_id=? AND courier_rating IS NOT NULL',row.uid):null;
 const photo=await exists(db,'courier_profile_photos')?(await one(db,'SELECT photo FROM courier_profile_photos WHERE user_id=?',row.uid))?.photo:null;
 const history=await all(db,"SELECT new_status,created_at FROM delivery_status_history WHERE delivery_id=? AND created_at>=coalesce(?,'') ORDER BY created_at,id",id,row.accepted_at);
 const timeline={AGUARDANDO_ATENDIMENTO:row.created_at,ENTREGA_ACEITA:row.accepted_at};for(const h of history)timeline[h.new_status]=h.created_at;
 return {name:String(row.name||'Entregador').trim().split(/\s+/).slice(0,2).join(' '),photo:validProfilePhoto(photo)?photo:null,completed:Number(completed?.n||0),rating:score?.rating==null?null:Number(score.rating),reviews:Number(score?.reviews||0),timeline,route_minutes:Number(row.return_distance_meters||0)>0?null:Number(row.estimated_duration_minutes)||null,route_meters:Number(row.outbound_distance_meters)||null};
}
// Estimate remaining route distance only when the current GPS fix is close to the stored road route.
// Never use straight-line distance as the delivery distance.
export function remainingRoute(route,point,minutes){
 if(!Array.isArray(route)||route.length<2||!Array.isArray(point)||!point.every(Number.isFinite))return null;
 const rad=Math.PI/180,cos=Math.cos(point[0]*rad),xy=p=>[(p[1]-point[1])*111195*cos,(p[0]-point[0])*111195];
 let best=Infinity,along=0,total=0;
 for(let i=1;i<route.length;i++){const a=xy(route[i-1]),b=xy(route[i]),dx=b[0]-a[0],dy=b[1]-a[1],len=Math.hypot(dx,dy);if(!len)continue;const t=Math.max(0,Math.min(1,-(a[0]*dx+a[1]*dy)/(len*len))),dist=Math.hypot(a[0]+dx*t,a[1]+dy*t);if(dist<best){best=dist;along=total+t*len}total+=len}
 if(best>100||!total)return null;const meters=Math.max(0,Math.round(total-along));return {meters,minutes:Number.isFinite(minutes)&&minutes>0?Math.max(1,Math.ceil(minutes*(total-along)/total-1e-9)):null};
}
