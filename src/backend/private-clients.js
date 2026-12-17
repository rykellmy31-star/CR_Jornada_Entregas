import {pinInsert,clientPins} from './delivery-pin.js';
import {reservePreregistration} from './preregistration.js';
import {scheduleWelcome} from './customer-welcome.js';
import {serviceStatus,pausedResponse} from './service-control.js';
import {flowStages,payerEmail,savePayerEmail} from './courier-flow.js';
import {courierWalletEnabled} from './courier-wallet.js';
import {addressBookRoute} from './client-addresses.js';
import {shoppingEnabled,shoppingTotals,shoppingByDeliveries,shoppingReady} from './shopping.js';
import {submitDeliveryFeedback,reviewedDeliveryIds} from './feedback.js';
import {walletInfo} from './wallet.js';
import {learnedSearch} from './address-learning.js';
import {deliveryChat,chatSummary} from './delivery-chat.js';
import {generateSalt,hashPassword,generateSessionToken} from './crypto.js';
import {calculateFullStreetRoute,searchAddresses,reverseAddress} from './maps.js';
import {enqueueWhatsAppNotification} from './whatsapp.js';
import {sendPushToAudience} from './push.js';
import {distribute,processOffers,dispatchPolicy,ready as courierReady,counterList,decideCounter,liveTracking} from './couriers.js';
const schema=["CREATE TABLE IF NOT EXISTS private_settings (id INTEGER PRIMARY KEY CHECK(id=1), enabled INTEGER NOT NULL DEFAULT 0, group_id INTEGER REFERENCES pharmacies(id), pricing_json TEXT NOT NULL DEFAULT '{\"mode\":\"BAND\",\"fixed\":4,\"km_rate\":3,\"minimum\":0,\"max_km\":4,\"bands\":[{\"up_to\":4,\"price\":4}],\"extra_package\":0,\"max_packages\":5,\"medium_extra\":0,\"large_extra\":0,\"max_weight_kg\":10}')","INSERT OR IGNORE INTO private_settings(id) VALUES(1)","CREATE TABLE IF NOT EXISTS private_clients (user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, phone TEXT NOT NULL UNIQUE, approved INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT (datetime('now')))","CREATE TABLE IF NOT EXISTS private_quotes (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, details_json TEXT NOT NULL, expires_at TEXT NOT NULL)","CREATE INDEX IF NOT EXISTS idx_private_quotes_user ON private_quotes(user_id,expires_at)","CREATE TABLE IF NOT EXISTS private_orders (delivery_id INTEGER PRIMARY KEY REFERENCES deliveries(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id), pickup_address TEXT NOT NULL, pickup_contact TEXT NOT NULL, pickup_phone TEXT NOT NULL, package_count INTEGER NOT NULL, package_size TEXT NOT NULL, weight_kg REAL NOT NULL, package_description TEXT NOT NULL, price_json TEXT NOT NULL)","CREATE INDEX IF NOT EXISTS idx_private_orders_user ON private_orders(user_id,delivery_id)","CREATE TABLE IF NOT EXISTS private_registration_limits (bucket TEXT PRIMARY KEY, attempts INTEGER NOT NULL, expires_at TEXT NOT NULL)"];
const q=(db,s,...p)=>db.prepare(s).bind(...p);
const one=(db,s,...p)=>q(db,s,...p).first();
const all=async(db,s,...p)=>(await q(db,s,...p).all()).results||[];
const run=(db,s,...p)=>q(db,s,...p).run();
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'}});
const err=(error,status=400)=>json({error},status);
const n=x=>typeof x==='number'?x:typeof x==='string'&&x.trim()?Number(x.replace(',','.')):NaN;
const currency=x=>Math.round((x+Number.EPSILON)*100)/100;
const str=(x,max=160)=>String(x??'').trim().slice(0,max);
const phone=x=>{const d=String(x??'').replace(/\D/g,'');const p=d.length===10||d.length===11?'55'+d:d;return /^55\d{10,11}$/.test(p)?p:''};
export async function privateReady(db){return !!await one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='private_registration_limits'")}
async function cfg(db){return await privateReady(db)?await one(db,'SELECT * FROM private_settings WHERE id=1'):null}
export async function publicEnabled(db){return !!(await cfg(db))?.enabled}
export async function guestEnabled(db){const c=await cfg(db);return !!(c?.enabled&&c.group_id&&JSON.parse(c.pricing_json).allow_guest!==false)}
export async function privateProfile(db,id){return await privateReady(db)?await one(db,"SELECT c.user_id,c.phone,c.created_at,u.is_active AS approved FROM private_clients c JOIN users u ON u.id=c.user_id WHERE c.user_id=? AND substr(c.phone,1,12)<>'__deleted__:'",id):null}
export async function isInternalGroup(db,id){return Number((await cfg(db))?.group_id||0)===Number(id)&&Number(id)>0}
export async function privatePickup(db,id){return await privateReady(db)?await one(db,'SELECT pickup_address,pickup_contact,pickup_phone,package_count,package_size,weight_kg,package_description FROM private_orders WHERE delivery_id=?',id):null}
function checkNum(x,min,max){const v=n(x);if(!Number.isFinite(v)||v<min||v>max)throw Error('Valor numérico inválido.');return v}
export function normalizePricing(v){
 const mode=v.mode;if(!['FIXED','KM','MIXED','BAND','PACKAGE'].includes(mode))throw Error('Modalidade inválida.');
 const p={mode,allow_guest:v.allow_guest!==false,fixed:checkNum(v.fixed??0,0,100000),km_rate:checkNum(v.km_rate??0,0,10000),minimum:checkNum(v.minimum??0,0,100000),max_km:checkNum(v.max_km,0.1,100),extra_package:checkNum(v.extra_package??0,0,10000),max_packages:checkNum(v.max_packages??5,1,20),medium_extra:checkNum(v.medium_extra??0,0,10000),large_extra:checkNum(v.large_extra??0,0,10000),max_weight_kg:checkNum(v.max_weight_kg??10,0.1,30),bands:[]};
 if(!Number.isInteger(p.max_packages))throw Error('Quantidade máxima deve ser inteira.');
 if(mode==='BAND'){
  if(!Array.isArray(v.bands)||v.bands.length<1||v.bands.length>20)throw Error('Cadastre pelo menos uma faixa.');
  p.bands=v.bands.map(b=>({up_to:checkNum(b.up_to,0.1,100),price:checkNum(b.price,0.01,100000)})).sort((a,b)=>a.up_to-b.up_to);
  if(new Set(p.bands.map(b=>b.up_to)).size!==p.bands.length)throw Error('Limites de faixa repetidos.');
  p.max_km=p.bands.at(-1).up_to;
 }
 if((mode==='FIXED'||mode==='PACKAGE')&&p.fixed<=0)throw Error('Informe valor maior que zero.');
 if(mode==='KM'&&p.km_rate<=0)throw Error('Informe valor por km maior que zero.');
 if(mode==='MIXED'&&p.fixed+p.km_rate<=0)throw Error('Informe uma tarifa maior que zero.');
 return p;
}
export function pricePrivate(p,meters,count,size){
 if(!Number.isFinite(meters)||meters<=0||meters>p.max_km*1000+0.00001)throw Error('Distância fora da área de atendimento.');
 if(!Number.isInteger(count)||count<1||count>p.max_packages)throw Error('Quantidade de pacotes inválida.');
 if(!['SMALL','MEDIUM','LARGE'].includes(size))throw Error('Tamanho inválido.');
 const km=meters/1000;
 const base=p.mode==='BAND'?p.bands.find(b=>meters<=b.up_to*1000+0.00001)?.price:p.mode==='KM'?p.km_rate*km:p.mode==='MIXED'?p.fixed+p.km_rate*km:p.mode==='PACKAGE'?p.fixed*count:p.fixed;
 if(base===undefined)throw Error('Distância sem tarifa.');
 const extras=(p.mode==='PACKAGE'?0:(count-1)*p.extra_package)+count*(size==='MEDIUM'?p.medium_extra:size==='LARGE'?p.large_extra:0);
 return {base:currency(Math.max(base,p.minimum)),extras:currency(extras),total:currency(Math.max(base,p.minimum)+extras),km,mode:p.mode};
}
async function registrationBlocked(db,p){
 if(!await one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='private_client_registration_blocks'"))return false;
 return !!await one(db,'SELECT phone FROM private_client_registration_blocks WHERE phone=?',p);
}
const registrationDenied=()=>err('Não foi possível cadastrar este número. Entre em contato com a administração.',403);
export async function registerPrivate(db,body,ip,ctx){
 if(!await publicEnabled(db))return err('Cadastro de clientes ainda indisponível.',403);
 const p=phone(body.phone),name=str(body.name,100),password=String(body.password||'');
 if(!p||!name||password.length<10||password.length>128)return err('Informe nome, WhatsApp brasileiro e senha de 10 a 128 caracteres.');
 const bucket='signup:'+str(ip,100)+':'+new Date().toISOString().slice(0,13);
 await run(db,"DELETE FROM private_registration_limits WHERE expires_at<=datetime('now')");
 const result=await q(db,"INSERT INTO private_registration_limits(bucket,attempts,expires_at) VALUES(?,1,datetime('now','+2 hours')) ON CONFLICT(bucket) DO UPDATE SET attempts=attempts+1 RETURNING attempts",bucket).first();
 if(Number(result?.attempts)>5)return err('Muitas tentativas. Tente mais tarde.',429);
 if(await registrationBlocked(db,p))return registrationDenied();
 if(await one(db,'SELECT id FROM users WHERE lower(username)=?',p)||await one(db,'SELECT user_id FROM private_clients WHERE phone=?',p))return err('Este número já está cadastrado. Entre na sua conta.',409);
 const salt=generateSalt(),hash=await hashPassword(password,salt);
 try{await db.batch([q(db,"INSERT INTO users(role,name,username,password_hash,password_salt,permissions_json,is_active) VALUES('pharmacy',?,?,?,?, '{}',1)",name,p,hash,salt),q(db,'INSERT INTO private_clients(user_id,phone,approved) SELECT id,?,1 FROM users WHERE username=?',p,p)]);}
 catch(e){if(String(e.message).includes('CLIENT_REGISTRATION_BLOCKED')||await registrationBlocked(db,p))return registrationDenied();if(await one(db,'SELECT id FROM users WHERE lower(username)=?',p)||await one(db,'SELECT user_id FROM private_clients WHERE phone=?',p))return err('Este número já está cadastrado. Entre na sua conta.',409);throw e;}
 let preregistration=null;try{const client=await one(db,'SELECT user_id FROM private_clients WHERE phone=?',p);preregistration=await reservePreregistration(db,client.user_id)}catch(e){console.error('preregistration failed',e.message)}
 try{await scheduleWelcome(db,p,name,body.welcome_notice,ctx)}catch(e){console.error('customer welcome queue failed',e.message)}
 return json({ok:true,pending_approval:false,preregistration},201);
}
const GUEST_USERNAME='__crj_guest_service__';
async function guestUser(db,create=false){
 let u=await one(db,"SELECT id,name FROM users WHERE username=? AND is_active=0 AND role='pharmacy' AND pharmacy_id IS NULL",GUEST_USERNAME);
 if(!u&&create){
  const salt=generateSalt(),hash=await hashPassword(generateSessionToken(),salt);
  await run(db,"INSERT OR IGNORE INTO users(role,name,username,password_hash,password_salt,permissions_json,is_active) VALUES('pharmacy','Cliente avulso',?,?,?,'{}',0)",GUEST_USERNAME,hash,salt);
  u=await one(db,"SELECT id,name FROM users WHERE username=? AND is_active=0 AND role='pharmacy' AND pharmacy_id IS NULL",GUEST_USERNAME);
 }
 return u;
}
async function guestLimit(db,kind,value,max){
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(String(value))))).map(x=>x.toString(16).padStart(2,'0')).join('');
 const bucket='guest:'+kind+':'+digest+':'+new Date().toISOString().slice(0,13);
 const r=await q(db,"INSERT INTO private_registration_limits(bucket,attempts,expires_at) VALUES(?,1,datetime('now','+2 hours')) ON CONFLICT(bucket) DO UPDATE SET attempts=attempts+1 RETURNING attempts",bucket).first();
 return Number(r?.attempts)<=max;
}
export async function guestRoute(db,{path,method,body,origin,ip,onOfferChange}){
 if(method==='GET'&&path==='/api/guest/config'){
  const c=await cfg(db);
  if(!await guestEnabled(db))return err('Pedidos sem cadastro indisponíveis.',403);
  const p=JSON.parse(c.pricing_json);
  return json({enabled:true,approved:true,pricing:{max_packages:p.max_packages,max_weight_kg:p.max_weight_kg,max_km:p.max_km}});
 }
 if(method!=='POST'||!['/api/guest/quote','/api/guest/orders','/api/guest/track','/api/guest/chat','/api/guest/address','/api/guest/reverse','/api/guest/cancel','/api/guest/boost','/api/guest/counter','/api/guest/feedback'].includes(path))return err('Rota não encontrada.',404);
 if(!await privateReady(db))return err('Serviço indisponível.',503);
 if(path==='/api/guest/feedback'){
  const token=str(body.token,100);if(!/^crj_[0-9a-f]{64}$/.test(token))return err('Link inválido.',404);
  if(!await guestLimit(db,'feedback',ip,30))return err('Muitas tentativas.',429);
  const u=await guestUser(db);if(!u)return err('Pedido não encontrado.',404);
  const d=await one(db,'SELECT d.id FROM deliveries d JOIN private_orders o ON o.delivery_id=d.id WHERE d.idempotency_key=? AND o.user_id=?','PRIVATE_'+token,u.id);
  if(!d)return err('Pedido não encontrado.',404);
  return submitDeliveryFeedback(db,d.id,u.id,body);
 }
 if(path==='/api/guest/counter'){
  const token=str(body.token,100);if(!/^crj_[0-9a-f]{64}$/.test(token))return err('Link inválido.',404);
  if(!await guestLimit(db,'counter',ip,30))return err('Muitas tentativas.',429);
  const u=await guestUser(db);if(!u)return err('Pedido não encontrado.',404);
  const d=await one(db,'SELECT d.id FROM deliveries d JOIN private_orders o ON o.delivery_id=d.id WHERE d.idempotency_key=? AND o.user_id=?','PRIVATE_'+token,u.id);
  if(!d)return err('Pedido não encontrado.',404);
  return decideCounter(db,d.id,u.id,Number(body.proposal_id),body.decision,body.expected_total);
 }
 if(path==='/api/guest/boost'){
  const token=str(body.token,100);if(!/^crj_[0-9a-f]{64}$/.test(token))return err('Link inválido.',404);
  if(!await guestLimit(db,'boost',ip,30))return err('Muitas tentativas.',429);
  const u=await guestUser(db);if(!u)return err('Pedido não encontrado.',404);
  const d=await one(db,'SELECT d.id FROM deliveries d JOIN private_orders o ON o.delivery_id=d.id WHERE d.idempotency_key=? AND o.user_id=?','PRIVATE_'+token,u.id);
  if(!d)return err('Pedido não encontrado.',404);
  return boostPrivateOrder(db,d.id,u.id,body,origin,onOfferChange);
 }
 if(path==='/api/guest/cancel'){
  const token=str(body.token,100);
  if(!/^crj_[0-9a-f]{64}$/.test(token))return err('Link inválido.',404);
  if(!await guestLimit(db,'cancel',ip,30))return err('Muitas tentativas. Tente mais tarde.',429);
  const u=await guestUser(db);if(!u)return err('Pedido não encontrado.',404);
  const d=await one(db,'SELECT d.id,d.status,d.order_code FROM deliveries d JOIN private_orders o ON o.delivery_id=d.id WHERE d.idempotency_key=? AND o.user_id=?','PRIVATE_'+token,u.id);
  if(!d)return err('Pedido não encontrado.',404);
  return cancelPrivateOrder(db,d.id,u.id,'Cliente avulso',d.status);
 }
 if(path==='/api/guest/chat'){
  const token=str(body.token,100);if(!/^crj_[0-9a-f]{64}$/.test(token))return err('Link inválido.',404);
  if(!await guestLimit(db,'chat-ip',ip,3600)||!await guestLimit(db,'chat-token',token,1500))return err('Muitas consultas.',429);
  const u=await guestUser(db);if(!u)return err('Pedido não encontrado.',404);
  const d=await one(db,'SELECT d.id FROM deliveries d JOIN private_orders p ON p.delivery_id=d.id WHERE d.idempotency_key=? AND p.user_id=?','PRIVATE_'+token,u.id);
  if(!d)return err('Pedido não encontrado.',404);
  return deliveryChat(db,{id:d.id,side:'client',userId:u.id,token,body});
 }
 if(path==='/api/guest/track'){
  const token=str(body.token,100);
  if(!/^crj_[0-9a-f]{64}$/.test(token))return err('Link inválido.',404);
  if(!await guestLimit(db,'track',ip,3600)||!await guestLimit(db,'track-token',token,1000))return err('Muitas consultas. Tente mais tarde.',429);
  const u=await guestUser(db);if(!u)return err('Pedido não encontrado.',404);
  const d=await one(db,'SELECT d.id,d.order_code,d.status,d.final_delivery_fee,d.billed_distance_km,d.created_at,d.updated_at FROM deliveries d JOIN private_orders o ON o.delivery_id=d.id WHERE d.idempotency_key=? AND o.user_id=?','PRIVATE_'+token,u.id);
  await clientPins(db,[d]);
  return d?json({delivery:{...d,flow_stage:(await flowStages(db,[d.id])).get(d.id)||null,...await boostInfo(db,d),counteroffers:d.status==='AGUARDANDO_ATENDIMENTO'?await counterList(db,d.id):[],tracking:await liveTracking(db,d),chat:await chatSummary(db,d,'client'),reviewed:d.status==='ENTREGUE'&&(await reviewedDeliveryIds(db,[d.id])).has(d.id)}}):err('Pedido não encontrado.',404);
 }
 if(!await guestEnabled(db))return err('Pedidos sem cadastro indisponíveis.',403);
 if(path==='/api/guest/reverse'){
  if(!await guestLimit(db,'reverse',ip,40))return err('Muitas consultas. Tente mais tarde.',429);
  return reverseResponse(db,body);
 }
 if(path==='/api/guest/address'){
  if(!await guestLimit(db,'address',ip,30))return err('Muitas buscas. Tente novamente mais tarde.',429);
  const query=str(body.address,160);if(query.length<3)return err('Informe o endereço.');
  const city=await one(db,'SELECT city_default,state_default FROM api_configurations WHERE id=1');
  const learned=await learnedSearch(db,query);if(body.learned_only===true)return json({results:learned});const external=await searchAddresses(db,query,city?.city_default||'Itanhém',city?.state_default||'BA',{strict:true});return json({...external,results:[...learned,...external.results]});
 }
 const u=await guestUser(db,true);if(!u)return err('Serviço indisponível.',503);
 if(path==='/api/guest/quote'){
  const p=phone(body.pickup_phone);if(!p||!phone(body.customer_phone))return err('Informe os dois WhatsApps com DDD.');
  await run(db,"DELETE FROM private_registration_limits WHERE expires_at<=datetime('now')");
  if(!await guestLimit(db,'quote-ip',ip,30)||(p&&!await guestLimit(db,'quote-phone',p,12)))return err('Muitas cotações. Tente mais tarde.',429);
 }else{
  const key=str(body.quote_id,100);if(!/^crj_[0-9a-f]{64}$/.test(key))return err('Cotação inválida.');
  const existing=await one(db,'SELECT d.id,d.order_code FROM deliveries d JOIN private_orders o ON o.delivery_id=d.id WHERE d.idempotency_key=? AND o.user_id=?','PRIVATE_'+key,u.id);
  if(existing)await clientPins(db,[existing]);
  if(existing)return json({ok:true,delivery:existing,tracking_token:key,deduplicated:true});
  const quote=await one(db,"SELECT details_json FROM private_quotes WHERE id=? AND user_id=? AND expires_at>datetime('now')",key,u.id);
  if(!quote)return err('Cotação expirada. Calcule novamente.',409);
  const phone=JSON.parse(quote.details_json).d.pickup_phone;
  if(!await guestLimit(db,'order-ip',ip,10)||(phone&&!await guestLimit(db,'order-phone',phone,5)))return err('Limite de pedidos avulsos atingido. Tente mais tarde.',429);
 }
 return privateRoute(db,{path:path.replace('/api/guest/','/api/private/'),method,body,user:{...u,role:'private_client'},origin,guest:true,onOfferChange});
}
async function reverseResponse(db,body){
 try{
  const lat=checkNum(body.lat,-90,90),lng=checkNum(body.lng,-180,180);
  const center=await one(db,'SELECT default_lat,default_lng FROM api_configurations WHERE id=1');
  if(center&&(Math.abs(lat-Number(center.default_lat))>0.25||Math.abs(lng-Number(center.default_lng))>0.25))return err('Local fora da região atendida.');
  return json(await reverseAddress(db,lat,lng));
 }catch(e){return err(e.message)}
}
async function boostInfo(db,d,policy){
 const p=policy||await dispatchPolicy(db);
 const raw=String(d.created_at).replace(' ','T');
 const elapsed=Date.now()-Date.parse(raw.endsWith('Z')?raw:raw+'Z');
 return {boost_available:d.status==='AGUARDANDO_ATENDIMENTO'&&elapsed>=p.boost_after_minutes*60000,suggested_bonus:p.suggested_bonus,custom_bonus:!!p.custom_bonus,boost_after_minutes:p.boost_after_minutes};
}
async function boostPrivateOrder(db,id,userId,body,origin,onOfferChange){
 if((await shoppingByDeliveries(db,[id])).has(id))return err('Compras possuem valor fechado. Contate o suporte.',409);
 const policy=await dispatchPolicy(db),extra=n(body.extra),expected=n(body.expected_total);
 if(!Number.isFinite(extra)||extra<0.01||extra>100||Math.abs(extra*100-Math.round(extra*100))>1e-7||!Number.isFinite(expected)||expected<0)return err('Informe um valor adicional válido.');
 if(!policy.custom_bonus&&Math.abs(extra-policy.suggested_bonus)>0.0001)return err('Use o valor adicional sugerido.');
 const d=await one(db,"SELECT d.id,d.status,d.created_at,d.final_delivery_fee,CAST(json_extract(o.price_json,'$.price.total') AS REAL) AS original_fee FROM deliveries d JOIN private_orders o ON o.delivery_id=d.id WHERE d.id=? AND o.user_id=?",id,userId);
 if(!d)return err('Pedido não encontrado.',404);
 if(!(await boostInfo(db,d,policy)).boost_available)return err('A oferta ainda não pode ser aumentada ou já foi aceita.',409);
 if(!Number.isFinite(d.original_fee)||currency(d.final_delivery_fee-d.original_fee+extra)>100)return err('Limite de R$ 100,00 em adicionais atingido.');
 const result=await db.batch([q(db,"UPDATE deliveries SET final_delivery_fee=round(final_delivery_fee+?,2),updated_at=datetime('now') WHERE id=? AND status='AGUARDANDO_ATENDIMENTO' AND courier_user_id IS NULL AND round(final_delivery_fee,2)=? AND created_at<=datetime('now',?) AND EXISTS(SELECT 1 FROM private_orders WHERE delivery_id=deliveries.id AND user_id=?)",extra,id,currency(expected),'-'+policy.boost_after_minutes+' minutes',userId),q(db,"INSERT INTO delivery_status_history(delivery_id,previous_status,new_status,changed_by_user_id,changed_by_name,notes) SELECT ?,'AGUARDANDO_ATENDIMENTO','AGUARDANDO_ATENDIMENTO',?,'Cliente','Oferta aumentada em R$ '||? WHERE changes()>0",id,userId,extra.toFixed(2))]);
 if(!result[0]?.meta?.changes)return err('A oferta mudou. Atualize o pedido antes de tentar novamente.',409);
 if(await courierReady(db))try{
  await run(db,"DELETE FROM courier_offer_reminders WHERE offer_id IN (SELECT id FROM courier_offers WHERE delivery_id=?)",id);
  await distribute(db,id);await onOfferChange?.();await processOffers(db,origin);
 }catch(e){console.error('boost dispatch',e.message)}
 return json({ok:true,total:currency(expected+extra)});
}
async function cancelPrivateOrder(db,id,userId,name,knownStatus){
 if(knownStatus==='CANCELADA')return json({ok:true,status:'CANCELADA',already_cancelled:true});
 if(knownStatus&&knownStatus!=='AGUARDANDO_ATENDIMENTO')return err('O entregador já aceitou ou a entrega foi finalizada. Contate a administração.',409);
 const statements=[
  q(db,"UPDATE deliveries SET status='CANCELADA',final_delivery_fee=0,cancelled_at=datetime('now'),updated_at=datetime('now'),cancelled_by_user_id=?,cancel_reason='Cancelada pelo cliente' WHERE id=? AND status='AGUARDANDO_ATENDIMENTO' AND courier_user_id IS NULL AND EXISTS(SELECT 1 FROM private_orders WHERE delivery_id=deliveries.id AND user_id=?)",userId,id,userId),
  q(db,"INSERT INTO delivery_status_history(delivery_id,previous_status,new_status,changed_by_user_id,changed_by_name,notes) SELECT ?,'AGUARDANDO_ATENDIMENTO','CANCELADA',?,?,'Cancelada pelo cliente' WHERE changes()>0",id,userId,name),
  q(db,"INSERT INTO internal_notifications(target_role,type,title,message,delivery_id) SELECT 'admin','ENTREGA_CANCELADA','Encomenda cancelada','O cliente cancelou a solicitação.',? WHERE changes()>0",id)
 ];
 if(await one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='courier_offers'"))statements.push(q(db,"UPDATE courier_offers SET state='CLOSED' WHERE delivery_id=? AND state='OPEN' AND EXISTS(SELECT 1 FROM deliveries WHERE id=? AND status='CANCELADA')",id,id));
 const result=await db.batch(statements);
 if(!result[0]?.meta?.changes){
  const d=await one(db,'SELECT d.status FROM deliveries d JOIN private_orders o ON o.delivery_id=d.id WHERE d.id=? AND o.user_id=?',id,userId);
  if(d?.status==='CANCELADA')return json({ok:true,status:'CANCELADA',already_cancelled:true});
  if(!d)return err('Pedido não encontrado.',404);
  return err('O entregador já aceitou ou a entrega foi finalizada. Contate a administração.',409);
 }
 return json({ok:true,status:'CANCELADA'});
}
export async function privateRoute(db,{path,method,body,user,origin,guest=false,onOfferChange,shoppingQuote=null,shoppingRelease=null,shoppingDirect=false,shoppingWindow=null}){
 if(path.startsWith('/api/admin/private')){
  if(user.role!=='admin')return err('Acesso negado.',403);
  if(path==='/api/admin/private/initialize'&&method==='POST'){await db.batch(schema.map(s=>db.prepare(s)));return json({ok:true})}
  if(!await privateReady(db))return err('Módulo de clientes ainda não ativado.',503);
  if(path==='/api/admin/private/settings'&&method==='GET'){const c=await cfg(db);return json({enabled:!!c.enabled,pricing:JSON.parse(c.pricing_json)})}
  if(path==='/api/admin/private/settings'&&method==='PUT'){
   let pricing;try{pricing=normalizePricing(body.pricing||{})}catch(e){return err(e.message)}
   const current=await cfg(db);
   if(!current.group_id){
    const key='CRJ_INTERNAL_PRIVATE';
    await db.batch([q(db,"INSERT INTO pharmacies(trade_name,legal_name,document,billing_mode,fixed_delivery_fee,contract_status) SELECT 'Clientes particulares','Agrupador interno',?,'FIXED_PER_DELIVERY',0,'ATIVO' WHERE NOT EXISTS(SELECT 1 FROM pharmacies WHERE document=?)",key,key),q(db,'UPDATE private_settings SET group_id=(SELECT id FROM pharmacies WHERE document=? LIMIT 1) WHERE id=1',key)]);
   }
   await run(db,'UPDATE private_settings SET enabled=?,pricing_json=? WHERE id=1',body.enabled?1:0,JSON.stringify(pricing));
   return json({ok:true});
  }
  if(path==='/api/admin/private/clients'&&method==='GET')return json({clients:await all(db,"SELECT c.user_id,c.phone,u.is_active AS approved,c.created_at,u.name,u.is_active,(SELECT count(*) FROM private_orders o WHERE o.user_id=c.user_id) AS orders FROM private_clients c JOIN users u ON u.id=c.user_id WHERE substr(c.phone,1,12)<>'__deleted__:' ORDER BY c.created_at DESC")});
  const edit=path.match(/^\/api\/admin\/private\/clients\/(\d+)(\/permanent)?$/);
  if(edit&&method==='DELETE'){
   const id=Number(edit[1]);if(!await privateProfile(db,id))return err('Cliente não encontrado.',404);
   // Retain the technical identity referenced by deliveries, wallet and audit entries.
   // Remove the account from client access and release the original login number.
   const profile=await privateProfile(db,id);if(!profile)return err('Cliente não encontrado.',404);
   const marker='__deleted__:'+id+':'+generateSalt(8),salt=generateSalt(),hash=await hashPassword(generateSessionToken(),salt);
   const permanent=!!edit[2];
   const statements=[
    ...(permanent?[
     db.prepare("CREATE TABLE IF NOT EXISTS private_client_registration_blocks(phone TEXT PRIMARY KEY,blocked_at TEXT NOT NULL DEFAULT(datetime('now')),blocked_by INTEGER NOT NULL)"),
     db.prepare("CREATE TRIGGER IF NOT EXISTS private_client_registration_block_guard BEFORE INSERT ON private_clients WHEN EXISTS(SELECT 1 FROM private_client_registration_blocks WHERE phone=NEW.phone) BEGIN SELECT RAISE(ABORT,'CLIENT_REGISTRATION_BLOCKED'); END"),
     q(db,"INSERT OR IGNORE INTO private_client_registration_blocks(phone,blocked_by) SELECT phone,? FROM private_clients WHERE user_id=? AND phone=?",user.id,id,profile.phone)
    ]:[]),
    q(db,"UPDATE users SET username=?,is_active=0,password_hash=?,password_salt=?,email=NULL WHERE id=? AND EXISTS(SELECT 1 FROM private_clients WHERE user_id=users.id AND phone=?)",marker,hash,salt,id,profile.phone),
    q(db,"UPDATE private_clients SET phone=?,approved=0 WHERE user_id=? AND phone=?",marker,id,profile.phone),
    q(db,'DELETE FROM sessions WHERE user_id=?',id),
    q(db,"UPDATE notification_queue SET status='FAILED',attempts=max_attempts,last_error='Cadastro excluído',updated_at=datetime('now') WHERE idempotency_key=? AND status IN ('PENDING','FAILED')",'CLIENT_WELCOME_'+profile.phone)
   ];
   if(await one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='client_addresses'"))statements.push(q(db,'DELETE FROM client_addresses WHERE user_id=?',id));
   await db.batch(statements);
   return json({ok:true,registration_blocked:permanent});
  }
  if(edit&&!edit[2]&&method==='PUT'){
   const id=Number(edit[1]);if(!await privateProfile(db,id))return err('Cliente não encontrado.',404);
   if(typeof body.approved!=='boolean')return err('Informe a situação do cliente.');
   await db.batch([q(db,'UPDATE private_clients SET approved=? WHERE user_id=? AND substr(phone,1,12)<>\'__deleted__:\'',body.approved?1:0,id),q(db,'UPDATE users SET is_active=? WHERE id=? AND EXISTS(SELECT 1 FROM private_clients WHERE user_id=users.id AND substr(phone,1,12)<>\'__deleted__:\')',body.approved?1:0,id),...(!body.approved?[q(db,'DELETE FROM sessions WHERE user_id=?',id)]:[])]);
   return json({ok:true});
  }
  return err('Rota não encontrada.',404);
 }
 if(user.role!=='private_client')return err('Acesso negado.',403);
 const c=await cfg(db);if(!c)return err('Módulo indisponível.',503);
 const profile=guest?{approved:true}:await privateProfile(db,user.id);if(!profile)return err('Cadastro indisponível.',403);
 if(path==='/api/private/payment-profile'){
  if(guest||!profile?.approved)return err('Acesso negado.',403);
  if(method==='GET')return json({email:await payerEmail(db,user.id),required:await courierWalletEnabled(db)});
  if(method==='PUT'){const email=await savePayerEmail(db,user.id,body?.email);return email?json({ok:true,email}):err('Informe um e-mail válido.');}
 }
 if(/^\/api\/private\/addresses(?:\/|$)/.test(path)){if(guest||!profile?.approved)return err('Acesso negado.',403);return addressBookRoute(db,{path,method,body,user});}
 if(path==='/api/private/me'&&method==='GET'){const pricing=JSON.parse(c.pricing_json),service=await serviceStatus(db);return json({approved:!!profile.approved,enabled:!!c.enabled,pricing:service.enabled?pricing:{max_packages:pricing.max_packages,max_weight_kg:pricing.max_weight_kg,max_km:pricing.max_km},wallet:await walletInfo(db,user.id),shopping_enabled:await shoppingEnabled(db),deliveries_enabled:service.enabled});}
 if(path==='/api/private/orders'&&method==='GET'){
  const list=await all(db,'SELECT d.id,d.order_code,d.status,d.street,d.address_number,d.neighborhood,d.customer_name,d.final_delivery_fee,d.billed_distance_km,d.created_at,d.updated_at,o.pickup_address,o.package_count,o.package_size FROM private_orders o JOIN deliveries d ON d.id=o.delivery_id WHERE o.user_id=? ORDER BY d.id DESC LIMIT 100',user.id);
  await clientPins(db,list);
  const reviewed=await reviewedDeliveryIds(db,list.filter(d=>d.status==='ENTREGUE').map(d=>d.id));
  const purchases=await shoppingByDeliveries(db,list.map(d=>d.id));
  const stages=await flowStages(db,list.map(d=>d.id));const emailReady=!!await payerEmail(db,user.id);const managed=await courierWalletEnabled(db);
  const policy=await dispatchPolicy(db);const enriched=await Promise.all(list.map(async d=>({...d,flow_stage:stages.get(d.id)||null,payer_email_needed:managed&&!emailReady,reviewed:reviewed.has(d.id),purchase:purchases.get(d.id)||null,...await boostInfo(db,d,policy),counteroffers:d.status==='AGUARDANDO_ATENDIMENTO'?await counterList(db,d.id):[],tracking:await liveTracking(db,d),chat:await chatSummary(db,d,'client')})));return json({orders:enriched});
 }
 const feedback=path.match(/^\/api\/private\/orders\/(\d+)\/feedback$/);
 if(feedback&&method==='POST'){if(!profile?.approved)return err('Acesso negado.',403);return submitDeliveryFeedback(db,Number(feedback[1]),user.id,body)}
 const chat=path.match(/^\/api\/private\/orders\/(\d+)\/chat$/);
 if(chat&&method==='POST'){if(!profile?.approved)return err('Acesso negado.',403);return deliveryChat(db,{id:Number(chat[1]),side:'client',userId:user.id,body});}
 const counter=path.match(/^\/api\/private\/orders\/(\d+)\/counter$/);
 if(counter&&method==='POST'){if((await shoppingByDeliveries(db,[Number(counter[1])])).has(Number(counter[1])))return err('Compras possuem valor fechado.',409);if(!profile.approved)return err('Acesso negado.',403);return decideCounter(db,Number(counter[1]),user.id,Number(body.proposal_id),body.decision,body.expected_total)}
 const boost=path.match(/^\/api\/private\/orders\/(\d+)\/boost$/);
 if(boost&&method==='POST'){if(!profile.approved)return err('Acesso negado.',403);return boostPrivateOrder(db,Number(boost[1]),user.id,body,origin,onOfferChange)}
 if(!profile.approved||(!c.enabled&&!path.endsWith('/cancel')))return err('Novas solicitações indisponíveis. Contate o administrador.',403);
 if(path==='/api/private/reverse'&&method==='POST'){
  if(!await guestLimit(db,'client-reverse',user.id,40))return err('Muitas consultas. Tente mais tarde.',429);
  return reverseResponse(db,body);
 }
 if(path==='/api/private/address'&&method==='POST'){
  if(!await guestLimit(db,'client-address',user.id,40))return err('Muitas buscas. Tente mais tarde.',429);
  const query=str(body.address,160);if(query.length<3)return err('Informe o endereço.');
  const city=await one(db,'SELECT city_default,state_default FROM api_configurations WHERE id=1');const learned=await learnedSearch(db,query);if(body.learned_only===true)return json({results:learned});const external=await searchAddresses(db,query,city?.city_default||'Itanhém',city?.state_default||'BA',{strict:true});return json({...external,results:[...learned,...external.results]});
 }
 if(path==='/api/private/quote'&&method==='POST'){
  if(!(await serviceStatus(db)).enabled)return pausedResponse();
  try{
   const p=JSON.parse(c.pricing_json),count=checkNum(body.count,1,p.max_packages),simple=body.size===undefined&&body.weight===undefined&&body.package_description===undefined,weight=simple?0:checkNum(body.weight,0.1,p.max_weight_kg),size=simple?'SMALL':body.size;
   if(!Number.isInteger(count)||!['SMALL','MEDIUM','LARGE'].includes(size))throw Error('Pacotes inválidos.');
   if(body.payment_method==='CARTEIRA'&&(guest||!(await walletInfo(db,user.id)).enabled))return err('Carteira indisponível.',403);
   const d={pickup_address:str(body.pickup_address),pickup_contact:str(body.pickup_contact,100),pickup_phone:phone(body.pickup_phone),street:str(body.street),address_number:str(body.address_number,30)||'S/N',neighborhood:str(body.neighborhood,80),customer_name:str(body.customer_name,100),customer_phone:phone(body.customer_phone),package_description:str(body.package_description,180),count,weight,size,payment_method:['PIX','DINHEIRO','CARTEIRA'].includes(body.payment_method)?body.payment_method:'A_COMBINAR',originLat:checkNum(body.originLat,-90,90),originLng:checkNum(body.originLng,-180,180),destLat:checkNum(body.destLat,-90,90),destLng:checkNum(body.destLng,-180,180)};
   if(!d.pickup_address||!d.pickup_contact||!d.street||!d.customer_name)throw Error('Informe os endereços e os nomes de quem entrega e recebe.');
   if(!d.pickup_phone||!d.customer_phone)throw Error('Informe os dois WhatsApps com DDD.');
   const pickupNumber=str(body.pickup_number,30),destinationNumber=str(body.address_number,30);
   if(!/^\d+[A-Za-z0-9 ]*$/.test(pickupNumber)||!/^\d+[A-Za-z0-9 ]*$/.test(destinationNumber))throw Error('Informe o número dos imóveis de coleta e entrega.');
   d.pickup_address=d.pickup_address+', nº '+pickupNumber;d.address_number=destinationNumber;
   if(simple)d.size='UNSPECIFIED';
   const center=await one(db,'SELECT default_lat,default_lng FROM api_configurations WHERE id=1');
   if(center&&[[d.originLat,d.originLng],[d.destLat,d.destLng]].some(([lat,lng])=>Math.abs(lat-center.default_lat)>0.25||Math.abs(lng-center.default_lng)>0.25))throw Error('Endereço fora da região atendida.');
   await run(db,"DELETE FROM private_quotes WHERE expires_at<=datetime('now') AND user_id=?",user.id);
   const qcount=await one(db,"SELECT count(*) AS total FROM private_quotes WHERE user_id=? AND expires_at>datetime('now')",user.id);
   if(!guest&&Number(qcount.total)>=10)return err('Muitas cotações recentes. Tente novamente em alguns minutos.',429);
   const route=await calculateFullStreetRoute(db,{originLat:d.originLat,originLng:d.originLng,destLat:d.destLat,destLng:d.destLng});
   if(!route.ok)return err('Não foi possível calcular a rota real. Tente novamente.',503);
   const price=pricePrivate(p,Number(route.outbound_distance_meters),count,size),id=generateSessionToken();
   let purchase=null;if(shoppingQuote){if(guest||!await shoppingEnabled(db))return err('Modo Compra desativado.',403);purchase={...shoppingQuote,...shoppingTotals(shoppingQuote.subtotal_cents,shoppingQuote,Math.round(price.total*100))};d.package_description='Compra em '+purchase.store.name;price.extras=currency(price.extras+purchase.service_cents/100);price.total=currency((purchase.delivery_cents+purchase.service_cents)/100);}
   await run(db,"INSERT INTO private_quotes(id,user_id,details_json,expires_at) VALUES(?,?,?,datetime('now','+10 minutes'))",id,user.id,JSON.stringify({d,route,price,pricing:p,...(purchase?{purchase}:{})}));
   return json({quote_id:id,price,payment_method:d.payment_method,distance_km:price.km,geometry:route.outbound_geometry,expires_minutes:10,...(purchase?{purchase}:{})});
  }catch(e){return err(e.message)}
 }
 if(path==='/api/private/orders'&&method==='POST'){
  const key=str(body.quote_id,100),idem='PRIVATE_'+key;
  const previous=await one(db,'SELECT d.id,d.order_code FROM deliveries d JOIN private_orders o ON o.delivery_id=d.id WHERE d.idempotency_key=? AND o.user_id=?',idem,user.id);
  if(previous&&!shoppingRelease)await clientPins(db,[previous]);
  if(previous)return json({ok:true,delivery:previous,deduplicated:true,...(guest?{tracking_token:key}:{})});
  if(!(await serviceStatus(db)).enabled)return pausedResponse();
  const quote=shoppingRelease?await one(db,"SELECT details_json FROM shopping_orders WHERE id=? AND quote_id=? AND user_id=? AND state='pending' AND created_at>=datetime('now','-24 hours')",shoppingRelease.id,key,user.id):await one(db,"SELECT * FROM private_quotes WHERE id=? AND user_id=? AND expires_at>datetime('now')",key,user.id);
  if(!quote)return err('Cotação expirada ou compra já analisada.',409);
  const {d,route,price,pricing,purchase}=JSON.parse(quote.details_json);
  if(shoppingDirect&&purchase){purchase.payment_flow='COD';purchase.quoted_subtotal_cents=purchase.subtotal_cents;purchase.quoted_total_cents=purchase.total_cents;}
  if(!!purchase!==!!(shoppingRelease||shoppingDirect)||purchase&&!await shoppingEnabled(db))return err('Solicite a compra pelo Modo Compra.',409);
  if(!c.group_id)return err('Tarifas não configuradas.',503);
  if(d.payment_method==='CARTEIRA'){const w=await walletInfo(db,user.id);if(guest||!w.enabled||price.total<=0||w.balance_cents<Math.round(price.total*100))return err('Saldo insuficiente ou carteira indisponível.',409);}
  const code=(purchase?'#C':'#P')+generateSalt(8).toUpperCase();
  const fields=['order_code','pharmacy_id','requested_by_user_id','requested_by_name','customer_name','customer_phone','street','address_number','neighborhood','origin_lat','origin_lng','dest_lat','dest_lng','route_geometry_json','estimated_duration_minutes','routing_provider','payment_method','billing_mode','outbound_distance_meters','calculated_distance_meters','calculated_distance_km','billed_distance_meters','billed_distance_km','applied_rate','additional_fee','minimum_fee','final_delivery_fee','idempotency_key','merchandise_value'];
  const values=[code,c.group_id,user.id,guest?d.pickup_contact:user.name,d.customer_name,d.customer_phone,d.street,d.address_number,d.neighborhood,d.originLat,d.originLng,d.destLat,d.destLng,JSON.stringify(route.outbound_geometry||[]),route.estimated_duration_minutes,route.provider,d.payment_method==='CARTEIRA'?'JA_PAGO':d.payment_method,'FIXED_PER_DELIVERY',route.outbound_distance_meters,route.outbound_distance_meters,price.km,route.outbound_distance_meters,price.km,price.base,price.extras,pricing.minimum,price.total,idem,0];
  const insert=shoppingDirect?q(db,'INSERT INTO deliveries('+fields.join(',')+') SELECT '+fields.map(()=>'?').join(',')+" WHERE EXISTS(SELECT 1 FROM shopping_settings WHERE enabled=1) AND EXISTS(SELECT 1 FROM shopping_stores WHERE id=? AND enabled=1 AND hours=?) AND (? IS NULL OR unixepoch('now')*1000 < ?) AND NOT EXISTS(SELECT 1 FROM shopping_orders WHERE quote_id=?) ON CONFLICT(idempotency_key) DO NOTHING",...values,purchase.store.id,shoppingWindow?.hours??'',shoppingWindow?.close_at??null,shoppingWindow?.close_at??null,key):purchase?q(db,'INSERT INTO deliveries('+fields.join(',')+') SELECT '+fields.map(()=>'?').join(',')+" WHERE EXISTS(SELECT 1 FROM shopping_orders WHERE id=? AND quote_id=? AND user_id=? AND state='pending') AND EXISTS(SELECT 1 FROM shopping_settings WHERE enabled=1) ON CONFLICT(idempotency_key) DO NOTHING",...values,shoppingRelease.id,key,user.id):q(db,'INSERT INTO deliveries('+fields.join(',')+') VALUES('+fields.map(()=>'?').join(',')+') ON CONFLICT(idempotency_key) DO NOTHING',...values);
  await db.batch([insert,await pinInsert(db,code,idem),q(db,'INSERT OR IGNORE INTO private_orders(delivery_id,user_id,pickup_address,pickup_contact,pickup_phone,package_count,package_size,weight_kg,package_description,price_json) SELECT id,?,?,?,?,?,?,?,?,? FROM deliveries WHERE idempotency_key=?',user.id,d.pickup_address,d.pickup_contact,d.pickup_phone,d.count,d.size,d.weight,d.package_description,JSON.stringify({price,pricing,...(purchase?{purchase}: {})}),idem),q(db,"INSERT INTO delivery_status_history(delivery_id,new_status,changed_by_user_id,changed_by_name,notes) SELECT id,'AGUARDANDO_ATENDIMENTO',?,?,'Pedido particular' FROM deliveries WHERE order_code=?",user.id,user.name,code),q(db,"INSERT INTO internal_notifications(target_role,type,title,message,delivery_id) SELECT 'admin','NOVA_ENTREGA','Nova encomenda particular',?,id FROM deliveries WHERE order_code=?","Coleta e entrega cadastradas. Abra o pedido.",code),...(shoppingDirect?[q(db,"INSERT INTO shopping_orders(quote_id,user_id,store_id,details_json,delivery_id,state) SELECT ?,?,?,?,id,'released' FROM deliveries WHERE idempotency_key=? ON CONFLICT(quote_id) DO NOTHING",key,user.id,purchase.store.id,JSON.stringify({d,route,price,pricing,purchase}),idem)]:purchase?[q(db,"UPDATE shopping_orders SET state='released',delivery_id=(SELECT id FROM deliveries WHERE idempotency_key=?),reviewed_by=?,reviewed_at=datetime('now'),payment_reference=? WHERE id=? AND state='pending' AND EXISTS(SELECT 1 FROM deliveries WHERE idempotency_key=?)",idem,shoppingRelease.adminId,shoppingRelease.reference,shoppingRelease.id,idem)]:[])]);
  const created=await one(db,'SELECT d.id,d.order_code FROM deliveries d JOIN private_orders o ON o.delivery_id=d.id WHERE d.idempotency_key=? AND o.user_id=?',idem,user.id);
  if(!created)return err('Não foi possível registrar a entrega ou a compra mudou de situação.',409);
  if(created.order_code===code){
   const url='/admin?deliveryId='+created.id;
   try{const api=await one(db,'SELECT admin_whatsapp_number FROM api_configurations WHERE id=1');if(api?.admin_whatsapp_number)await enqueueWhatsAppNotification(db,{idempotencyKey:'NEW_DELIVERY_'+created.id,deliveryId:created.id,notificationType:'NOVA_ENTREGA',recipientNumber:api.admin_whatsapp_number,messageBody:'📦 Nova encomenda particular '+code+' · R$ '+price.total.toFixed(2)+'\n'+origin+url});await sendPushToAudience(db,{audience:{role:'admin'},notificationType:'NOVA_ENTREGA',deliveryId:created.id,payload:{title:'Nova encomenda '+code,body:'Toque para acompanhar.',url,deliveryId:created.id}})}catch(e){console.error('private notify',e.message)}
   try{await distribute(db,created.id);await onOfferChange?.();await processOffers(db,origin)}catch(e){console.error('private dispatch',e.message)}
  }
  if(!shoppingRelease)await clientPins(db,[created]);
  return json({ok:true,delivery:created,...(guest?{tracking_token:key}:{})},201);
 }
 const cancel=path.match(/^\/api\/private\/orders\/(\d+)\/cancel$/);
 if(cancel&&method==='POST')return cancelPrivateOrder(db,Number(cancel[1]),user.id,user.name);
 return err('Rota não encontrada.',404);
}
