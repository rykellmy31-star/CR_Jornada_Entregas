import {payerEmail} from './courier-flow.js';
import {resolveCredentials,checkAccount} from './wallet-credentials.js';
import {orderPayload,orderSnapshot,orderId} from './wallet-orders.js';
const q=(db,s,...p)=>db.prepare(s).bind(...p),one=(db,s,...p)=>q(db,s,...p).first(),all=async(db,s,...p)=>(await q(db,s,...p).all()).results||[];
const json=(x,status=200)=>new Response(JSON.stringify(x),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
const err=(s,status=400)=>json({error:s},status);
const valid=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const text=(v,n)=>String(v??'').trim().slice(0,n);
const money=v=>{if(!/^\d{1,7}(\.\d{1,2})?$/.test(String(v)))throw Error('Valor inválido.');return Math.round(Number(v)*100)};
const exists=(db,t)=>one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name=?",t);
const schema=[
"CREATE TABLE IF NOT EXISTS courier_wallet_settings(id INTEGER PRIMARY KEY CHECK(id=1),enabled INTEGER NOT NULL DEFAULT 0,min_cents INTEGER NOT NULL DEFAULT 1000,days INTEGER NOT NULL DEFAULT 127,daily_limit INTEGER NOT NULL DEFAULT 3)",
"INSERT OR IGNORE INTO courier_wallet_settings(id) VALUES(1)",
"CREATE TABLE IF NOT EXISTS courier_wallet_pix(courier_id INTEGER PRIMARY KEY REFERENCES users(id),pix_key TEXT NOT NULL,receiver TEXT NOT NULL)",
"CREATE TABLE IF NOT EXISTS courier_charges(delivery_id INTEGER PRIMARY KEY REFERENCES deliveries(id),courier_id INTEGER NOT NULL REFERENCES users(id),key TEXT NOT NULL UNIQUE,method TEXT NOT NULL CHECK(method IN ('PIX','DINHEIRO')),amount_cents INTEGER NOT NULL CHECK(amount_cents>0),goods_cents INTEGER NOT NULL,fee_cents INTEGER NOT NULL,pay_cents INTEGER NOT NULL,status TEXT NOT NULL DEFAULT 'pending',order_id TEXT UNIQUE,email TEXT,document TEXT,qr_code TEXT,qr_base64 TEXT,received_cents INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL DEFAULT(datetime('now')),updated_at TEXT NOT NULL DEFAULT(datetime('now')))",
"CREATE TABLE IF NOT EXISTS courier_wallet_ledger(id INTEGER PRIMARY KEY AUTOINCREMENT,courier_id INTEGER NOT NULL REFERENCES users(id),delivery_id INTEGER REFERENCES deliveries(id),kind TEXT NOT NULL,amount_cents INTEGER NOT NULL,reference TEXT NOT NULL UNIQUE,created_at TEXT NOT NULL DEFAULT(datetime('now')))",
"CREATE INDEX IF NOT EXISTS courier_wallet_ledger_uid ON courier_wallet_ledger(courier_id,id)",
"CREATE TABLE IF NOT EXISTS courier_withdrawals(id TEXT PRIMARY KEY,courier_id INTEGER NOT NULL REFERENCES users(id),amount_cents INTEGER NOT NULL CHECK(amount_cents>0),pix_key TEXT NOT NULL,receiver TEXT NOT NULL,state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','approved','paid','rejected')),reference TEXT NOT NULL DEFAULT '',actor_id INTEGER REFERENCES users(id),receipt TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL DEFAULT(datetime('now')),updated_at TEXT NOT NULL DEFAULT(datetime('now')))",
"CREATE INDEX IF NOT EXISTS courier_withdrawals_uid ON courier_withdrawals(courier_id,state)",
"CREATE TRIGGER IF NOT EXISTS courier_wallet_reserve BEFORE INSERT ON courier_withdrawals BEGIN SELECT CASE WHEN NEW.amount_cents>coalesce((SELECT sum(amount_cents) FROM courier_wallet_ledger WHERE courier_id=NEW.courier_id),0)-coalesce((SELECT sum(amount_cents) FROM courier_withdrawals WHERE courier_id=NEW.courier_id AND state IN ('pending','approved')),0) THEN RAISE(ABORT,'COURIER_INSUFFICIENT') END; END",
"CREATE TRIGGER IF NOT EXISTS courier_wallet_paid AFTER UPDATE OF state ON courier_withdrawals WHEN OLD.state='approved' AND NEW.state='paid' BEGIN INSERT INTO courier_wallet_ledger(courier_id,kind,amount_cents,reference) VALUES(NEW.courier_id,'withdrawal',-NEW.amount_cents,'withdrawal:'||NEW.id); END",
"CREATE TRIGGER IF NOT EXISTS courier_wallet_guard BEFORE UPDATE ON deliveries WHEN EXISTS(SELECT 1 FROM courier_charges WHERE delivery_id=OLD.id) BEGIN SELECT CASE WHEN NEW.courier_user_id IS NOT OLD.courier_user_id OR NEW.final_delivery_fee IS NOT OLD.final_delivery_fee OR NEW.courier_pay IS NOT OLD.courier_pay OR NEW.payment_method IS NOT OLD.payment_method OR NEW.status='CANCELADA' OR (OLD.status='ENTREGUE' AND NEW.status<>'ENTREGUE') THEN RAISE(ABORT,'COURIER_CHARGE_LOCKED') END; END",
"CREATE TRIGGER IF NOT EXISTS courier_wallet_finish_guard BEFORE UPDATE OF status ON deliveries WHEN NEW.status='ENTREGUE' AND OLD.status<>'ENTREGUE' AND EXISTS(SELECT 1 FROM courier_wallet_settings WHERE enabled=1) AND EXISTS(SELECT 1 FROM private_orders WHERE delivery_id=NEW.id) AND NEW.payment_method IN ('PIX','DINHEIRO') BEGIN SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM courier_charges WHERE delivery_id=NEW.id AND courier_id=NEW.courier_user_id AND status='paid' AND received_cents=amount_cents) THEN RAISE(ABORT,'COURIER_PAYMENT_PENDING') END; END",
"CREATE TRIGGER IF NOT EXISTS courier_wallet_finish AFTER UPDATE OF status ON deliveries WHEN NEW.status='ENTREGUE' AND OLD.status<>'ENTREGUE' AND NEW.courier_user_id IS NOT NULL AND EXISTS(SELECT 1 FROM courier_wallet_settings WHERE enabled=1) BEGIN INSERT OR IGNORE INTO courier_wallet_ledger(courier_id,delivery_id,kind,amount_cents,reference) VALUES(NEW.courier_user_id,NEW.id,'earnings',CAST(round(NEW.courier_pay*100) AS INTEGER),'earn:'||NEW.id); INSERT OR IGNORE INTO courier_wallet_ledger(courier_id,delivery_id,kind,amount_cents,reference) SELECT courier_id,delivery_id,'reimbursement',goods_cents,'goods:'||delivery_id FROM courier_charges WHERE delivery_id=NEW.id AND goods_cents>0; INSERT OR IGNORE INTO courier_wallet_ledger(courier_id,delivery_id,kind,amount_cents,reference) SELECT courier_id,delivery_id,'cash_collected',-amount_cents,'cash:'||delivery_id FROM courier_charges WHERE delivery_id=NEW.id AND method='DINHEIRO' AND status='paid'; END",
"CREATE TRIGGER IF NOT EXISTS courier_wallet_earned_guard BEFORE UPDATE ON deliveries WHEN EXISTS(SELECT 1 FROM courier_wallet_ledger WHERE delivery_id=OLD.id) BEGIN SELECT CASE WHEN NEW.courier_user_id IS NOT OLD.courier_user_id OR NEW.courier_pay IS NOT OLD.courier_pay OR NEW.status<>'ENTREGUE' THEN RAISE(ABORT,'COURIER_CHARGE_LOCKED') END; END"
];
export async function courierWalletReady(db){return !!await exists(db,'courier_wallet_settings')}
async function init(db){if(!await courierWalletReady(db)){if(!await exists(db,'private_orders')||!await exists(db,'couriers'))return false;await db.batch(schema.map(s=>db.prepare(s)))}return true}
export async function courierWalletEnabled(db){return await courierWalletReady(db)&&!!(await one(db,'SELECT enabled FROM courier_wallet_settings WHERE id=1'))?.enabled}
export async function managedPayment(db,id){if(!await courierWalletReady(db))return false;return !!await one(db,'SELECT d.id FROM deliveries d JOIN private_orders p ON p.delivery_id=d.id WHERE d.id=? AND (EXISTS(SELECT 1 FROM courier_charges WHERE delivery_id=d.id) OR (EXISTS(SELECT 1 FROM courier_wallet_settings WHERE enabled=1) AND d.payment_method IN (\'PIX\',\'DINHEIRO\')))',id)}
export async function managedPaid(db,id){return !!(await one(db,"SELECT delivery_id FROM courier_charges WHERE delivery_id=? AND status='paid' AND received_cents=amount_cents",id))}
export async function managedCharges(db,ids){if(!ids.length||!await courierWalletReady(db))return new Map();const rows=await all(db,'SELECT delivery_id,method,status,amount_cents,received_cents FROM courier_charges WHERE delivery_id IN ('+ids.map(()=>'?').join(',')+')',...ids);return new Map(rows.map(r=>[r.delivery_id,r]))}
async function totals(db,id){const a=await one(db,'SELECT coalesce(sum(amount_cents),0) AS balance FROM courier_wallet_ledger WHERE courier_id=?',id),b=await one(db,"SELECT coalesce(sum(amount_cents),0) AS reserved FROM courier_withdrawals WHERE courier_id=? AND state IN ('pending','approved')",id);return {balance_cents:a.balance,reserved_cents:b.reserved,available_cents:Math.max(0,a.balance-b.reserved)}}
// New metadata is kept separately so old installations need no destructive migration.
async function ensurePixDetails(db){await db.batch([
 db.prepare("CREATE TABLE IF NOT EXISTS courier_pix_details(courier_id INTEGER PRIMARY KEY REFERENCES courier_wallet_pix(courier_id),key_type TEXT NOT NULL,bank TEXT NOT NULL)"),
 db.prepare("CREATE TABLE IF NOT EXISTS courier_withdrawal_pix_details(withdrawal_id TEXT PRIMARY KEY REFERENCES courier_withdrawals(id),key_type TEXT NOT NULL,bank TEXT NOT NULL)")
])}
function normalizePix(type,value){
 const raw=String(value??'').trim();if(!raw||raw.length>100)return '';
 if(type==='CPF'||type==='CNPJ'){if(!/^[\d./ -]+$/.test(raw))return '';const n=raw.replace(/\D/g,'');return n.length===(type==='CPF'?11:14)&&!/^(\d)\1+$/.test(n)?n:''}
 if(type==='EMAIL')return raw.length<=77&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw)?raw.toLowerCase():'';
 if(type==='PHONE'){if(!/^[+\d() -]+$/.test(raw))return '';let n=raw.replace(/\D/g,'');if(!raw.startsWith('+')&&[10,11].includes(n.length))n='55'+n;return /^55\d{10,11}$/.test(n)?'+'+n:''}
 if(type==='RANDOM')return /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(raw)?raw.toLowerCase():'';
 return '';
}
const uuid=v=>/^[a-f0-9-]{36}$/.test(v);
async function account(env){const c=await resolveCredentials(env.DB,env);if(!c.MERCADO_PAGO_ACCESS_TOKEN||!c.MERCADO_PAGO_WEBHOOK_SECRET)throw Error('Mercado Pago não configurado.');return c}
async function mp(env,path,opts={}){const r=await fetch('https://api.mercadopago.com'+path,{...opts,headers:{Authorization:'Bearer '+env.MERCADO_PAGO_ACCESS_TOKEN,'Content-Type':'application/json',...opts.headers},signal:AbortSignal.timeout(15000)});if(!r.ok)throw Error('Mercado Pago indisponível.');return r.json()}
const chargePublic=c=>({method:c.method,status:c.status,amount_cents:c.amount_cents,received_cents:c.received_cents,qr_code:c.qr_code,qr_base64:c.qr_base64});
export async function reconcileDeliveryOrder(db,env,o){
 if(!await courierWalletReady(db)||!String(o.external_reference||'').startsWith('CRJD_'))return false;
 const c=await one(db,"SELECT * FROM courier_charges WHERE key=? AND method='PIX'",o.external_reference.slice(5));if(!c)return false;
 const a=env.MERCADO_PAGO_ACCOUNT_ID||await checkAccount(env.MERCADO_PAGO_ACCESS_TOKEN);
 const v=orderSnapshot({...o,external_reference:'CRJO_'+c.key},money,a);
 if(!v||v.amount!==c.amount_cents||c.order_id&&c.order_id!==v.id)return false;
 const status=v.target===v.amount&&v.status==='approved'?'paid':v.target!==null&&v.target<v.amount?'reversed':v.status;
 // A reversal is terminal for this charge. Do not reinstate it from an older notification.
 await q(db,"UPDATE courier_charges SET order_id=?,status=?,received_cents=CASE WHEN ? IS NULL THEN received_cents ELSE ? END,qr_code=coalesce(?,qr_code),qr_base64=coalesce(?,qr_base64),updated_at=datetime('now') WHERE key=? AND (order_id IS NULL OR order_id=?) AND status<>'reversed' AND (status<>'paid' OR ?='reversed')",v.id,status,v.target,v.target,typeof v.qr.qr_code==='string'?v.qr.qr_code:null,typeof v.qr.qr_code_base64==='string'?v.qr.qr_code_base64:null,c.key,v.id,status).run();
 return true;
}
export async function courierChargeRoute(db,{id,user,method,body,env}){
 if(user.role!=='courier'||!await managedPayment(db,id))return err('Cobrança indisponível.',403);
 const d=await one(db,'SELECT * FROM deliveries WHERE id=? AND courier_user_id=?',id,user.id);if(!d)return err('Entrega não encontrada.',404);
 if(!['SAIU_PARA_ENTREGA','ENTREGUE'].includes(d.status))return err('Inicie a entrega antes de receber.',409);
 let c=await one(db,'SELECT * FROM courier_charges WHERE delivery_id=?',id);
 let goods=0;
 if(await exists(db,'shopping_orders')){const row=await one(db,'SELECT details_json,actual_cents FROM shopping_orders WHERE delivery_id=?',id);if(row){const p=JSON.parse(row.details_json).purchase;if(p.payment_flow!=='COD'||!valid(row.actual_cents,1,10000000))return err('Confira os produtos antes de cobrar.',409);goods=row.actual_cents;}}
 const fee=Math.round(d.final_delivery_fee*100),pay=Math.round(d.courier_pay*100),amount=goods+fee;
 if(!valid(amount,1,20000000)||!valid(pay,0,20000000))return err('Valor inválido.');
 if(method==='GET')return json({total_cents:c?.amount_cents??amount,charge:c?chargePublic(c):null});
 if(method!=='POST'||d.status==='ENTREGUE')return err('Entrega encerrada.',409);
 if(c&&body.method&&body.method!==c.method)return err('Já existe cobrança nesta forma de pagamento. Não cobre novamente.',409);
 if(!c){
  if(!['PIX','DINHEIRO'].includes(body.method)||body.amount_cents!==amount)return err('Confirme o valor atual.');
  const owner=await one(db,'SELECT user_id FROM private_orders WHERE delivery_id=?',id);
  const email=await payerEmail(db,owner?.user_id)||text(body.email,128).toLowerCase(),doc=String(body.document||'').replace(/\D/g,'');
  if(body.method==='PIX'&&(!email||email.length>128||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)))return err('O cliente precisa cadastrar o e-mail na área dele, em Acompanhar entrega. Depois gere o Pix novamente.',409);
  if(body.method==='PIX'&&doc&&![11,14].includes(doc.length))return err('Documento inválido.');
  if(body.method==='DINHEIRO'&&body.confirmed!==true)return err('Confirme o recebimento em dinheiro.');
  if(body.method==='PIX')await account(env);
  const key=crypto.randomUUID();
  await db.batch([q(db,"UPDATE deliveries SET payment_method=? WHERE id=? AND courier_user_id=? AND status='SAIU_PARA_ENTREGA' AND payment_method IN ('PIX','DINHEIRO') AND NOT EXISTS(SELECT 1 FROM courier_charges WHERE delivery_id=?)",body.method,id,user.id,id),q(db,"INSERT INTO courier_charges(delivery_id,courier_id,key,method,amount_cents,goods_cents,fee_cents,pay_cents,status,email,document,received_cents) SELECT id,?,?,?,?,?,?,?,?,?,?,? FROM deliveries WHERE id=? AND courier_user_id=? AND status='SAIU_PARA_ENTREGA' AND round(final_delivery_fee*100)=? AND round(courier_pay*100)=? AND payment_method=? ON CONFLICT(delivery_id) DO NOTHING",user.id,key,body.method,amount,goods,fee,pay,body.method==='DINHEIRO'?'paid':'pending',body.method==='PIX'?email:null,body.method==='PIX'?doc:null,body.method==='DINHEIRO'?amount:0,id,user.id,fee,pay,body.method)]);
  c=await one(db,'SELECT * FROM courier_charges WHERE delivery_id=?',id);if(!c||c.method!==body.method)return err('Cobrança alterada.',409);
 }
 if(c.method==='PIX'&&c.status!=='reversed'){
  try{const e=await account(env);let o;
   if(c.order_id)o=await mp(e,'/v1/orders/'+c.order_id);
   else{const payload=orderPayload({id:c.key,amount_cents:c.amount_cents,email:c.email,document_type:c.document?.length===11?'CPF':'CNPJ',document_number:c.document});if(!c.document)delete payload.payer.identification;payload.external_reference='CRJD_'+c.key;payload.description='CR Jornada Entregas';o=await mp(e,'/v1/orders',{method:'POST',headers:{'X-Idempotency-Key':c.key},body:JSON.stringify(payload)});if(!orderId(o.id))throw Error('Order inválida.');o=await mp(e,'/v1/orders/'+o.id)}
   if(!await reconcileDeliveryOrder(db,e,o))throw Error('Pagamento não conciliado.');
  }catch{return err('Não foi possível confirmar a cobrança. Use Verificar Pix para tentar novamente; não cobre por outro meio.',503)}
 }
 c=await one(db,'SELECT * FROM courier_charges WHERE delivery_id=?',id);
 return json({total_cents:c.amount_cents,charge:chargePublic(c)});
}
export async function courierWalletRoute(db,{path,method,body,user,env}){
 const admin=path.startsWith('/api/admin/'),base=admin?'/api/admin/courier-wallet':'/api/courier/wallet';
 if(user.role!==(admin?'admin':'courier'))return err('Acesso negado.',403);
 if(admin&&path===base+'/pending-count'&&method==='GET'&&!await courierWalletReady(db))return json({count:0});
 if(admin&&!await init(db))return err('Inicialize os clientes particulares e entregadores primeiro.',409);
 if(!await courierWalletReady(db))return json({enabled:false,initialized:false});
 const cfg=await one(db,'SELECT * FROM courier_wallet_settings WHERE id=1');
 if(admin&&path===base+'/pending-count'&&method==='GET'){const row=await one(db,"SELECT count(*) AS n FROM courier_withdrawals WHERE state IN ('pending','approved')");return json({count:row.n});}
 await ensurePixDetails(db);
 if(path===base&&method==='GET'){
  if(admin){const couriers=await all(db,'SELECT c.user_id,u.name FROM couriers c JOIN users u ON u.id=c.user_id ORDER BY u.name');
   for(const c of couriers)Object.assign(c,await totals(db,c.user_id));
   const withdrawals=await all(db,'SELECT w.id,w.courier_id,w.amount_cents,w.pix_key,w.receiver,p.key_type,p.bank,w.state,w.reference,w.actor_id,w.created_at,w.updated_at,length(w.receipt)>0 AS has_receipt,u.name FROM courier_withdrawals w JOIN users u ON u.id=w.courier_id LEFT JOIN courier_withdrawal_pix_details p ON p.withdrawal_id=w.id ORDER BY CASE WHEN state IN (\'pending\',\'approved\') THEN 0 ELSE 1 END,w.created_at DESC LIMIT 200');
   const charges=await all(db,'SELECT c.delivery_id,c.amount_cents,c.goods_cents,c.pay_cents,c.method,c.status,c.received_cents,c.updated_at,u.name FROM courier_charges c JOIN users u ON u.id=c.courier_id ORDER BY c.updated_at DESC LIMIT 100');
   return json({initialized:true,settings:cfg,couriers,withdrawals,charges});
  }
  return json({initialized:true,enabled:!!cfg.enabled,settings:cfg,...await totals(db,user.id),pix:await one(db,'SELECT w.pix_key,w.receiver,p.key_type,p.bank FROM courier_wallet_pix w LEFT JOIN courier_pix_details p ON p.courier_id=w.courier_id WHERE w.courier_id=?',user.id),ledger:await all(db,'SELECT * FROM courier_wallet_ledger WHERE courier_id=? ORDER BY id DESC LIMIT 200',user.id),withdrawals:await all(db,'SELECT w.id,w.amount_cents,w.state,w.reference,w.created_at,w.updated_at,w.pix_key,w.receiver,p.key_type,p.bank,length(w.receipt)>0 AS has_receipt FROM courier_withdrawals w LEFT JOIN courier_withdrawal_pix_details p ON p.withdrawal_id=w.id WHERE w.courier_id=? ORDER BY w.created_at DESC LIMIT 100',user.id)});
 }
 if(admin&&path===base+'/settings'&&method==='PUT'){
  if(typeof body.enabled!=='boolean'||!valid(body.min_cents,100,1000000)||!valid(body.days,1,127)||!valid(body.daily_limit,1,20))return err('Configuração inválida.');
  if(!!cfg.enabled!==body.enabled){
   if(body.enabled){if(!await exists(db,'wallet_settings'))return err('Inicialize a carteira de clientes e configure o Mercado Pago primeiro.',409);await account(env);}
   const r=await q(db,"UPDATE courier_wallet_settings SET enabled=?,min_cents=?,days=?,daily_limit=? WHERE id=1 AND NOT EXISTS(SELECT 1 FROM deliveries d JOIN private_orders p ON p.delivery_id=d.id WHERE d.status NOT IN ('ENTREGUE','CANCELADA'))",+body.enabled,body.min_cents,body.days,body.daily_limit).run();
   return r.meta?.changes?json({ok:true}):err('Conclua as entregas particulares em andamento antes de alterar a ativação.',409);
  }
  await q(db,'UPDATE courier_wallet_settings SET min_cents=?,days=?,daily_limit=? WHERE id=1',body.min_cents,body.days,body.daily_limit).run();return json({ok:true});
 }
 if(!admin&&path===base+'/pix'&&method==='PUT'){
  const type=String(body.key_type||''),key=normalizePix(type,body.pix_key),receiver=text(body.receiver,100),bank=text(body.bank,100);
  if(!key||receiver.length<2||bank.length<2)return err('Selecione o tipo de chave Pix, informe uma chave compatível, titular e instituição financeira.');
  await db.batch([q(db,'INSERT INTO courier_wallet_pix(courier_id,pix_key,receiver) VALUES(?,?,?) ON CONFLICT(courier_id) DO UPDATE SET pix_key=excluded.pix_key,receiver=excluded.receiver',user.id,key,receiver),q(db,'INSERT INTO courier_pix_details(courier_id,key_type,bank) VALUES(?,?,?) ON CONFLICT(courier_id) DO UPDATE SET key_type=excluded.key_type,bank=excluded.bank',user.id,type,bank)]);return json({ok:true});
 }
 if(path===base+'/withdrawals'&&method==='POST'){
  const uid=admin?Number(body.courier_id):user.id,key=text(body.key,36),amount=body.amount_cents;
  if(!uuid(key)||!valid(amount,1,100000000)||!await one(db,'SELECT user_id FROM couriers WHERE user_id=?',uid))return err('Solicitação inválida.');
  const previous=await one(db,'SELECT id,courier_id,amount_cents FROM courier_withdrawals WHERE id=?',key);if(previous)return previous.courier_id===uid&&previous.amount_cents===amount?json({ok:true,id:key}):err('Solicitação duplicada.',409);
  const pix=await one(db,'SELECT w.*,p.key_type,p.bank FROM courier_wallet_pix w LEFT JOIN courier_pix_details p ON p.courier_id=w.courier_id WHERE w.courier_id=?',uid);if(!pix?.key_type||!pix?.bank)return err('Complete o cadastro Pix do entregador: tipo, chave, titular e banco.');
  if(!admin){const day=new Date(Date.now()-10800000).getUTCDay();if(!(cfg.days&(1<<day))||amount<cfg.min_cents)return err('Saque fora das regras configuradas.',409);}
  try{const result=await db.batch([
   q(db,"INSERT INTO courier_withdrawals(id,courier_id,amount_cents,pix_key,receiver) SELECT ?,?,?,w.pix_key,w.receiver FROM courier_wallet_pix w JOIN courier_pix_details p ON p.courier_id=w.courier_id WHERE w.courier_id=? AND (?=1 OR (SELECT count(*) FROM courier_withdrawals WHERE courier_id=? AND date(created_at,'-3 hours')=date('now','-3 hours'))<(SELECT daily_limit FROM courier_wallet_settings WHERE id=1))",key,uid,amount,uid,+admin,uid),
   q(db,"INSERT INTO courier_withdrawal_pix_details(withdrawal_id,key_type,bank) SELECT w.id,p.key_type,p.bank FROM courier_withdrawals w JOIN courier_pix_details p ON p.courier_id=w.courier_id WHERE w.id=? AND changes()>0",key)
  ]);if(!result[0].meta?.changes)return err('Limite diário de solicitações atingido ou cadastro Pix incompleto.',409);}catch(e){if(String(e.message).includes('COURIER_INSUFFICIENT'))return err('Saldo disponível insuficiente.',409);throw e}
  return json({ok:true,id:key},201);
 }
 if(admin&&path===base+'/cash-settlement'&&method==='POST'){
  const uid=Number(body.courier_id),amount=body.amount_cents,key=text(body.key,36),ref=text(body.reference,200);
  if(!uuid(key)||!valid(amount,1,100000000)||ref.length<3||!await one(db,'SELECT user_id FROM couriers WHERE user_id=?',uid))return err('Dados inválidos.');
  const event='cash-settlement:'+key;
  const prev=await one(db,'SELECT courier_id,amount_cents FROM courier_wallet_ledger WHERE reference=?',event);
  if(prev)return prev.courier_id===uid&&prev.amount_cents===amount?json({ok:true}):err('Registro já utilizado.',409);
  const r=await q(db,"INSERT INTO courier_wallet_ledger(courier_id,kind,amount_cents,reference) SELECT ?,'cash_settlement',?,? WHERE coalesce((SELECT sum(amount_cents) FROM courier_wallet_ledger WHERE courier_id=?),0)<=-? ON CONFLICT(reference) DO NOTHING",uid,amount,event,uid,amount).run();
  return r.meta?.changes?json({ok:true}):err('Valor superior ao débito atual.',409);
 }
 const receiptPath=path.match(/^\/api\/(?:admin\/courier-wallet|courier\/wallet)\/withdrawals\/([a-f0-9-]{36})\/receipt$/);
 if(receiptPath&&method==='GET'){
  const r=await one(db,'SELECT receipt,courier_id FROM courier_withdrawals WHERE id=?',receiptPath[1]);if(!r||!r.receipt||!admin&&r.courier_id!==user.id)return err('Comprovante não encontrado.',404);return json({receipt:r.receipt});
 }
 const decision=path.match(/^\/api\/admin\/courier-wallet\/withdrawals\/([a-f0-9-]{36})$/);
 if(admin&&decision&&method==='POST'){
  const action=body.action,ref=text(body.reference,250),receipt=String(body.receipt||'');if(receipt&&(!/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(receipt)||receipt.length>160000))return err('Comprovante inválido.');if(!['approve','reject','paid'].includes(action)||action==='paid'&&ref.length<3)return err('Informe a referência do pagamento realizado.');
  const from=action==='paid'?"state='approved'":action==='approve'?"state='pending'":"state IN ('pending','approved')";
  try{const r=await q(db,"UPDATE courier_withdrawals SET state=?,reference=?,actor_id=?,receipt=CASE WHEN ?='paid' THEN ? ELSE receipt END,updated_at=datetime('now') WHERE id=? AND "+from,action==='approve'?'approved':action==='reject'?'rejected':'paid',ref,user.id,action,receipt,decision[1]).run();return r.meta?.changes?json({ok:true}):err('Solicitação já alterada.',409)}catch(e){if(String(e.message).includes('COURIER_INSUFFICIENT'))return err('Saldo insuficiente; revise antes de pagar.',409);throw e}
 }
 return err('Rota não encontrada.',404);
}
