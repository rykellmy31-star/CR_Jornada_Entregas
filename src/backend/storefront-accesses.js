// Anonymous storefront access events; no IP, exact coordinates, full UA, or persistent visitor identifier.
const q=(db,s,...p)=>db.prepare(s).bind(...p);
const all=async(db,s,...p)=>(await q(db,s,...p).all()).results||[];
const one=(db,s,...p)=>q(db,s,...p).first();
const json=(v,status=200)=>new Response(JSON.stringify(v),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
const ready=new WeakSet();
async function ensure(db){if(ready.has(db))return;await db.batch([db.prepare("CREATE TABLE IF NOT EXISTS storefront_accesses(id TEXT PRIMARY KEY,created_at TEXT NOT NULL DEFAULT(datetime('now')),city TEXT,state TEXT,country TEXT,source TEXT NOT NULL,available INTEGER,browser TEXT NOT NULL,device TEXT NOT NULL)"),db.prepare("CREATE INDEX IF NOT EXISTS idx_storefront_access_time ON storefront_accesses(created_at)"),db.prepare("CREATE TABLE IF NOT EXISTS storefront_access_pages(access_id TEXT PRIMARY KEY REFERENCES storefront_accesses(id) ON DELETE CASCADE,page TEXT NOT NULL CHECK(page IN ('preregistration')))")]);ready.add(db)}
export function browserFamily(ua=''){
 ua=String(ua);const browser=/Edg(?:A|iOS)?\//i.test(ua)?'Edge':/SamsungBrowser\//i.test(ua)?'Samsung Internet':/OPR\/|Opera/i.test(ua)?'Opera':/Firefox\/|FxiOS\//i.test(ua)?'Firefox':/;\s*wv\)|;\s*wv;/i.test(ua)?'Android WebView':/Chrome\/|CriOS\//i.test(ua)?'Chrome':/Safari\//i.test(ua)?'Safari':'Outro / desconhecido';
 const device=/iPad|Tablet|Android(?!.*Mobile)/i.test(ua)?'Tablet':/iPhone|Android|Mobile/i.test(ua)?'Celular':/Windows|Macintosh|Linux|CrOS/i.test(ua)?'Computador':'Desconhecido';return {browser,device};
}
const regionFields=d=>[d.city||null,d.state||null,d.country||null,d.source,d.available===null?null:Number(d.available)];
export async function recordAccess(db,request,region,page='storefront'){
 if(!db||request.headers.get('Sec-GPC')==='1'||request.headers.get('DNT')==='1')return null;
 // A random ID is scoped to this one page load only, to refine its location after consent.
 await ensure(db);const id=crypto.randomUUID(),{browser,device}=browserFamily(request.headers.get('User-Agent'));
 await db.batch([q(db,'INSERT INTO storefront_accesses(id,city,state,country,source,available,browser,device) VALUES(?,?,?,?,?,?,?,?)',id,...regionFields(region),browser,device),...(page==='preregistration'?[q(db,"INSERT INTO storefront_access_pages(access_id,page) VALUES(?,'preregistration')",id)]:[])]);return id;
}
export async function refineAccess(db,id,region){
 if(!db||typeof id!=='string'||!/^[a-f0-9-]{36}$/i.test(id)||region.source!=='browser'||!region.city||region.available===null)return;
 await ensure(db);await q(db,"UPDATE storefront_accesses SET city=?,state=?,country=?,source=?,available=? WHERE id=? AND source='network' AND created_at>=datetime('now','-15 minutes')",...regionFields(region),id).run();
}
export async function purgeAccesses(db){if(!db)return;const t=await one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='storefront_accesses'");if(t){await ensure(db);await db.batch([db.prepare("DELETE FROM storefront_access_pages WHERE access_id IN (SELECT id FROM storefront_accesses WHERE created_at<datetime('now','-30 days'))"),db.prepare("DELETE FROM storefront_accesses WHERE created_at<datetime('now','-30 days')")]);}}
const validDate=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
export async function accessReport(db,params){
 const start=params.get('start'),end=params.get('end'),page=Number(params.get('page')||1);
 if(!validDate(start)||!validDate(end)||start>end||!Number.isSafeInteger(page)||page<1||page>100000)return json({error:'Período inválido.'},400);
 await ensure(db);
 const where=" WHERE created_at>=datetime('now','-30 days') AND date(created_at,'-3 hours') BETWEEN ? AND ?";
 const stats=await one(db,"SELECT count(*) AS total,coalesce(sum(EXISTS(SELECT 1 FROM storefront_access_pages p WHERE p.access_id=storefront_accesses.id AND p.page='preregistration')),0) AS preregistration,coalesce(sum(available=1),0) AS covered,coalesce(sum(available=0),0) AS uncovered,coalesce(sum(available IS NULL),0) AS unknown FROM storefront_accesses"+where,start,end);
 const cities=await all(db,"SELECT city,state,country,available,count(*) AS total FROM storefront_accesses"+where+" GROUP BY city,state,country,available ORDER BY total DESC,city LIMIT 100",start,end);
 const visits=await all(db,"SELECT created_at,city,state,country,source,available,browser,device,coalesce((SELECT page FROM storefront_access_pages p WHERE p.access_id=storefront_accesses.id),'storefront') AS page FROM storefront_accesses"+where+" ORDER BY created_at DESC,id DESC LIMIT 50 OFFSET ?",start,end,(page-1)*50);
 return json({stats,cities,visits,page,page_size:50,retention_days:30});
}
