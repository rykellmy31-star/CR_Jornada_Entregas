import {reconcileDeliveryOrder} from './courier-wallet.js';
import {orderId,orderIntentSchema,hookSchema,orderPayload,orderSnapshot} from './wallet-orders.js';
import {credentialsSchema,credentialStatus,resolveCredentials,saveCredentials,checkAccount} from './wallet-credentials.js';
// Closed-loop prepaid delivery credit. Monetary values are integer centavos.
// Credentials stored only as encrypted server-side records or secret bindings.
const q=(db,s,...p)=>db.prepare(s).bind(...p);
const one=(db,s,...p)=>q(db,s,...p).first();
const all=async(db,s,...p)=>(await q(db,s,...p).all()).results||[];
const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'}});
const err=(error,status=400)=>json({error},status);
export function cents(value){
 const s=String(value??'').trim().replace(',','.');
 if(!/^\d{1,7}(?:\.\d{1,2})?$/.test(s))throw Error('Valor inválido.');
 const [a,b='']=s.split('.');return Number(a)*100+Number(b.padEnd(2,'0'));
}
const total="coalesce((SELECT sum(amount_cents) FROM wallet_ledger WHERE user_id=NEW.requested_by_user_id),0)";
const paid="coalesce((SELECT -sum(amount_cents) FROM wallet_ledger WHERE delivery_id=NEW.id),0)";
const target="CASE WHEN NEW.status='CANCELADA' THEN 0 ELSE CAST(round(NEW.final_delivery_fee*100) AS INTEGER) END";
export const walletSchema=[
 credentialsSchema,
 "CREATE TABLE IF NOT EXISTS wallet_settings(id INTEGER PRIMARY KEY CHECK(id=1),enabled INTEGER NOT NULL DEFAULT 0,min_cents INTEGER NOT NULL DEFAULT 1000,max_cents INTEGER NOT NULL DEFAULT 20000)",
 "INSERT OR IGNORE INTO wallet_settings(id) VALUES(1)",
 "CREATE TABLE IF NOT EXISTS wallet_topups(id TEXT PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id),amount_cents INTEGER NOT NULL CHECK(amount_cents>0),email TEXT NOT NULL,document_type TEXT NOT NULL,document_number TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'creating',payment_id TEXT UNIQUE,qr_code TEXT,qr_base64 TEXT,credited_cents INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL DEFAULT(datetime('now')),updated_at TEXT NOT NULL DEFAULT(datetime('now')))",
 "CREATE INDEX IF NOT EXISTS wallet_topups_user ON wallet_topups(user_id,created_at)",
 "CREATE TABLE IF NOT EXISTS wallet_ledger(id INTEGER PRIMARY KEY AUTOINCREMENT,user_id INTEGER NOT NULL REFERENCES users(id),amount_cents INTEGER NOT NULL CHECK(amount_cents<>0),kind TEXT NOT NULL,delivery_id INTEGER REFERENCES deliveries(id),topup_id TEXT REFERENCES wallet_topups(id),actor_id INTEGER REFERENCES users(id),event_key TEXT UNIQUE,reason TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL DEFAULT(datetime('now')))",
 "CREATE INDEX IF NOT EXISTS wallet_ledger_user ON wallet_ledger(user_id,id)",
 "CREATE INDEX IF NOT EXISTS wallet_ledger_delivery ON wallet_ledger(delivery_id)",
 "CREATE TRIGGER IF NOT EXISTS wallet_order_charge AFTER INSERT ON deliveries WHEN NEW.payment_method='JA_PAGO' AND EXISTS(SELECT 1 FROM private_quotes WHERE 'PRIVATE_'||id=NEW.idempotency_key AND user_id=NEW.requested_by_user_id AND json_extract(details_json,'$.d.payment_method')='CARTEIRA') BEGIN SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM wallet_settings WHERE id=1 AND enabled=1) OR NOT EXISTS(SELECT 1 FROM private_clients WHERE user_id=NEW.requested_by_user_id) OR NEW.final_delivery_fee<0 OR "+total+"<CAST(round(NEW.final_delivery_fee*100) AS INTEGER) THEN RAISE(ABORT,'WALLET_INSUFFICIENT') END; INSERT INTO wallet_ledger(user_id,amount_cents,kind,delivery_id,reason) SELECT NEW.requested_by_user_id,-CAST(round(NEW.final_delivery_fee*100) AS INTEGER),'delivery',NEW.id,'Pagamento de entrega' WHERE NEW.final_delivery_fee>0; END",
 "CREATE TRIGGER IF NOT EXISTS wallet_order_change AFTER UPDATE OF final_delivery_fee,status,payment_method,requested_by_user_id ON deliveries WHEN EXISTS(SELECT 1 FROM wallet_ledger WHERE delivery_id=NEW.id) BEGIN SELECT CASE WHEN NEW.payment_method<>'JA_PAGO' OR NEW.requested_by_user_id<>OLD.requested_by_user_id THEN RAISE(ABORT,'WALLET_ORDER_IMMUTABLE') END; SELECT CASE WHEN ("+target+")>"+paid+" AND "+total+"<("+target+")-"+paid+" THEN RAISE(ABORT,'WALLET_INSUFFICIENT') END; INSERT INTO wallet_ledger(user_id,amount_cents,kind,delivery_id,reason) SELECT NEW.requested_by_user_id,"+paid+"-("+target+"),CASE WHEN NEW.status='CANCELADA' THEN 'delivery_refund' WHEN ("+target+")>"+paid+" THEN 'delivery_extra' ELSE 'delivery_refund' END,NEW.id,'Ajuste de valor ou cancelamento' WHERE "+paid+"<>("+target+"); END",
 "CREATE TRIGGER IF NOT EXISTS wallet_adjust_guard BEFORE INSERT ON wallet_ledger WHEN NEW.kind='admin_adjustment' AND NEW.amount_cents<0 BEGIN SELECT CASE WHEN coalesce((SELECT sum(amount_cents) FROM wallet_ledger WHERE user_id=NEW.user_id),0)+NEW.amount_cents<0 THEN RAISE(ABORT,'WALLET_INSUFFICIENT') END; END"
];
export async function walletReady(db){return !!await one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='wallet_settings'")}
export async function initWallet(db){await db.batch(walletSchema.map(s=>db.prepare(s)))}
const configured=env=>Boolean(env.MERCADO_PAGO_ACCESS_TOKEN&&env.MERCADO_PAGO_WEBHOOK_SECRET);
export async function walletInfo(db,userId){
 if(!await walletReady(db))return {enabled:false,balance_cents:0};
 const cfg=await one(db,'SELECT enabled FROM wallet_settings WHERE id=1');
 const row=await one(db,'SELECT coalesce(sum(amount_cents),0) AS balance FROM wallet_ledger WHERE user_id=?',userId);
 return {enabled:!!cfg?.enabled,balance_cents:Number(row.balance)};
}
async function mp(env,path,options={}){
 const resp=await fetch('https://api.mercadopago.com'+path,{...options,headers:{Authorization:'Bearer '+env.MERCADO_PAGO_ACCESS_TOKEN,'Content-Type':'application/json',...(options.headers||{})},signal:AbortSignal.timeout(15000)});
 if(!resp.ok){const e=Error('Não foi possível consultar o Mercado Pago. Tente novamente.');e.status=resp.status;throw e;}
 return resp.json();
}
const publicTopup=t=>({id:t.id,amount_cents:t.amount_cents,status:t.status,qr_code:t.qr_code,qr_base64:t.qr_base64,created_at:t.created_at});
export async function reconcilePayment(db,env,p){
 if(!p||!/^\d+$/.test(String(p.id))||p.live_mode!==true||p.payment_method_id!=='pix'||p.currency_id!=='BRL'||!/^CRJW_[a-f0-9-]{36}$/.test(String(p.external_reference)))return false;
 const t=await one(db,'SELECT * FROM wallet_topups WHERE id=?',p.external_reference.slice(5));
 if(!t||cents(p.transaction_amount)!==t.amount_cents||(t.payment_id&&t.payment_id!==String(p.id)))return false;
 const refunded=Math.min(t.amount_cents,cents(p.transaction_amount_refunded??0));
 const revoked=['refunded','charged_back'].includes(p.status);
 const target=revoked?0:p.status==='approved'?t.amount_cents-refunded:null;
 const pid=String(p.id),status=String(p.status).slice(0,40);
 const qr=p.point_of_interaction?.transaction_data||{};
 return applyCredit(db,t,pid,status,target,qr);
}
async function applyCredit(db,t,pid,status,target,qr){
 // Apply the delta and update the credited total atomically. Refunded/chargeback
 // balances can become negative, preventing subsequent purchases until covered.
 const ledger=q(db,"INSERT INTO wallet_ledger(user_id,amount_cents,kind,topup_id,reason) SELECT user_id,?-credited_cents,CASE WHEN ?>credited_cents THEN 'pix_credit' ELSE 'pix_reversal' END,id,'Confirmação Mercado Pago' FROM wallet_topups WHERE id=? AND (payment_id IS NULL OR payment_id=?) AND credited_cents<>? AND status NOT IN ('refunded','charged_back') AND (status<>'approved' OR ?<=credited_cents)",target??0,target??0,t.id,pid,target??0,target??0);
 const update=q(db,"UPDATE wallet_topups SET payment_id=?,status=?,credited_cents=CASE WHEN ? IS NULL THEN credited_cents ELSE ? END,qr_code=coalesce(?,qr_code),qr_base64=coalesce(?,qr_base64),updated_at=datetime('now') WHERE id=? AND (payment_id IS NULL OR payment_id=?) AND status NOT IN ('refunded','charged_back') AND (status<>'approved' OR (? IS NOT NULL AND ?<=credited_cents))",pid,status,target,target,typeof qr.qr_code==='string'?qr.qr_code:null,typeof qr.qr_code_base64==='string'?qr.qr_code_base64:null,t.id,pid,target,target);
 await db.batch(target===null?[update]:[ledger,update]);return true;
}
async function ensureOrderTables(db){await db.batch([db.prepare(orderIntentSchema),db.prepare(hookSchema)])}
async function isOrderIntent(db,id){return !!await one(db,'SELECT topup_id FROM wallet_order_intents WHERE topup_id=?',id)}
export async function reconcileOrder(db,env,o){
 const account=env.MERCADO_PAGO_ACCOUNT_ID||await checkAccount(env.MERCADO_PAGO_ACCESS_TOKEN);
 const v=orderSnapshot(o,cents,account);if(!v)return false;
 const t=await one(db,'SELECT * FROM wallet_topups WHERE id=?',v.reference);
 if(!t||!await isOrderIntent(db,t.id)||t.amount_cents!==v.amount||(t.payment_id&&t.payment_id!==v.id))return false;
 return applyCredit(db,t,v.id,v.status,v.target,v.qr);
}
async function fetchOrder(env,id){return mp(env,'/v1/orders/'+encodeURIComponent(id))}
async function lastOrderHook(db){return (await one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='wallet_order_hook_status'"))?(await one(db,'SELECT verified_at FROM wallet_order_hook_status WHERE id=1'))?.verified_at||null:null}
export async function walletWebhook(request,env){
 if(!await walletReady(env.DB))return err('Integração indisponível.',503);
 try{env=await resolveCredentials(env.DB,env)}catch{return err('Integração indisponível.',503)}
 if(!configured(env))return err('Integração indisponível.',503);
 const url=new URL(request.url),id=url.searchParams.get('data.id'),rid=request.headers.get('x-request-id'),sig=request.headers.get('x-signature')||'';
 const parts=Object.fromEntries(sig.split(',').map(x=>x.trim().split('=')));
 if(!(/^\d+$/.test(id||'')||orderId(id))||!rid||!parts.ts||!/^[a-f0-9]{64}$/i.test(parts.v1||''))return err('Assinatura inválida.',401);
 const stamp=Number(parts.ts);if(!Number.isFinite(stamp)||Math.abs(Date.now()/1000-(stamp>1e12?stamp/1000:stamp))>600)return err('Assinatura expirada.',401);
 const enc=new TextEncoder(),key=await crypto.subtle.importKey('raw',enc.encode(env.MERCADO_PAGO_WEBHOOK_SECRET),{name:'HMAC',hash:'SHA-256'},false,['verify']);
 const bytes=Uint8Array.from(parts.v1.match(/../g),x=>parseInt(x,16));
 if(!await crypto.subtle.verify('HMAC',key,bytes,enc.encode('id:'+id.toLowerCase()+';request-id:'+rid+';ts:'+parts.ts+';')))return err('Assinatura inválida.',401);
 try{
  if(orderId(id)){
   const db=env.DB,oid=id.toUpperCase();
   await ensureOrderTables(db);
   await q(db,"INSERT INTO wallet_order_hook_status(id,verified_at) VALUES(1,datetime('now')) ON CONFLICT(id) DO UPDATE SET verified_at=excluded.verified_at").run();
   let o;try{o=await fetchOrder(env,oid)}catch(e){if(e.status===404&&!await one(db,'SELECT id FROM wallet_topups WHERE payment_id=?',oid))return json({ok:true,signature_verified:true,matched:false});throw e}
   if(String(o.external_reference||'').startsWith('CRJD_'))return await reconcileDeliveryOrder(db,env,o)?json({ok:true}):err('Cobrança de entrega não conciliada.',503);
   if(!String(o.external_reference||'').startsWith('CRJO_'))return json({ok:true,matched:false});
   if(!await reconcileOrder(db,env,o))return err('Order não reconciliada; confira os dados no Mercado Pago.',503);
  }else await reconcilePayment(env.DB,env,await mp(env,'/v1/payments/'+id));
  return json({ok:true});
 }catch{return err('Não foi possível confirmar o pagamento.',503)}
}
export async function walletRoute(db,{path,method,body,user,env,origin}){
 const admin=path.startsWith('/api/admin/wallet'),base=admin?'/api/admin/wallet':'/api/private/wallet';
 if(admin?user.role!=='admin':user.role!=='private_client')return err('Acesso negado.',403);
 if(admin&&path===base+'/initialize'&&method==='POST'){if(!await one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='private_registration_limits'"))return err('Ative primeiro o módulo de clientes particulares.',409);await initWallet(db);return json({ok:true})}
 if(!await walletReady(db))return method==='GET'&&path===base?json({initialized:false,enabled:false,balance_cents:0,configured:false,ledger:[],topups:[]}):err('Carteira indisponível.',503);
 const cfg=await one(db,'SELECT * FROM wallet_settings WHERE id=1');
 const serverEnv=env;
 const status=await credentialStatus(db,serverEnv);
 try{env=await resolveCredentials(db,serverEnv)}catch{env={DB:db}}
 if(admin){
  if(path===base+'/credentials'&&method==='PUT'){
   try{return json(await saveCredentials(db,serverEnv,user,body))}catch(e){
    const allowed=['Chave de proteção do servidor indisponível.','Informe o Access Token de produção e a assinatura secreta.','Mercado Pago recusou a conexão. Confira o Access Token.','Use uma conta brasileira válida do Mercado Pago.','A conta recebedora já está vinculada. Troca de conta exige revisão das recargas.','A conta recebedora anterior precisa ser preservada.','A conta recebedora já está vinculada.'];
    return err(allowed.includes(e.message)?e.message:'Não foi possível salvar as credenciais. Confira os dados e tente novamente.',409);
   }
  }
  if(path===base+'/credentials/test'&&method==='POST'){
   if(!configured(env))return err('Salve as credenciais antes de testar.',409);
   try{const account=await checkAccount(env.MERCADO_PAGO_ACCESS_TOKEN);if(status.account_id&&account!==status.account_id)return err('Conta recebedora divergente.',409);return json({ok:true,account_id:account,webhook_verified:false})}catch{return err('Não foi possível conectar ao Mercado Pago. Confira o Access Token.',409)}
  }
  if(path===base&&method==='GET'){
   const clients=await all(db,"SELECT u.id,CASE WHEN substr(c.phone,1,12)='__deleted__:' THEN u.name||' (cadastro excluído)' ELSE u.name END AS name,CASE WHEN substr(c.phone,1,12)='__deleted__:' THEN '' ELSE c.phone END AS phone,coalesce((SELECT sum(amount_cents) FROM wallet_ledger WHERE user_id=u.id),0) AS balance_cents FROM private_clients c JOIN users u ON u.id=c.user_id ORDER BY u.name LIMIT 1000");
   const topups=await all(db,"SELECT t.id,t.user_id,u.name,t.amount_cents,t.status,t.payment_id,t.credited_cents,t.created_at FROM wallet_topups t JOIN users u ON u.id=t.user_id ORDER BY t.created_at DESC LIMIT 100");
   return json({initialized:true,...status,payment_api:'orders',last_order_webhook_at:await lastOrderHook(db),enabled:!!cfg.enabled,min_cents:cfg.min_cents,max_cents:cfg.max_cents,clients,topups});
  }
  if(path===base+'/settings'&&method==='PUT'){
   const min=cents(body.min),max=cents(body.max);if(min<100||max<min||max>100000)return err('Limites inválidos.');
   if(body.enabled===true&&!configured(env))return err('Configure as credenciais do Mercado Pago antes de ativar.',409);
   await q(db,'UPDATE wallet_settings SET enabled=?,min_cents=?,max_cents=? WHERE id=1',body.enabled===true?1:0,min,max).run();return json({ok:true});
  }
  const client=path.match(/^\/api\/admin\/wallet\/clients\/(\d+)$/);
  if(client&&method==='GET')return json({ledger:await all(db,'SELECT * FROM wallet_ledger WHERE user_id=? ORDER BY id DESC LIMIT 200',Number(client[1]))});
  if(client&&method==='POST'){
   const uid=Number(client[1]),amount=cents(body.amount)*(body.direction==='debit'?-1:1),reason=String(body.reason||'').trim().slice(0,250),key=String(body.key||'');
   if(!amount||Math.abs(amount)>100000||reason.length<5||!(/^[a-f0-9-]{36}$/.test(key))||!['credit','debit'].includes(body.direction))return err('Informe valor, motivo e operação válidos.');
   if(!await one(db,'SELECT user_id FROM private_clients WHERE user_id=?',uid))return err('Cliente inexistente.',404);
   try{await q(db,"INSERT INTO wallet_ledger(user_id,amount_cents,kind,actor_id,event_key,reason) VALUES(?,?,'admin_adjustment',?,?,?) ON CONFLICT(event_key) DO NOTHING",uid,amount,user.id,'admin:'+key,reason).run()}catch(e){if(String(e.message).includes('WALLET_INSUFFICIENT'))return err('Saldo insuficiente.',409);throw e}
   return json({ok:true});
  }
  return err('Rota não encontrada.',404);
 }
 if(!await one(db,'SELECT user_id FROM private_clients WHERE user_id=?',user.id))return err('Acesso negado.',403);
 if(path===base&&method==='GET'){
  const info=await walletInfo(db,user.id),ledger=await all(db,'SELECT id,amount_cents,kind,delivery_id,reason,created_at FROM wallet_ledger WHERE user_id=? ORDER BY id DESC LIMIT 100',user.id),topups=await all(db,'SELECT * FROM wallet_topups WHERE user_id=? ORDER BY created_at DESC LIMIT 20',user.id);
  return json({initialized:true,...info,configured:configured(env),min_cents:cfg.min_cents,max_cents:cfg.max_cents,ledger,topups:topups.map(publicTopup)});
 }
 if(path===base+'/topups'&&method==='POST'){
  if(!cfg.enabled||!configured(env))return err('Recargas ainda não estão disponíveis.',503);
  await ensureOrderTables(db);
  const amount=cents(body.amount),email=String(body.email||'').trim().toLowerCase(),doc=String(body.document||'').replace(/\D/g,''),key=String(body.key||'');
  if(amount<cfg.min_cents||amount>cfg.max_cents||!(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))||email.length>150||![11,14].includes(doc.length)||!(/^[a-f0-9-]{36}$/.test(key)))return err('Confira valor, e-mail e CPF/CNPJ.');
  let t=await one(db,'SELECT * FROM wallet_topups WHERE id=?',key);
  if(t&&t.user_id!==user.id)return err('Recarga inválida.',409);
  if(!t){
   const count=await one(db,"SELECT count(*) AS n FROM wallet_topups WHERE user_id=? AND created_at>datetime('now','-1 hour')",user.id);
   if(count.n>=6)return err('Limite de recargas recentes atingido.',429);
   await db.batch([q(db,'INSERT INTO wallet_topups(id,user_id,amount_cents,email,document_type,document_number) VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING',key,user.id,amount,email,doc.length===11?'CPF':'CNPJ',doc),q(db,'INSERT INTO wallet_order_intents(topup_id) SELECT id FROM wallet_topups WHERE id=? AND user_id=? AND changes()>0 ON CONFLICT(topup_id) DO NOTHING',key,user.id)]);
   t=await one(db,'SELECT * FROM wallet_topups WHERE id=? AND user_id=?',key,user.id);
  }
  if(!t||t.amount_cents!==amount||t.email!==email||t.document_number!==doc)return err('Recarga já registrada com outros dados.',409);
  try{
   if(await isOrderIntent(db,t.id)){
    const order=t.payment_id?await fetchOrder(env,t.payment_id):await mp(env,'/v1/orders',{method:'POST',headers:{'X-Idempotency-Key':key},body:JSON.stringify(orderPayload(t))});
    if(!orderId(order.id))return err('Order inválida.',409);
    const snapshot=t.payment_id?order:await fetchOrder(env,order.id);
    if(!await reconcileOrder(db,env,snapshot))return err('Order não corresponde à recarga ou aguarda processamento.',409);
    return json({topup:publicTopup(await one(db,'SELECT * FROM wallet_topups WHERE id=?',key))});
   }
   // Previously started legacy requests keep their original idempotency scope.
   const p=t.payment_id?await mp(env,'/v1/payments/'+encodeURIComponent(t.payment_id)):await mp(env,'/v1/payments',{method:'POST',headers:{'X-Idempotency-Key':key},body:JSON.stringify({transaction_amount:amount/100,description:'Crédito pré-pago CR Jornada Entregas',payment_method_id:'pix',external_reference:'CRJW_'+key,notification_url:origin+'/api/webhooks/mercadopago',payer:{email,identification:{type:t.document_type,number:doc}}})});
   if(!await reconcilePayment(db,env,p))return err('Pagamento não corresponde à recarga.',409);
   return json({topup:publicTopup(await one(db,'SELECT * FROM wallet_topups WHERE id=?',key))});
  }catch{return err('Recarga não confirmada. Use o mesmo pedido para tentar novamente.',503)}
 }
 const refresh=path.match(/^\/api\/private\/wallet\/topups\/([a-f0-9-]{36})$/);
 if(refresh&&method==='POST'){
  if(!configured(env))return err('Integração indisponível.',503);
  const t=await one(db,'SELECT * FROM wallet_topups WHERE id=? AND user_id=?',refresh[1],user.id);
  if(!t)return err('Recarga não encontrada.',404);
  if(!t.payment_id)return err('Recarga ainda não criada. Tente novamente pelo formulário.',409);
  try{if(orderId(t.payment_id)){if(!await reconcileOrder(db,env,await fetchOrder(env,t.payment_id)))return err('Pagamento aguarda conciliação.',409);}else if(!await reconcilePayment(db,env,await mp(env,'/v1/payments/'+encodeURIComponent(t.payment_id))))return err('Pagamento não corresponde à recarga.',409);return json({topup:publicTopup(await one(db,'SELECT * FROM wallet_topups WHERE id=?',t.id))})}catch{return err('Não foi possível consultar o pagamento.',503)}
 }
 return err('Rota não encontrada.',404);
}
