// Feedback is private by default. Only consented, explicitly moderated ratings
// are returned publicly; suggestions, identifiers and courier ratings stay private.
const q=(db,s,...p)=>db.prepare(s).bind(...p);
const one=(db,s,...p)=>q(db,s,...p).first();
const all=async(db,s,...p)=>(await q(db,s,...p).all()).results||[];
const json=(v,status=200)=>new Response(JSON.stringify(v),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'}});
const err=(message,status=400)=>json({error:message},status);
const schema=[
 "CREATE TABLE IF NOT EXISTS customer_feedback(id INTEGER PRIMARY KEY AUTOINCREMENT,source TEXT NOT NULL CHECK(source IN ('visitor','delivery')),delivery_id INTEGER UNIQUE,user_id INTEGER,courier_id INTEGER,platform_rating INTEGER CHECK(platform_rating BETWEEN 1 AND 5),courier_rating INTEGER CHECK(courier_rating BETWEEN 1 AND 5),comment TEXT NOT NULL DEFAULT '',suggestion TEXT NOT NULL DEFAULT '',consent INTEGER NOT NULL DEFAULT 0 CHECK(consent IN (0,1)),published INTEGER NOT NULL DEFAULT 0 CHECK(published IN (0,1)),state TEXT NOT NULL DEFAULT 'new' CHECK(state IN ('new','read','implemented')),moderated_by INTEGER,moderated_at TEXT,created_at TEXT NOT NULL DEFAULT(datetime('now')),CHECK(published=0 OR (consent=1 AND platform_rating IS NOT NULL)))",
 "CREATE INDEX IF NOT EXISTS feedback_created ON customer_feedback(created_at,id)",
 "CREATE INDEX IF NOT EXISTS feedback_public ON customer_feedback(published,consent,id)",
 "CREATE INDEX IF NOT EXISTS feedback_courier ON customer_feedback(courier_id,created_at)",
 "CREATE TABLE IF NOT EXISTS feedback_limits(bucket TEXT PRIMARY KEY,attempts INTEGER NOT NULL,expires_at TEXT NOT NULL)"
];
async function ready(db){return !!await one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='customer_feedback'")}
async function ensure(db){if(!await ready(db))await db.batch(schema.map(s=>db.prepare(s)))}
const rating=x=>Number.isInteger(x)&&x>=1&&x<=5;
const textField=(x,max)=>typeof x==='string'&&x.trim().length<=max?x.trim():x===undefined?'':null;
export async function reviewedDeliveryIds(db,ids){
 if(!ids.length||!await ready(db))return new Set();
 const rows=await all(db,'SELECT delivery_id FROM customer_feedback WHERE delivery_id IN ('+ids.map(()=>'?').join(',')+')',...ids);
 return new Set(rows.map(r=>Number(r.delivery_id)));
}
export async function submitDeliveryFeedback(db,id,userId,body){
 if(!Number.isSafeInteger(id)||id<1)return err('Pedido inválido.',404);
 if(!rating(body.platform_rating)||!rating(body.courier_rating))return err('Selecione as duas avaliações de 1 a 5 estrelas.');
 const comment=textField(body.comment,600),suggestion=textField(body.suggestion,1200);
 if(comment===null||suggestion===null)return err('Comentário ou sugestão muito longo.');
 await ensure(db);
 // The conditional INSERT binds ownership and completed status atomically.
 const r=await q(db,"INSERT INTO customer_feedback(source,delivery_id,user_id,courier_id,platform_rating,courier_rating,comment,suggestion,consent) SELECT 'delivery',d.id,p.user_id,d.courier_user_id,?,?,?,?,? FROM deliveries d JOIN private_orders p ON p.delivery_id=d.id WHERE d.id=? AND p.user_id=? AND d.status='ENTREGUE' ON CONFLICT(delivery_id) DO NOTHING",body.platform_rating,body.courier_rating,comment,suggestion,body.consent===true?1:0,id,userId).run();
 if(!r.meta?.changes){
  const order=await one(db,'SELECT d.status FROM deliveries d JOIN private_orders p ON p.delivery_id=d.id WHERE d.id=? AND p.user_id=?',id,userId);
  if(!order)return err('Pedido não encontrado.',404);
  if(order.status!=='ENTREGUE')return err('A avaliação estará disponível após a conclusão da entrega.',409);
  return err('Este pedido já foi avaliado.',409);
 }
 return json({ok:true},201);
}
async function limit(db,ip){
 // Short-lived digest, no raw IP retained in feedback records.
 const day=new Date().toISOString().slice(0,10);
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(day+':'+String(ip).slice(0,200))))).map(x=>x.toString(16).padStart(2,'0')).join('');
 await db.prepare("DELETE FROM feedback_limits WHERE expires_at<=datetime('now')").run();
 const row=await q(db,"INSERT INTO feedback_limits(bucket,attempts,expires_at) VALUES(?,1,datetime('now','+1 day')) ON CONFLICT(bucket) DO UPDATE SET attempts=attempts+1 RETURNING attempts",digest).first();
 return Number(row?.attempts)<=5;
}
export async function publicFeedbackRoute(db,{method,body,ip}){
 if(method==='GET'){
  if(!await ready(db))return json({reviews:[]});
  const reviews=await all(db,"SELECT source,platform_rating AS rating,comment FROM customer_feedback WHERE published=1 AND consent=1 AND platform_rating BETWEEN 1 AND 5 ORDER BY id DESC LIMIT 18");
  return json({reviews});
 }
 if(method!=='POST')return err('Método inválido.',405);
 if(body.website)return err('Não foi possível enviar.');
 const score=body.platform_rating??null,comment=textField(body.comment,600),suggestion=textField(body.suggestion,1200);
 if(score!==null&&!rating(score)||comment===null||suggestion===null||(!score&&!suggestion))return err('Selecione uma nota ou escreva uma sugestão.');
 if(!score&&comment)return err('Selecione uma nota para enviar o comentário.');
 await ensure(db);
 if(!await limit(db,ip))return err('Limite de envios atingido. Tente novamente amanhã.',429);
 await q(db,"INSERT INTO customer_feedback(source,platform_rating,comment,suggestion,consent) VALUES('visitor',?,?,?,?)",score,comment,suggestion,score&&body.consent===true?1:0).run();
 return json({ok:true},201);
}
export async function adminFeedbackRoute(db,{path,method,body,user,params}){
 if(user.role!=='admin')return err('Acesso negado.',403);
 await ensure(db);
 if(path==='/api/admin/feedback'&&method==='GET'){
  const where=[],args=[];
  const from=params.get('from'),to=params.get('to'),source=params.get('source'),state=params.get('state'),courier=params.get('courier'),suggestions=params.get('suggestions');
  if(from&&/^\d{4}-\d{2}-\d{2}$/.test(from)){where.push("date(f.created_at,'-3 hours')>=?");args.push(from)}
  if(to&&/^\d{4}-\d{2}-\d{2}$/.test(to)){where.push("date(f.created_at,'-3 hours')<=?");args.push(to)}
  if(['visitor','delivery'].includes(source)){where.push('f.source=?');args.push(source)}
  if(['new','read','implemented'].includes(state)){where.push('f.state=?');args.push(state)}
  if(courier&&/^\d+$/.test(courier)){where.push('f.courier_id=?');args.push(Number(courier))}
  if(suggestions==='1')where.push("f.suggestion<>''");
  const filter=where.length?' WHERE '+where.join(' AND '):'';
  const summary=await one(db,"SELECT count(*) AS total,count(platform_rating) AS rated,avg(platform_rating) AS platform_average,avg(courier_rating) AS courier_average,count(CASE WHEN suggestion<>'' AND state='new' THEN 1 END) AS unread_suggestions,count(CASE WHEN published=1 THEN 1 END) AS published FROM customer_feedback f"+filter,...args);
  const distribution=await all(db,'SELECT platform_rating AS rating,count(*) AS total FROM customer_feedback f'+filter+(filter?' AND ':' WHERE ')+'platform_rating IS NOT NULL GROUP BY platform_rating',...args);
  const couriers=await all(db,"SELECT f.courier_id,coalesce(u.name,'Entregador') AS name,count(f.courier_rating) AS total,avg(f.courier_rating) AS average FROM customer_feedback f LEFT JOIN users u ON u.id=f.courier_id"+filter+(filter?' AND ':' WHERE ')+'f.courier_id IS NOT NULL AND f.courier_rating IS NOT NULL GROUP BY f.courier_id,u.name ORDER BY total DESC',...args);
  const choices=await all(db,"SELECT DISTINCT f.courier_id AS id,coalesce(u.name,'Entregador') AS name FROM customer_feedback f LEFT JOIN users u ON u.id=f.courier_id WHERE f.courier_id IS NOT NULL ORDER BY name");
  const page=Math.max(1,Math.min(10000,Number.parseInt(params.get('page')||'1',10)||1));
  const rows=await all(db,"SELECT f.*,d.order_code,u.name AS courier_name FROM customer_feedback f LEFT JOIN deliveries d ON d.id=f.delivery_id LEFT JOIN users u ON u.id=f.courier_id"+filter+' ORDER BY f.id DESC LIMIT 30 OFFSET ?',...args,(page-1)*30);
  return json({summary,distribution,couriers,choices,rows,page,page_size:30});
 }
 const match=path.match(/^\/api\/admin\/feedback\/(\d+)$/);
 if(match&&method==='PUT'){
  const id=Number(match[1]);
  const row=await one(db,'SELECT consent,platform_rating,published,state FROM customer_feedback WHERE id=?',id);
  if(!row)return err('Avaliação não encontrada.',404);
  if(body.published!==undefined&&typeof body.published!=='boolean'||body.state!==undefined&&!['new','read','implemented'].includes(body.state)||body.published===undefined&&body.state===undefined)return err('Alteração inválida.');
  const published=body.published===undefined?row.published:body.published?1:0;
  if(published&&(!row.consent||!row.platform_rating))return err('O cliente não autorizou a publicação desta avaliação.',409);
  await q(db,'UPDATE customer_feedback SET published=?,state=?,moderated_by=?,moderated_at=datetime(\'now\') WHERE id=?',published,body.state??row.state,user.id,id).run();
  return json({ok:true});
 }
 return err('Rota não encontrada.',404);
}
