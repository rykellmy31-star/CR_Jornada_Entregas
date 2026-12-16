const schema="CREATE TABLE IF NOT EXISTS dispatch_area(user_id INTEGER PRIMARY KEY REFERENCES couriers(user_id) ON DELETE CASCADE,lat REAL,lng REAL,seen TEXT)";
export async function area(db,uid,body){
 await db.prepare(schema).run();
 if(body.clear===true){
  await db.prepare('DELETE FROM dispatch_area WHERE user_id=?').bind(uid).run();
  return true;
 }
 const {lat,lng}=body;
 if(!Number.isFinite(lat)||!Number.isFinite(lng)||Math.abs(lat)>90||Math.abs(lng)>180)return false;
 await db.prepare("INSERT OR REPLACE INTO dispatch_area SELECT user_id,round(?,3),round(?,3),datetime('now') FROM couriers WHERE user_id=? AND available=1").bind(lat,lng,uid).run();
 return true;
}
export async function rank(db,id,list){
 if(list.length<2)return list;
 await db.prepare(schema).run();
 const {results}=await db.prepare(`SELECT a.user_id,a.lat,a.lng,d.origin_lat,d.origin_lng
 FROM dispatch_area a JOIN deliveries d ON d.id=?
 WHERE a.seen>=datetime('now','-90 seconds')`).bind(id).all();
 const scores=new Map(results.map(p=>[p.user_id,Math.hypot(p.lat-p.origin_lat,(p.lng-p.origin_lng)*Math.cos(p.origin_lat*Math.PI/180))]));
 // Only reorder equally loaded, untried riders with recent fixes. Preserve
 // the positions of riders without data and the previous timeout rotation.
 const eligible=list.filter(c=>c.workload===list[0].workload&&!c.tried&&scores.has(c.user_id));
 const sorted=[...eligible].sort((a,b)=>scores.get(a.user_id)-scores.get(b.user_id));
 let i=0;
 return list.map(c=>eligible.includes(c)?sorted[i++]:c);
}
export async function expireAreas(db){
 await db.prepare(schema).run();
 await db.prepare("DELETE FROM dispatch_area WHERE seen<datetime('now','-90 seconds') OR user_id NOT IN (SELECT user_id FROM couriers WHERE available=1)").run();
}
