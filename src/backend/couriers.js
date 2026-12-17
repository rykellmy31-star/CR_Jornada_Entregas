import {flagPins,pinError} from './delivery-pin.js';
import {area,rank} from './proximity.js';
import {trackingProfile,remainingRoute} from './tracking-profile.js';
import {courierHistory} from './courier-history.js';
import {arrive,flowStages} from './courier-flow.js';
import {courierWalletEnabled,managedCharges,managedPayment,managedPaid} from './courier-wallet.js';
import {shoppingByDeliveries,courierShoppingUpdate,shoppingCanCollect,shoppingCanDeliver,courierShoppingPayment} from './shopping.js';
import {recordObservation} from './address-learning.js';
import {deliveryChat,chatSummary} from './delivery-chat.js';
import {courierApproachRoute,calculateFullStreetRoute} from './maps.js';
import {generateSalt,hashPassword} from './crypto.js';
import {sendPushToAudience} from './push.js';
import {enqueueWhatsAppNotification,normalizeWhatsAppNumber,formatDeliveryWhatsAppMessage} from './whatsapp.js';
const P='AGUARDANDO_ATENDIMENTO';
const q=(db,s,...p)=>db.prepare(s).bind(...p);
const one=(db,s,...p)=>q(db,s,...p).first();
const all=async(db,s,...p)=>(await q(db,s,...p).all()).results||[];
const run=(db,s,...p)=>q(db,s,...p).run();
const ok=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'}});
const err=(error,status=400)=>ok({error},status);
const changed=r=>Number(r.meta?.changes||0);
const scopeSchema="CREATE TABLE IF NOT EXISTS courier_work_scope(user_id INTEGER PRIMARY KEY REFERENCES couriers(user_id) ON DELETE CASCADE,establishments_enabled INTEGER NOT NULL DEFAULT 1 CHECK(establishments_enabled IN (0,1)))";
async function ensureScope(db){if(!await one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='courier_work_scope'"))await db.prepare(scopeSchema).run()}
const establishments="coalesce((SELECT establishments_enabled FROM courier_work_scope WHERE user_id=c.user_id),1)";
const scopeEligible="("+establishments+"=1 OR EXISTS(SELECT 1 FROM pharmacies pp WHERE pp.id=d.pharmacy_id AND pp.document='CRJ_INTERNAL_PRIVATE'))";
const saveScope=(db,id,enabled)=>q(db,"INSERT INTO courier_work_scope(user_id,establishments_enabled) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET establishments_enabled=excluded.establishments_enabled",id,+enabled);
const basePay="CASE WHEN "+establishments+"=0 THEN 0 ELSE CASE c.pay_mode WHEN 'PER_KM' THEN round(c.pay_rate*d.billed_distance_km,2) WHEN 'FIXED' THEN c.pay_rate ELSE 0 END END";
const bonusSql="coalesce((SELECT max(0,round(d.final_delivery_fee-CAST(json_extract(po.price_json,'$.price.total') AS REAL),2)) FROM private_orders po WHERE po.delivery_id=d.id),0)";
const payoutSchema="CREATE TABLE IF NOT EXISTS courier_private_payout (user_id INTEGER PRIMARY KEY REFERENCES couriers(user_id) ON DELETE CASCADE, mode TEXT NOT NULL CHECK(mode IN ('CONTRACT','FULL','PERCENT','FIXED_FEE','INCLUDED')), fee REAL NOT NULL DEFAULT 0 CHECK(fee>=0 AND (mode!='PERCENT' OR fee<=100)))";
async function ensurePayout(db){if(!await one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='courier_private_payout'"))await db.prepare(payoutSchema).run()}
function payoutConfig(body,old={}){
 const mode=body.private_pay_mode??old.private_pay_mode??'CONTRACT';
 const raw=body.private_fee??old.private_fee??0;
 const fee=['PERCENT','FIXED_FEE'].includes(mode)?Number(String(raw).replace(',','.')):0;
 if(!['CONTRACT','FULL','PERCENT','FIXED_FEE','INCLUDED'].includes(mode)||!Number.isFinite(fee)||fee<0||fee>(mode==='PERCENT'?100:100000)||Math.abs(fee*100-Math.round(fee*100))>1e-7)return null;
 return {mode,fee};
}
const savePayout=(db,id,p)=>q(db,"INSERT INTO courier_private_payout(user_id,mode,fee) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET mode=excluded.mode,fee=excluded.fee",id,p.mode,p.fee);
const privateExists="EXISTS(SELECT 1 FROM private_orders po WHERE po.delivery_id=d.id)";
const privateMode="coalesce((SELECT mode FROM courier_private_payout WHERE user_id=c.user_id),'CONTRACT')";
const privateFee="coalesce((SELECT fee FROM courier_private_payout WHERE user_id=c.user_id),0)";
const originalFee="max(0,round(d.final_delivery_fee-("+bonusSql+"),2))";
const purchaseDelivery="(SELECT json_extract(po.price_json,'$.purchase.delivery_cents')/100.0 FROM private_orders po WHERE po.delivery_id=d.id)";
const purchaseDefault="(SELECT json_extract(po.price_json,'$.purchase.courier_cents')/100.0 FROM private_orders po WHERE po.delivery_id=d.id)";
const payoutBase="coalesce("+purchaseDelivery+","+originalFee+")";
const purchaseCOD="(SELECT json_extract(po.price_json,'$.purchase.payment_flow') FROM private_orders po WHERE po.delivery_id=d.id)='COD'";
const purchaseService="coalesce((SELECT json_extract(po.price_json,'$.purchase.service_cents')/100.0 FROM private_orders po WHERE po.delivery_id=d.id),0)";
async function payFor(db){
 await ensureScope(db);await ensurePayout(db);
 if(!await one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='private_orders'"))return basePay;
 const fallback="CASE WHEN "+purchaseCOD+" OR "+establishments+"=0 THEN "+payoutBase+" ELSE coalesce("+purchaseDefault+",("+basePay+")) END";
 return "CASE WHEN "+privateExists+" THEN round((CASE "+privateMode+" WHEN 'FULL' THEN "+payoutBase+" WHEN 'PERCENT' THEN max(0,"+payoutBase+"-round("+payoutBase+"*"+privateFee+"/100,2)) WHEN 'FIXED_FEE' THEN max(0,"+payoutBase+"-"+privateFee+") WHEN 'INCLUDED' THEN 0 ELSE ("+fallback+") END)+CASE WHEN "+purchaseCOD+" THEN "+purchaseService+" WHEN "+purchaseDelivery+" IS NULL THEN ("+bonusSql+") ELSE 0 END,2) ELSE ("+basePay+") END";
}
async function offerMeta(db){
 return await one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='private_orders'")?privateExists+" AS is_private,"+privateMode+" AS private_pay_mode":"0 AS is_private,'CONTRACT' AS private_pay_mode";
}
const dispatchSchema=["CREATE TABLE IF NOT EXISTS courier_dispatch_policy (id INTEGER PRIMARY KEY CHECK(id=1), sound_seconds INTEGER NOT NULL DEFAULT 30, push_seconds INTEGER NOT NULL DEFAULT 120, boost_after_minutes INTEGER NOT NULL DEFAULT 10, suggested_bonus REAL NOT NULL DEFAULT 0.5, custom_bonus INTEGER NOT NULL DEFAULT 1)","INSERT OR IGNORE INTO courier_dispatch_policy(id) VALUES(1)","CREATE TABLE IF NOT EXISTS courier_offer_reminders (offer_id INTEGER PRIMARY KEY REFERENCES courier_offers(id) ON DELETE CASCADE,last_attempt TEXT NOT NULL)"];
export async function dispatchPolicy(db){
 if(!await one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='courier_offer_reminders'"))await db.batch(dispatchSchema.map(s=>db.prepare(s)));
 return await one(db,'SELECT * FROM courier_dispatch_policy WHERE id=1');
}
const liveSchema="CREATE TABLE IF NOT EXISTS courier_live_location (user_id INTEGER PRIMARY KEY REFERENCES couriers(user_id) ON DELETE CASCADE,lat REAL NOT NULL,lng REAL NOT NULL,accuracy REAL NOT NULL,updated_at TEXT NOT NULL DEFAULT (datetime('now')))";
async function ensureLive(db){if(!await one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='courier_live_location'"))await db.prepare(liveSchema).run()}
export async function liveTracking(db,d){
 if(!['ENTREGA_ACEITA','PEDIDO_COLETADO','SAIU_PARA_ENTREGA'].includes(d.status))return null;
 await ensureLive(db);
 const row=await one(db,"SELECT d.origin_lat,d.origin_lng,d.dest_lat,d.dest_lng,d.route_geometry_json,d.routing_provider,l.lat,l.lng,l.accuracy,l.updated_at AS location_at FROM deliveries d LEFT JOIN courier_live_location l ON l.user_id=d.courier_user_id AND l.updated_at>=datetime('now','-90 seconds') AND l.updated_at>=d.accepted_at WHERE d.id=? AND d.status IN "+active+" AND d.courier_user_id IS NOT NULL",d.id);
 let geometry=[];if(row&&/^(osrm|openrouteservice)/.test(String(row.routing_provider||'')))try{const g=JSON.parse(row.route_geometry_json||'[]');if(Array.isArray(g)&&g.length<=20000)geometry=g.filter(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&Math.abs(p[0])<=90&&Math.abs(p[1])<=180)}catch{}
 const profile=row?await trackingProfile(db,d.id):null;
 const remaining=row&&profile&&d.status==='SAIU_PARA_ENTREGA'&&row.lat!=null&&row.lng!=null?remainingRoute(geometry,[row.lat,row.lng],profile.route_minutes):null;
 return row?{profile,remaining,route_geometry:geometry,pickup:row.origin_lat==null||row.origin_lng==null?null:[row.origin_lat,row.origin_lng],dropoff:row.dest_lat==null||row.dest_lng==null?null:[row.dest_lat,row.dest_lng],courier:row.lat==null||row.lng==null?null:{lat:row.lat,lng:row.lng,accuracy:row.accuracy,updated_at:row.location_at}}:null;
}
const counterSchema="CREATE TABLE IF NOT EXISTS courier_counteroffers (id INTEGER PRIMARY KEY AUTOINCREMENT, delivery_id INTEGER NOT NULL REFERENCES deliveries(id) ON DELETE CASCADE, courier_user_id INTEGER NOT NULL REFERENCES couriers(user_id), base_total REAL NOT NULL, base_pay REAL NOT NULL, desired_pay REAL NOT NULL, proposed_total REAL NOT NULL, state TEXT NOT NULL DEFAULT 'PENDING' CHECK(state IN ('PENDING','REJECTED','ACCEPTED')), created_at TEXT NOT NULL DEFAULT (datetime('now')), expires_at TEXT NOT NULL, UNIQUE(delivery_id,courier_user_id))";
async function ensureCounter(db){if(!await one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='courier_counteroffers'"))await db.prepare(counterSchema).run()}
const offerEligible="EXISTS(SELECT 1 FROM courier_offers o WHERE o.delivery_id=d.id AND o.courier_user_id=c.user_id AND o.state='OPEN' AND o.expires_at>datetime('now'))";
// Pending negotiation is not an unanswered delivery offer.
const quietCounter=pay=>"NOT EXISTS(SELECT 1 FROM courier_counteroffers k WHERE k.delivery_id=d.id AND k.courier_user_id=c.user_id AND k.state='PENDING' AND k.expires_at>datetime('now') AND k.base_total=round(d.final_delivery_fee,2) AND k.base_pay=round(("+pay+"),2))";
const counterLive="k.state='PENDING' AND k.expires_at>datetime('now') AND d.status='AGUARDANDO_ATENDIMENTO' AND d.courier_user_id IS NULL AND c.available=1 AND u.is_active=1 AND round(d.final_delivery_fee,2)=k.base_total AND "+offerEligible;
export async function counterList(db,id){
 if(!await ready(db))return [];
 await ensureCounter(db);const pay=await payFor(db);
 return all(db,"SELECT k.id,k.proposed_total,k.expires_at FROM courier_counteroffers k JOIN deliveries d ON d.id=k.delivery_id JOIN couriers c ON c.user_id=k.courier_user_id JOIN users u ON u.id=c.user_id WHERE k.delivery_id=? AND "+counterLive+" AND round(("+pay+"),2)=k.base_pay ORDER BY k.proposed_total,k.id",id);
}
export async function decideCounter(db,id,userId,proposalId,decision,expectedTotal){
 if(!await ready(db))return err('Proposta indisponível.',409);
 await ensureCounter(db);const pay=await payFor(db);
 if(!Number.isSafeInteger(proposalId)||proposalId<1||!['accept','reject'].includes(decision))return err('Proposta inválida.');
 const ownership="EXISTS(SELECT 1 FROM private_orders po WHERE po.delivery_id=d.id AND po.user_id=?)";
 if(decision==='reject'){
  const r=await run(db,"UPDATE courier_counteroffers SET state='REJECTED' WHERE id=? AND delivery_id=? AND state='PENDING' AND EXISTS(SELECT 1 FROM deliveries d WHERE d.id=? AND d.status='AGUARDANDO_ATENDIMENTO' AND "+ownership+")",proposalId,id,id,userId);
  if(!changed(r))return err('Proposta indisponível.',409);
  const k=await one(db,'SELECT courier_user_id FROM courier_counteroffers WHERE id=? AND delivery_id=?',proposalId,id);
  if(k)try{await sendPushToAudience(db,{audience:{userId:k.courier_user_id},notificationType:'CONTRAPROPOSTA_RECUSADA',deliveryId:id,payload:{title:'Contraproposta recusada',body:'O cliente recusou o novo valor. Confira a corrida.',url:'/?deliveryId='+id,deliveryId:id,tag:'counter-rejected-'+proposalId}})}catch(e){console.error('counter rejection notification',e.message)}
  return ok({ok:true});
 }
 const amount=Number(expectedTotal);if(expectedTotal===null||expectedTotal===undefined||!Number.isFinite(amount)||amount<0)return err('Confirme o valor da proposta.');
 const k=await one(db,'SELECT k.*,u.name FROM courier_counteroffers k JOIN users u ON u.id=k.courier_user_id WHERE k.id=? AND k.delivery_id=?',proposalId,id);
 if(!k||k.proposed_total!==amount)return err('Proposta indisponível ou valor alterado.',409);
 const result=await db.batch([
  q(db,"UPDATE deliveries AS d SET courier_user_id=?,courier_pay=?,final_delivery_fee=?,status='ENTREGA_ACEITA',accepted_at=datetime('now'),updated_at=datetime('now') WHERE d.id=? AND "+ownership+" AND EXISTS(SELECT 1 FROM courier_counteroffers k JOIN couriers c ON c.user_id=k.courier_user_id JOIN users u ON u.id=c.user_id WHERE k.id=? AND k.delivery_id=d.id AND "+counterLive+" AND round(("+pay+"),2)=k.base_pay AND k.proposed_total=?)",k.courier_user_id,k.desired_pay,k.proposed_total,id,userId,proposalId,amount),
  q(db,"UPDATE courier_counteroffers SET state='ACCEPTED' WHERE id=? AND changes()>0",proposalId),
  q(db,"INSERT INTO delivery_status_history(delivery_id,previous_status,new_status,changed_by_user_id,changed_by_name,notes) SELECT ?,'AGUARDANDO_ATENDIMENTO','ENTREGA_ACEITA',?,'Cliente','Contraproposta aceita: R$ '||? WHERE changes()>0",id,userId,k.proposed_total.toFixed(2)),
  q(db,"UPDATE courier_offers SET state=CASE WHEN courier_user_id=? THEN 'ACCEPTED' ELSE 'CLOSED' END WHERE delivery_id=? AND state='OPEN' AND changes()>0",k.courier_user_id,id)
 ]);
 if(!changed(result[0]))return err('A proposta mudou ou outro entregador já aceitou. Atualize a tela.',409);
 try{await run(db,"INSERT INTO internal_notifications(target_role,type,title,message,delivery_id) VALUES('admin','ENTREGA_ACEITA','Contraproposta aceita','Cliente confirmou o novo valor.',?)",id);await sendPushToAudience(db,{audience:{userId:k.courier_user_id},notificationType:'CONTRAPROPOSTA_ACEITA',deliveryId:id,payload:{title:'Proposta aceita!',body:'O cliente confirmou. Abra suas entregas.',url:'/?deliveryId='+id,deliveryId:id}})}catch(e){console.error('counter notification',e.message)}
 return ok({ok:true,total:k.proposed_total});
}
const active="('ENTREGA_ACEITA','PEDIDO_COLETADO','SAIU_PARA_ENTREGA')";
export async function ready(db){return Boolean(await one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='courier_offers'"))}
export async function isCourier(db,id){return await ready(db)&&Boolean(await one(db,'SELECT user_id FROM couriers WHERE user_id=?',id))}
async function settings(db){return one(db,'SELECT * FROM courier_settings WHERE id=1')}
async function ensureDeclines(db){await db.prepare("CREATE TABLE IF NOT EXISTS courier_offer_declines(delivery_id INTEGER NOT NULL REFERENCES deliveries(id) ON DELETE CASCADE,user_id INTEGER NOT NULL REFERENCES couriers(user_id) ON DELETE CASCADE,PRIMARY KEY(delivery_id,user_id))").run()}
async function offer(db,id,uid,cfg){await ensureScope(db);await ensureDeclines(db);if(!await one(db,'SELECT d.id FROM deliveries d JOIN couriers c ON c.user_id=? WHERE d.id=? AND '+scopeEligible,uid,id))return;if(await one(db,'SELECT 1 FROM courier_offer_declines WHERE delivery_id=? AND user_id=?',id,uid))return;await run(db,"INSERT INTO courier_offers(delivery_id,courier_user_id,whatsapp_at,expires_at) SELECT ?,?,datetime('now',?),datetime('now',?) WHERE EXISTS(SELECT 1 FROM deliveries WHERE id=? AND status='AGUARDANDO_ATENDIMENTO' AND courier_user_id IS NULL) AND (?<>'AUTO' OR NOT EXISTS(SELECT 1 FROM courier_offers WHERE delivery_id=? AND state='OPEN' AND expires_at>datetime('now'))) ON CONFLICT(delivery_id,courier_user_id) DO UPDATE SET state='OPEN',expires_at=excluded.expires_at,whatsapp_at=CASE WHEN courier_offers.whatsapp_state='PENDING' THEN excluded.whatsapp_at ELSE courier_offers.whatsapp_at END WHERE courier_offers.state IN ('EXPIRED','CLOSED')",id,uid,'+'+cfg.whatsapp_delay_seconds+' seconds','+'+Math.max(cfg.mode==='FREE'?180:30,cfg.offer_timeout_seconds)+' seconds',id,cfg.mode,id)}
export async function distribute(db,id){
 if(!await ready(db))return;
 const cfg=await settings(db);if(!cfg||cfg.mode==='MANUAL')return;await ensureScope(db);await ensureDeclines(db);
 if(cfg.mode==='AUTO'&&await one(db,"SELECT id FROM courier_offers WHERE delivery_id=? AND state='OPEN' AND expires_at>datetime('now')",id))return;
 let list=await all(db,"SELECT c.user_id,EXISTS(SELECT 1 FROM courier_offers prev WHERE prev.delivery_id=? AND prev.courier_user_id=c.user_id) AS tried,(SELECT count(*) FROM deliveries d WHERE d.courier_user_id=c.user_id AND d.status IN "+active+")+(SELECT count(*) FROM courier_offers o WHERE o.courier_user_id=c.user_id AND o.state='OPEN') AS workload FROM couriers c JOIN users u ON u.id=c.user_id WHERE c.available=1 AND u.is_active=1 AND EXISTS(SELECT 1 FROM deliveries d WHERE d.id=? AND "+scopeEligible+") AND NOT EXISTS(SELECT 1 FROM courier_offers o WHERE o.delivery_id=? AND o.courier_user_id=c.user_id AND o.state IN ('OPEN','ACCEPTED')) AND NOT EXISTS(SELECT 1 FROM courier_offer_declines r WHERE r.delivery_id=? AND r.user_id=c.user_id) ORDER BY "+(cfg.mode==='AUTO'?"coalesce((SELECT expires_at FROM courier_offers prev WHERE prev.delivery_id=? AND prev.courier_user_id=c.user_id),''),workload,c.user_id":"workload,c.user_id"),id,...(cfg.mode==='AUTO'?[id,id,id,id]:[id,id,id]));
 if(cfg.mode==='AUTO')list=await rank(db,id,list).catch(()=>list);
 for(const c of (cfg.mode==='AUTO'?list.slice(0,1):list))await offer(db,id,c.user_id,cfg);
}
export async function processOffers(db,origin){
 if(!await ready(db))return;
 await ensureDeclines(db);await ensureCounter(db);const policy=await dispatchPolicy(db),pay=await payFor(db),meta=await offerMeta(db),dispatch=await settings(db);
 if(dispatch.mode==='FREE')await run(db,"UPDATE courier_offers SET expires_at=datetime('now',?) WHERE state='OPEN' AND expires_at<datetime('now','+120 seconds') AND EXISTS(SELECT 1 FROM deliveries d JOIN couriers c ON c.user_id=courier_offers.courier_user_id JOIN users u ON u.id=c.user_id WHERE d.id=courier_offers.delivery_id AND d.status='AGUARDANDO_ATENDIMENTO' AND d.courier_user_id IS NULL AND c.available=1 AND u.is_active=1)",'+'+Math.max(dispatch.offer_timeout_seconds,180)+' seconds');
 await run(db,"UPDATE courier_offers SET state='CLOSED' WHERE state='OPEN' AND NOT EXISTS(SELECT 1 FROM deliveries d JOIN couriers c ON c.user_id=courier_offers.courier_user_id WHERE d.id=courier_offers.delivery_id AND "+scopeEligible+")");
 await ensureLive(db);await run(db,"DELETE FROM courier_live_location WHERE updated_at<datetime('now','-3 minutes') OR NOT EXISTS(SELECT 1 FROM deliveries d WHERE d.courier_user_id=courier_live_location.user_id AND d.status IN "+active+")");
 const old=await all(db,"SELECT DISTINCT delivery_id FROM courier_offers WHERE state='OPEN' AND expires_at<=datetime('now')");
 await run(db,"UPDATE courier_offers SET state='EXPIRED' WHERE state='OPEN' AND (expires_at<=datetime('now') OR NOT EXISTS(SELECT 1 FROM couriers c JOIN users u ON u.id=c.user_id WHERE c.user_id=courier_offers.courier_user_id AND c.available=1 AND u.is_active=1))");
 await run(db,"UPDATE courier_offers SET state='CLOSED' WHERE state='OPEN' AND NOT EXISTS(SELECT 1 FROM deliveries d WHERE d.id=courier_offers.delivery_id AND d.status='AGUARDANDO_ATENDIMENTO' AND d.courier_user_id IS NULL)");
 for(const o of old){
  if(!await one(db,'SELECT id FROM deliveries WHERE id=? AND status=? AND courier_user_id IS NULL',o.delivery_id,P))continue;
  if(!await one(db,"SELECT id FROM courier_offers WHERE delivery_id=? AND state='OPEN'",o.delivery_id))await distribute(db,o.delivery_id);
  if(!await one(db,"SELECT id FROM courier_offers WHERE delivery_id=? AND state='OPEN'",o.delivery_id))await run(db,"INSERT INTO internal_notifications(target_role,type,title,message,delivery_id) SELECT 'admin','SEM_ACEITE','Entrega sem aceite','Distribua manualmente.',? WHERE NOT EXISTS(SELECT 1 FROM internal_notifications WHERE type='SEM_ACEITE' AND delivery_id=?)",o.delivery_id,o.delivery_id);
 }
 if(dispatch.mode!=='MANUAL'){
  const pending=await all(db,"SELECT d.id FROM deliveries d WHERE d.status='AGUARDANDO_ATENDIMENTO' AND d.courier_user_id IS NULL AND ("+(dispatch.mode==='FREE'?"EXISTS(SELECT 1 FROM couriers c JOIN users u ON u.id=c.user_id WHERE c.available=1 AND u.is_active=1 AND "+scopeEligible+" AND NOT EXISTS(SELECT 1 FROM courier_offers o WHERE o.delivery_id=d.id AND o.courier_user_id=c.user_id AND o.state='OPEN') AND NOT EXISTS(SELECT 1 FROM courier_offer_declines r WHERE r.delivery_id=d.id AND r.user_id=c.user_id))":"NOT EXISTS(SELECT 1 FROM courier_offers o WHERE o.delivery_id=d.id AND o.state='OPEN')")+") ORDER BY d.id LIMIT 50");
  for(const d of pending)await distribute(db,d.id);
 }else{
  const pending=await all(db,"SELECT d.id,(SELECT o.courier_user_id FROM courier_offers o WHERE o.delivery_id=d.id ORDER BY o.id DESC LIMIT 1) AS uid FROM deliveries d WHERE d.status='AGUARDANDO_ATENDIMENTO' AND d.courier_user_id IS NULL AND NOT EXISTS(SELECT 1 FROM courier_offers o WHERE o.delivery_id=d.id AND o.state='OPEN') AND EXISTS(SELECT 1 FROM courier_offers o WHERE o.delivery_id=d.id) LIMIT 50");
  for(const d of pending)if(await one(db,"SELECT c.user_id FROM couriers c JOIN users u ON u.id=c.user_id WHERE c.user_id=? AND c.available=1 AND u.is_active=1",d.uid))await offer(db,d.id,d.uid,dispatch);
 }

 const cfg=await one(db,'SELECT public_base_url,whatsapp_message_template FROM api_configurations WHERE id=1');
 const base=String(cfg?.public_base_url||origin||'').replace(/\/$/,'');
 const list=await all(db,"SELECT o.*,c.whatsapp,c.push_enabled,c.whatsapp_enabled,d.order_code,d.billed_distance_km,d.payment_method,d.street,d.address_number,d.neighborhood,d.merchandise_value,d.final_delivery_fee,d.billing_mode,d.created_at,p.trade_name AS pharmacy_name,"+pay+" AS courier_pay,"+meta+" FROM courier_offers o JOIN couriers c ON c.user_id=o.courier_user_id JOIN users u ON u.id=c.user_id JOIN deliveries d ON d.id=o.delivery_id JOIN pharmacies p ON p.id=d.pharmacy_id WHERE o.state='OPEN' AND o.expires_at>datetime('now') AND c.available=1 AND u.is_active=1 AND d.status='AGUARDANDO_ATENDIMENTO' AND d.courier_user_id IS NULL AND "+scopeEligible+" AND "+quietCounter(pay)+" AND ((c.push_enabled=1 AND NOT EXISTS(SELECT 1 FROM courier_offer_reminders r WHERE r.offer_id=o.id AND r.last_attempt>datetime('now',?))) OR (o.whatsapp_state='PENDING' AND o.whatsapp_at<=datetime('now'))) ORDER BY coalesce((SELECT last_attempt FROM courier_offer_reminders r WHERE r.offer_id=o.id),''),o.id LIMIT 30",'-'+policy.push_seconds+' seconds');
 const purchases=await shoppingByDeliveries(db,list.map(o=>o.delivery_id));
 for(const o of list){
  const purchase=purchases.get(o.delivery_id),kind=purchase?'MODO COMPRA':o.is_private?'ENTREGA PARTICULAR':'ENTREGA DE ESTABELECIMENTO';
  const source=purchase?.store?.name||(o.is_private?(String((await one(db,'SELECT pickup_address FROM private_orders WHERE delivery_id=?',o.delivery_id))?.pickup_address||'').trim()||'Endereço de retirada não informado'):o.pharmacy_name);
  const path='/entregador?deliveryId='+o.delivery_id,body=kind+' · '+source+' • '+Number(o.billed_distance_km).toFixed(1)+' km • '+(Number(o.courier_pay)>0?'Você recebe R$ '+Number(o.courier_pay).toFixed(2):'Sem repasse adicional')+'. Abra para aceitar.';
  if(o.push_enabled&&changed(await run(db,"INSERT INTO courier_offer_reminders(offer_id,last_attempt) SELECT o.id,datetime('now') FROM courier_offers o JOIN deliveries d ON d.id=o.delivery_id JOIN couriers c ON c.user_id=o.courier_user_id JOIN users u ON u.id=c.user_id WHERE o.id=? AND o.state='OPEN' AND o.expires_at>datetime('now') AND d.status='AGUARDANDO_ATENDIMENTO' AND d.courier_user_id IS NULL AND c.available=1 AND c.push_enabled=1 AND u.is_active=1 AND "+scopeEligible+" AND "+quietCounter(pay)+" ON CONFLICT(offer_id) DO UPDATE SET last_attempt=excluded.last_attempt WHERE courier_offer_reminders.last_attempt<=datetime('now',?)",o.id,'-'+policy.push_seconds+' seconds'))){
   let s='SKIPPED';if(o.push_enabled)try{const r=await sendPushToAudience(db,{audience:{userId:o.courier_user_id},notificationType:'OFERTA_ENTREGA',deliveryId:o.delivery_id,payload:{title:'🏍️ '+kind+' '+o.order_code,body,url:path,deliveryId:o.delivery_id,tag:'offer-'+o.delivery_id,urgency:'high',renotify:true,ttl:120}});s=r.sent?'SENT':'FAILED'}catch(e){s='FAILED';console.error(e.message)}
   await run(db,'UPDATE courier_offers SET push_state=? WHERE id=?',s,o.id);
  }
  if(o.whatsapp_state==='PENDING'&&base&&changed(await run(db,"UPDATE courier_offers SET whatsapp_state='PROCESSING' WHERE id=? AND whatsapp_state='PENDING' AND state='OPEN' AND whatsapp_at<=datetime('now') AND expires_at>datetime('now') AND EXISTS(SELECT 1 FROM deliveries WHERE id=courier_offers.delivery_id AND status='AGUARDANDO_ATENDIMENTO' AND courier_user_id IS NULL)",o.id))){
   let s='SKIPPED';if(o.whatsapp_enabled&&normalizeWhatsAppNumber(o.whatsapp))try{await enqueueWhatsAppNotification(db,{idempotencyKey:'COURIER_OFFER_'+o.id,deliveryId:o.delivery_id,notificationType:'OFERTA_ENTREGA',recipientNumber:o.whatsapp,messageBody:formatDeliveryWhatsAppMessage({template:cfg?.whatsapp_message_template,deliveryType:kind,courierPay:o.courier_pay,pharmacyName:source,orderCode:o.order_code,customerName:'Cliente da entrega',addressText:[o.street,o.address_number].filter(Boolean).join(', ')+(o.neighborhood?' - '+o.neighborhood:''),distanceKm:o.billed_distance_km,billingMode:o.billing_mode,deliveryFee:o.is_private?o.final_delivery_fee:o.courier_pay,merchandiseValue:o.merchandise_value,paymentMethod:o.payment_method,createdAtTime:new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(String(o.created_at).replace(' ','T')+(/Z$|[+-]\d{2}:?\d{2}$/.test(String(o.created_at))?'':'Z'))),deliveryLink:base+path})});s='QUEUED'}catch(e){s='FAILED';console.error(e.message)}
   await run(db,'UPDATE courier_offers SET whatsapp_state=? WHERE id=?',s,o.id);
  }
 }
}
async function notify(db,d,u,status){
 await run(db,'INSERT INTO delivery_status_history(delivery_id,previous_status,new_status,changed_by_user_id,changed_by_name,notes) VALUES(?,?,?,?,?,?)',d.id,d.status,status,u.id,u.name,'Atualização pelo entregador');
 await run(db,"INSERT INTO internal_notifications(target_role,target_pharmacy_id,type,title,message,delivery_id) VALUES('pharmacy',?,'STATUS_ENTREGA',?,?,?)",d.pharmacy_id,'Pedido '+d.order_code+': '+status.replaceAll('_',' '),'Acompanhe no painel.',d.id);
 try{await sendPushToAudience(db,{audience:{role:'pharmacy',pharmacyId:d.pharmacy_id},notificationType:'STATUS_ENTREGA',deliveryId:d.id,payload:{title:'Atualização '+d.order_code,body:status.replaceAll('_',' '),url:'/?deliveryId='+d.id,deliveryId:d.id}})}catch(e){console.error(e.message)}
}
export const NATIVE_DEFAULTS=Object.freeze({tone:'standard',vibration:'standard',online_color:'#009568',offline_color:'#70757E',bubble_top:'CR',bubble_bottom:'ENTREGAS',offer_title:'Nova entrega',gps_capture_seconds:15,gps_moving_seconds:10,gps_stopped_seconds:30});
export function nativePreferences(body={}){
 const out={...NATIVE_DEFAULTS};
 for(const k of Object.keys(out)){
  if(!Object.hasOwn(body,k))continue;
  const v=body[k];if(k==='tone'||k==='vibration'){if(!['standard','gentle','strong'].includes(v))throw Error('Perfil inválido: '+k);}
  else if(k.endsWith('_color')){if(typeof v!=='string'||!/^#[0-9a-f]{6}$/i.test(v))throw Error('Cor inválida.');}
  else if(['bubble_top','bubble_bottom','offer_title'].includes(k)){if(typeof v!=='string'||v.trim().length<1||v.length>(k==='offer_title'?40:10)||/[\x00-\x1f\x7f]/.test(v))throw Error('Texto inválido: '+k);}
  else {const ranges={gps_capture_seconds:[5,30],gps_moving_seconds:[10,30],gps_stopped_seconds:[30,60]},[lo,hi]=ranges[k];if(!Number.isInteger(v)||v<lo||v>hi)throw Error('Intervalo inválido: '+k);}
  out[k]=typeof v==='string'?v.trim():v;
 }
 return out;
}
async function nativeConfig(db){
 const exists=await one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='courier_native_config'");
 if(!exists)return {...NATIVE_DEFAULTS};
 const row=await one(db,'SELECT config_json FROM courier_native_config WHERE id=1');
 try{return nativePreferences(JSON.parse(row?.config_json||'{}'))}catch{return {...NATIVE_DEFAULTS}}
}

export async function route(db,{path,method,body,user,origin,live=false,params}){
 if(path==='/api/admin/couriers/native-config'){
  if(user.role!=='admin')return err('Acesso negado.',403);
  if(method==='GET')return ok({config:await nativeConfig(db),defaults:NATIVE_DEFAULTS});
  if(method==='PUT'){
   let config;try{config=nativePreferences({...await nativeConfig(db),...body});}catch(e){return err(e.message);}
   await db.prepare("CREATE TABLE IF NOT EXISTS courier_native_config (id INTEGER PRIMARY KEY CHECK(id=1),config_json TEXT NOT NULL)").run();
   await run(db,'INSERT INTO courier_native_config(id,config_json) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET config_json=excluded.config_json',JSON.stringify(config));
   return ok({ok:true,config});
  }
  return err('Método inválido.',405);
 }
 if(path==='/api/admin/couriers/initialize'&&method==='POST'){
  if(user.role!=='admin')return err('Acesso negado.',403);
  if(await ready(db))return ok({ok:true,already:true});
  const cols=await all(db,'PRAGMA table_info(deliveries)');
  const existing=new Set(cols.map(c=>c.name));
  const statements=["CREATE TABLE IF NOT EXISTS couriers (\n user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,\n whatsapp TEXT NOT NULL DEFAULT '',\n available INTEGER NOT NULL DEFAULT 0 CHECK(available IN (0,1)),\n pay_mode TEXT NOT NULL DEFAULT 'FIXED' CHECK(pay_mode IN ('FIXED','PER_KM','MONTHLY')),\n pay_rate REAL NOT NULL DEFAULT 0 CHECK(pay_rate>=0),\n push_enabled INTEGER NOT NULL DEFAULT 1,\n whatsapp_enabled INTEGER NOT NULL DEFAULT 1,\n updated_at TEXT NOT NULL DEFAULT (datetime('now'))\n)","ALTER TABLE deliveries ADD COLUMN courier_user_id INTEGER REFERENCES users(id)","ALTER TABLE deliveries ADD COLUMN courier_pay REAL NOT NULL DEFAULT 0","CREATE INDEX IF NOT EXISTS idx_deliveries_courier ON deliveries(courier_user_id,status)","CREATE TABLE IF NOT EXISTS courier_settings (\n id INTEGER PRIMARY KEY CHECK(id=1),\n mode TEXT NOT NULL DEFAULT 'MANUAL' CHECK(mode IN ('MANUAL','AUTO','FREE')),\n whatsapp_delay_seconds INTEGER NOT NULL DEFAULT 30 CHECK(whatsapp_delay_seconds BETWEEN 0 AND 3600),\n offer_timeout_seconds INTEGER NOT NULL DEFAULT 180 CHECK(offer_timeout_seconds BETWEEN 30 AND 3600)\n)","INSERT OR IGNORE INTO courier_settings(id) VALUES(1)","CREATE TABLE IF NOT EXISTS courier_offers (\n id INTEGER PRIMARY KEY AUTOINCREMENT,\n delivery_id INTEGER NOT NULL REFERENCES deliveries(id) ON DELETE CASCADE,\n courier_user_id INTEGER NOT NULL REFERENCES couriers(user_id),\n state TEXT NOT NULL DEFAULT 'OPEN' CHECK(state IN ('OPEN','ACCEPTED','CLOSED','EXPIRED')),\n push_state TEXT NOT NULL DEFAULT 'PENDING',\n whatsapp_state TEXT NOT NULL DEFAULT 'PENDING',\n whatsapp_at TEXT NOT NULL,\n expires_at TEXT NOT NULL,\n created_at TEXT NOT NULL DEFAULT (datetime('now')),\n UNIQUE(delivery_id,courier_user_id)\n)","CREATE INDEX IF NOT EXISTS idx_courier_offers_state ON courier_offers(state,whatsapp_at,expires_at)"].filter(s=>!s.startsWith('ALTER TABLE deliveries ADD COLUMN')||!existing.has(s.split(/\s+/)[5]));
  try{await db.batch(statements.map(s=>db.prepare(s)))}catch(e){if(!await ready(db))throw e}
  return ok({ok:true});
 }
 if(!await ready(db))return err('Migração 0003 pendente no banco D1.',503);
 const policy=await dispatchPolicy(db),pay=await payFor(db),meta=await offerMeta(db);
 if(path.startsWith('/api/admin/couriers')){
  if(user.role!=='admin')return err('Acesso negado.',403);
  if(path==='/api/admin/couriers/settings'){
   if(method==='GET')return ok({settings:{...await settings(db),...policy}});
   if(method==='PUT'){const m=body.mode,d=Number(body.whatsapp_delay_seconds),t=Number(body.offer_timeout_seconds);if(!['MANUAL','AUTO','FREE'].includes(m)||!Number.isInteger(d)||!Number.isInteger(t)||d<0||t<30||t>3600||d>=t)return err('Configuração inválida.');const sound=Number(body.sound_seconds??policy.sound_seconds),push=Number(body.push_seconds??policy.push_seconds),after=Number(body.boost_after_minutes??policy.boost_after_minutes),bonus=Number(body.suggested_bonus??policy.suggested_bonus),custom=body.custom_bonus===undefined?policy.custom_bonus:Number(Boolean(body.custom_bonus));if(!Number.isInteger(sound)||sound<15||sound>600||!Number.isInteger(push)||push<120||push>3600||!Number.isInteger(after)||after<1||after>120||!Number.isFinite(bonus)||bonus<0.01||bonus>100||Math.abs(bonus*100-Math.round(bonus*100))>1e-7)return err('Configuração de alertas ou adicional inválida.');await db.batch([q(db,'UPDATE courier_settings SET mode=?,whatsapp_delay_seconds=?,offer_timeout_seconds=? WHERE id=1',m,d,t),q(db,'UPDATE courier_dispatch_policy SET sound_seconds=?,push_seconds=?,boost_after_minutes=?,suggested_bonus=?,custom_bonus=? WHERE id=1',sound,push,after,bonus,custom)]);return ok({ok:true})}
  }
  if(path==='/api/admin/couriers'&&method==='GET')return ok({couriers:await all(db,"SELECT c.*,u.name,u.username,u.is_active,coalesce(r.mode,'CONTRACT') AS private_pay_mode,coalesce(r.fee,0) AS private_fee,"+establishments+" AS establishments_enabled,(SELECT count(*) FROM deliveries d WHERE d.courier_user_id=u.id AND d.status='ENTREGUE') AS completed,(SELECT coalesce(sum(d.courier_pay),0) FROM deliveries d WHERE d.courier_user_id=u.id AND d.status='ENTREGUE') AS earnings FROM couriers c JOIN users u ON u.id=c.user_id LEFT JOIN courier_private_payout r ON r.user_id=c.user_id ORDER BY u.name"),deliveries:await all(db,"SELECT d.id,d.order_code,d.status,d.courier_user_id,p.trade_name AS pharmacy_name FROM deliveries d JOIN pharmacies p ON p.id=d.pharmacy_id WHERE d.status NOT IN ('ENTREGUE','CANCELADA') ORDER BY d.id DESC")});
  if(path==='/api/admin/couriers'&&method==='POST'){
   const name=String(body.name||'').trim(),username=String(body.username||'').trim().toLowerCase(),password=String(body.password||''),phone=normalizeWhatsAppNumber(body.whatsapp||''),mode=body.pay_mode||'FIXED',rate=Number(String(body.pay_rate??0).replace(',','.'));
   if(!name||!username||password.length<10||!phone||!['FIXED','PER_KM','MONTHLY'].includes(mode)||!Number.isFinite(rate)||rate<0)return err('Informe nome, login, WhatsApp, senha de 10 caracteres e valor válido.');
   if(body.establishments_enabled!==undefined&&typeof body.establishments_enabled!=='boolean')return err('Remuneração dos estabelecimentos inválida.');
   const payout=payoutConfig(body);if(!payout)return err('Repasse particular inválido.');
   if(await one(db,'SELECT id FROM users WHERE lower(username)=?',username))return err('Login já cadastrado.',409);
   const salt=generateSalt(),hash=await hashPassword(password,salt);
   await db.batch([q(db,"INSERT INTO users(role,pharmacy_id,name,username,password_hash,password_salt,permissions_json) VALUES('pharmacy',NULL,?,?,?,?, '{}')",name,username,hash,salt),q(db,'INSERT INTO couriers(user_id,whatsapp,pay_mode,pay_rate) SELECT id,?,?,? FROM users WHERE username=?',phone,mode,rate,username),q(db,'INSERT INTO courier_private_payout(user_id,mode,fee) SELECT id,?,? FROM users WHERE username=?',payout.mode,payout.fee,username),q(db,'INSERT INTO courier_work_scope(user_id,establishments_enabled) SELECT id,? FROM users WHERE username=?',+(body.establishments_enabled!==false),username)]);return ok({ok:true},201);
  }
  const edit=path.match(/^\/api\/admin\/couriers\/(\d+)$/);
  if(edit&&method==='DELETE'){
   const id=Number(edit[1]);
   if(!await one(db,'SELECT user_id FROM couriers WHERE user_id=?',id))return err('Entregador não encontrado.',404);
   const result=await run(db,"DELETE FROM users WHERE id=? AND EXISTS(SELECT 1 FROM couriers WHERE user_id=users.id) AND NOT EXISTS(SELECT 1 FROM deliveries WHERE courier_user_id=users.id) AND NOT EXISTS(SELECT 1 FROM courier_offers WHERE courier_user_id=users.id) AND NOT EXISTS(SELECT 1 FROM delivery_status_history WHERE changed_by_user_id=users.id)",id);
   if(!changed(result))return err('Este entregador possui histórico. Desative o cadastro para preservar os registros.',409);
   return ok({ok:true});
  }
  if(edit&&method==='PUT'){
   const id=Number(edit[1]),old=await one(db,"SELECT c.*,u.name,u.is_active,coalesce(r.mode,'CONTRACT') AS private_pay_mode,coalesce(r.fee,0) AS private_fee,"+establishments+" AS establishments_enabled FROM couriers c JOIN users u ON u.id=c.user_id LEFT JOIN courier_private_payout r ON r.user_id=c.user_id WHERE c.user_id=?",id);
   if(!old)return err('Entregador não encontrado.',404);
   const name=String(body.name??old.name).trim(),phone=normalizeWhatsAppNumber(body.whatsapp??old.whatsapp),mode=body.pay_mode??old.pay_mode,rate=Number(String(body.pay_rate??old.pay_rate).replace(',','.')),enabled=body.is_active===undefined?old.is_active:Number(Boolean(body.is_active));
   if(!name||!phone||!['FIXED','PER_KM','MONTHLY'].includes(mode)||!Number.isFinite(rate)||rate<0)return err('Dados inválidos.');
   if(body.establishments_enabled!==undefined&&typeof body.establishments_enabled!=='boolean')return err('Remuneração dos estabelecimentos inválida.');
   const scope=body.establishments_enabled??!!old.establishments_enabled;
   if(!scope&&old.establishments_enabled&&await one(db,"SELECT d.id FROM deliveries d JOIN pharmacies p ON p.id=d.pharmacy_id WHERE d.courier_user_id=? AND d.status IN "+active+" AND coalesce(p.document,'')<>'CRJ_INTERNAL_PRIVATE'",id))return err('Conclua ou transfira as entregas dos estabelecimentos em andamento primeiro.',409);
   const payout=payoutConfig(body,old);if(!payout)return err('Repasse particular inválido.');
   if(!enabled&&await one(db,"SELECT id FROM deliveries WHERE courier_user_id=? AND status IN "+active,id))return err('Transfira as entregas em andamento primeiro.',409);
   const s=[q(db,'UPDATE users SET name=?,is_active=? WHERE id=?',name,enabled,id),q(db,'UPDATE couriers SET whatsapp=?,pay_mode=?,pay_rate=?,available=CASE WHEN ?=0 THEN 0 ELSE available END,push_enabled=?,whatsapp_enabled=? WHERE user_id=?',phone,mode,rate,enabled,Number(Boolean(body.push_enabled??old.push_enabled)),Number(Boolean(body.whatsapp_enabled??old.whatsapp_enabled)),id)];
   if(body.password){if(String(body.password).length<10)return err('Senha mínima de 10 caracteres.');const salt=generateSalt();s.push(q(db,'UPDATE users SET password_hash=?,password_salt=? WHERE id=?',await hashPassword(String(body.password),salt),salt,id))}
   if(!enabled||body.password)s.push(q(db,'DELETE FROM sessions WHERE user_id=?',id));
   if(!enabled)s.push(q(db,"UPDATE courier_offers SET state='CLOSED' WHERE courier_user_id=? AND state='OPEN'",id));
   s.push(savePayout(db,id,payout),saveScope(db,id,scope));if(!scope)s.push(q(db,"UPDATE courier_offers SET state='CLOSED' WHERE courier_user_id=? AND state='OPEN' AND EXISTS(SELECT 1 FROM deliveries d JOIN pharmacies p ON p.id=d.pharmacy_id WHERE d.id=courier_offers.delivery_id AND coalesce(p.document,'')<>'CRJ_INTERNAL_PRIVATE')",id));await db.batch(s);try{await processOffers(db,origin)}catch(e){console.error('redistribuição após configuração:',e.message)}return ok({ok:true});
  }
  const assign=path.match(/^\/api\/admin\/couriers\/assign\/(\d+)$/);
  if(assign&&method==='POST'){
   const id=Number(assign[1]),uid=Number(body.courier_user_id),d=await one(db,'SELECT * FROM deliveries WHERE id=?',id);
   if(!d||['ENTREGUE','CANCELADA'].includes(d.status))return err('Entrega indisponível.',409);
   if(!await one(db,'SELECT c.user_id FROM couriers c JOIN users u ON u.id=c.user_id WHERE c.user_id=? AND u.is_active=1 AND c.available=1',uid))return err('Entregador precisa estar disponível.');
   if(!await one(db,'SELECT d.id FROM deliveries d JOIN couriers c ON c.user_id=? WHERE d.id=? AND '+scopeEligible,uid,id))return err('Este entregador atende somente particulares e Modo Compra.',409);
   if(d.status===P){const cfg=await settings(db);await ensureDeclines(db);await run(db,'DELETE FROM courier_offer_declines WHERE delivery_id=? AND user_id=?',id,uid);await db.batch([q(db,"UPDATE courier_offers SET state='CLOSED' WHERE delivery_id=? AND state='OPEN'",id),q(db,"DELETE FROM courier_offers WHERE delivery_id=? AND courier_user_id=? AND state IN ('CLOSED','EXPIRED')",id,uid)]);await offer(db,id,uid,cfg);await processOffers(db,origin);return ok({ok:true})}
   if(!changed(await run(db,"UPDATE deliveries AS d SET courier_user_id=?,courier_pay=(SELECT "+pay+" FROM couriers c WHERE c.user_id=?) WHERE id=? AND status=? AND courier_user_id IS ?",uid,uid,id,d.status,d.courier_user_id)))return err('Entrega alterada.',409);
   await run(db,'INSERT INTO delivery_status_history(delivery_id,previous_status,new_status,changed_by_user_id,changed_by_name,notes) VALUES(?,?,?,?,?,?)',id,d.status,d.status,user.id,user.name,'Transferência para entregador '+uid);
   try{await sendPushToAudience(db,{audience:{userId:uid},notificationType:'TRANSFERENCIA',deliveryId:id,payload:{title:'Entrega atribuída',body:'Abra o painel para conferir.',url:'/?deliveryId='+id}})}catch(e){console.error(e.message)}
   return ok({ok:true});
  }
  return err('Rota não encontrada.',404);
 }
 if(user.role!=='courier')return err('Acesso negado.',403);
 const uid=user.id;
 if(path==='/api/courier/area'&&method==='PUT'){
  return await area(db,uid,body)?ok({ok:true}):err('Área inválida.');
 }
 if(path==='/api/courier/history'&&method==='GET')return courierHistory(db,uid,params);
 const arrival=path.match(/^\/api\/courier\/deliveries\/(\d+)\/arrival$/);
 if(arrival&&method==='POST')return arrive(db,Number(arrival[1]),uid,body?.stage);
 const chat=path.match(/^\/api\/courier\/deliveries\/(\d+)\/chat$/);
 if(chat&&method==='POST'){
  if(!await one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='private_orders'"))return err('Entrega não encontrada.',404);
  return deliveryChat(db,{id:Number(chat[1]),side:'courier',userId:uid,body});
 }
 const previewRoute=path.match(/^\/api\/courier\/deliveries\/(\d+)\/route-preview$/);
 if(previewRoute&&method==='POST'){
  const id=Number(previewRoute[1]),lat=body.lat,lng=body.lng,accuracy=body.accuracy;
  const d=await one(db,"SELECT d.* FROM deliveries d WHERE d.id=? AND ((d.courier_user_id=? AND d.status IN "+active+") OR (d.status=? AND d.courier_user_id IS NULL AND EXISTS(SELECT 1 FROM courier_offers o JOIN couriers c ON c.user_id=o.courier_user_id WHERE o.delivery_id=d.id AND o.courier_user_id=? AND o.state='OPEN' AND o.expires_at>datetime('now') AND c.available=1)))",id,uid,P,uid);
  if(!d)return err('Oferta indisponível.',409);
  const valid=(a,b)=>typeof a==='number'&&typeof b==='number'&&Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a)<=90&&Math.abs(b)<=180;
  if(!valid(d.origin_lat,d.origin_lng)||!valid(d.dest_lat,d.dest_lng))return ok({delivery:null,approach:null,total:null,note:'Endereço sem coordenadas válidas.'});
  let geometry=[];try{geometry=JSON.parse(d.route_geometry_json||'[]')}catch{}
  let delivery=null;
  if(Array.isArray(geometry)&&geometry.length>1&&Number(d.outbound_distance_meters)>0&&String(d.routing_provider||'').match(/^(osrm|openrouteservice)/)){
   delivery={distance_meters:Number(d.outbound_distance_meters),duration_seconds:Number(d.return_distance_meters||0)>0?null:(Number(d.estimated_duration_minutes)>0?Number(d.estimated_duration_minutes)*60:null),geometry};
  }else{
   const r=await calculateFullStreetRoute(db,{originLat:d.origin_lat,originLng:d.origin_lng,destLat:d.dest_lat,destLng:d.dest_lng});
   if(r.ok)delivery={distance_meters:r.outbound_distance_meters,duration_seconds:r.estimated_duration_minutes*60,geometry:r.outbound_geometry};
  }
  const gps=valid(lat,lng)&&typeof accuracy==='number'&&Number.isFinite(accuracy)&&accuracy>=0&&accuracy<=200;
  const toDropoff=['PEDIDO_COLETADO','SAIU_PARA_ENTREGA'].includes(d.status);const approach=gps?await courierApproachRoute(db,lat,lng,toDropoff?d.dest_lat:d.origin_lat,toDropoff?d.dest_lng:d.origin_lng):null;
  const total=delivery&&approach?{distance_meters:delivery.distance_meters+approach.distance_meters,duration_seconds:delivery.duration_seconds===null?null:delivery.duration_seconds+approach.duration_seconds}:null;
  return ok({delivery,approach,total,target:toDropoff?'dropoff':'pickup',note:!gps?'Localização atual indisponível.':!approach?'Rota até a coleta indisponível.':null});
 }
 const decline=path.match(/^\/api\/courier\/deliveries\/(\d+)\/decline$/);
 if(decline&&method==='POST'){
  const id=Number(decline[1]);await ensureDeclines(db);
  const r=await run(db,"INSERT OR IGNORE INTO courier_offer_declines(delivery_id,user_id) SELECT d.id,? FROM deliveries d JOIN courier_offers o ON o.delivery_id=d.id WHERE d.id=? AND o.courier_user_id=? AND o.state='OPEN' AND o.expires_at>datetime('now') AND d.status=? AND d.courier_user_id IS NULL",uid,id,uid,P);
  if(!changed(r))return err('Oferta indisponível.',409);
  await run(db,"UPDATE courier_offers SET state='CLOSED' WHERE delivery_id=? AND courier_user_id=? AND state='OPEN'",id,uid);
  await distribute(db,id);return ok({ok:true});
 }
 if(path==='/api/courier/location'&&method==='POST'){
  const lat=body.lat,lng=body.lng,accuracy=body.accuracy;
  if(typeof lat!=='number'||typeof lng!=='number'||typeof accuracy!=='number'||!Number.isFinite(lat)||!Number.isFinite(lng)||!Number.isFinite(accuracy)||Math.abs(lat)>90||Math.abs(lng)>180||accuracy<0||accuracy>200)return err('Localização inválida.');
  await ensureLive(db);
  const r=await run(db,"INSERT INTO courier_live_location(user_id,lat,lng,accuracy,updated_at) SELECT ?,?,?,?,datetime('now') WHERE EXISTS(SELECT 1 FROM deliveries WHERE courier_user_id=? AND status IN "+active+") ON CONFLICT(user_id) DO UPDATE SET lat=excluded.lat,lng=excluded.lng,accuracy=excluded.accuracy,updated_at=excluded.updated_at WHERE courier_live_location.updated_at<=datetime('now','-8 seconds')",uid,lat,lng,accuracy,uid);
  return ok({ok:true,stored:!!changed(r)});
 }
 if(path==='/api/courier/location'&&method==='DELETE'){await ensureLive(db);await run(db,'DELETE FROM courier_live_location WHERE user_id=?',uid);return ok({ok:true})}
 if(path==='/api/courier/native-state'&&method==='GET'){
  const c=await one(db,'SELECT available,push_enabled FROM couriers WHERE user_id=?',uid);
  const jobs=await one(db,"SELECT count(*) AS total FROM deliveries WHERE courier_user_id=? AND status IN "+active,uid);
  return ok({available:!!c?.available,active_count:Number(jobs?.total||0),alerts:!!c?.push_enabled,native_config:await nativeConfig(db).catch(()=>({...NATIVE_DEFAULTS}))});
 }
 if(path==='/api/courier/me'&&method==='GET')return ok({courier:await one(db,'SELECT * FROM couriers WHERE user_id=?',uid)});
 if(path==='/api/courier/establishments'&&method==='GET'){
  const establishments=await all(db,"SELECT id,trade_name AS name,street,address_number,neighborhood,latitude AS lat,longitude AS lng FROM pharmacies WHERE is_active=1 AND coalesce(document,'')<>'CRJ_INTERNAL_PRIVATE' AND latitude IS NOT NULL AND longitude IS NOT NULL AND latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180 AND NOT (latitude=0 AND longitude=0) ORDER BY id");
  return ok({establishments});
 }
 if(path==='/api/courier/earnings'&&method==='GET'){
 const earnings=await one(db,"SELECT coalesce(sum(CASE WHEN date(delivered_at,'-3 hours')=date('now','-3 hours') THEN courier_pay ELSE 0 END),0) AS today,coalesce(sum(CASE WHEN date(delivered_at,'-3 hours')>=date('now','-3 hours','-6 days') THEN courier_pay ELSE 0 END),0) AS week,coalesce(sum(CASE WHEN strftime('%Y-%m',delivered_at,'-3 hours')=strftime('%Y-%m','now','-3 hours') THEN courier_pay ELSE 0 END),0) AS month,count(CASE WHEN date(delivered_at,'-3 hours')=date('now','-3 hours') THEN 1 END) AS completed_today FROM deliveries WHERE courier_user_id=? AND status='ENTREGUE' AND delivered_at IS NOT NULL",uid);return ok({earnings});
 }
 if(path==='/api/courier/availability'&&method==='PUT'){if(typeof body.available!=='boolean')return err('Disponibilidade inválida.');if(!body.available)await area(db,uid,{clear:true}).catch(()=>{});await run(db,'UPDATE couriers SET available=? WHERE user_id=?',body.available?1:0,uid);if(!body.available)await run(db,"UPDATE courier_offers SET state='EXPIRED',expires_at=datetime('now') WHERE courier_user_id=? AND state='OPEN'",uid);else {const cfg=await settings(db);if(cfg.mode!=='MANUAL')try{await processOffers(db,origin)}catch(e){console.error('availability dispatch',e.message)}}return ok({ok:true,available:body.available})}
 if(['/api/courier/deliveries','/api/courier/native-offers'].includes(path)&&method==='GET'){
  await ensureCounter(db);
  const hasPrivate=!!await one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='private_orders'");
  const preview=hasPrivate?"coalesce(nullif(trim((SELECT po.pickup_address FROM private_orders po WHERE po.delivery_id=d.id)),''),nullif(trim(coalesce(p.street,'')||' '||coalesce(p.address_number,'')||' '||coalesce(p.neighborhood,'')),''),p.trade_name) AS pickup_preview,(SELECT po.package_count FROM private_orders po WHERE po.delivery_id=d.id) AS package_count":"trim(coalesce(p.street,'')||' '||coalesce(p.address_number,'')||' '||coalesce(p.neighborhood,'')) AS pickup_preview,NULL AS package_count";
  const offers=await all(db,"SELECT d.id,d.order_code,d.neighborhood,d.payment_method,d.billed_distance_km,d.outbound_distance_meters,d.routing_provider,p.trade_name AS pharmacy_name,"+preview+",trim(coalesce(d.street,'')||' '||coalesce(d.address_number,'')||CASE WHEN coalesce(d.neighborhood,'')<>'' THEN ' - '||d.neighborhood ELSE '' END) AS dropoff_preview,"+pay+" AS courier_pay,"+meta+","+(hasPrivate?"CASE WHEN "+privateExists+" THEN d.final_delivery_fee ELSE NULL END":"NULL")+" AS customer_total,(SELECT CASE WHEN k.state='PENDING' AND (k.expires_at<=datetime('now') OR k.base_total<>round(d.final_delivery_fee,2) OR k.base_pay<>round(("+pay+"),2)) THEN 'EXPIRED' ELSE k.state END FROM courier_counteroffers k WHERE k.delivery_id=d.id AND k.courier_user_id=c.user_id) AS counter_state,o.expires_at FROM courier_offers o JOIN deliveries d ON d.id=o.delivery_id JOIN pharmacies p ON p.id=d.pharmacy_id JOIN couriers c ON c.user_id=o.courier_user_id WHERE o.courier_user_id=? AND o.state='OPEN' AND o.expires_at>datetime('now') AND d.status=? AND d.courier_user_id IS NULL AND c.available=1 AND "+scopeEligible,uid,P);
  const offerPurchases=offers.length?await shoppingByDeliveries(db,offers.map(d=>d.id)):new Map();for(const d of offers){const p=offerPurchases.get(d.id);if(p){d.purchase=p;d.pharmacy_name=p.store.name;}}
  if(path==='/api/courier/native-offers')return ok({offers:offers.filter(o=>o.counter_state!=='PENDING')});
  const deliveries=await all(db,"SELECT d.id,d.order_code,d.final_delivery_fee,d.status,d.customer_name,d.customer_phone,d.street,d.address_number,d.neighborhood,d.complement,d.reference_point,d.payment_method,d.merchandise_value,d.change_needed,d.origin_lat,d.origin_lng,d.dest_lat,d.dest_lng,d.courier_pay,p.trade_name AS pharmacy_name,p.street AS pharmacy_street,p.address_number AS pharmacy_number,"+preview+",trim(coalesce(d.street,'')||' '||coalesce(d.address_number,'')||CASE WHEN coalesce(d.neighborhood,'')<>'' THEN ' - '||d.neighborhood ELSE '' END) AS dropoff_preview FROM deliveries d JOIN pharmacies p ON p.id=d.pharmacy_id WHERE d.courier_user_id=?"+(live?" AND d.status IN "+active:"")+" ORDER BY CASE WHEN d.status IN "+active+" THEN 0 ELSE 1 END,d.id DESC LIMIT 100",uid);
  const courier=live?await one(db,'SELECT available,pay_mode FROM couriers WHERE user_id=?',uid):undefined;
  if(!deliveries.length)return ok({offers,deliveries,courier,sound_seconds:policy.sound_seconds});
  if(hasPrivate&&deliveries.length){
   const pickups=await all(db,'SELECT delivery_id,pickup_address,pickup_contact,pickup_phone,package_count,package_size,weight_kg,package_description FROM private_orders WHERE delivery_id IN ('+deliveries.map(()=>'?').join(',')+')',...deliveries.map(d=>d.id));
   const byDelivery=new Map(pickups.map(({delivery_id,...pickup})=>[delivery_id,pickup]));
   for(const d of deliveries){const p=byDelivery.get(d.id);if(p){d.private_pickup=p;d.pharmacy_street=p.pickup_address;d.pharmacy_number='';d.private_delivery_fee=d.final_delivery_fee;}}
  }
  const activePurchases=await shoppingByDeliveries(db,deliveries.map(d=>d.id),{courier:true});
  const managed=await courierWalletEnabled(db),charges=await managedCharges(db,deliveries.map(d=>d.id));
  for(const d of deliveries){d.managed_payment=!!(d.private_pickup&&(charges.has(d.id)||managed&&['PIX','DINHEIRO'].includes(d.payment_method)));d.managed_charge=charges.get(d.id)||null;if(d.private_pickup)d.chat=await chatSummary(db,d,'courier');const p=activePurchases.get(d.id);if(p){d.purchase=p;d.pharmacy_name=p.store.name;}delete d.final_delivery_fee;}
  await flagPins(db,deliveries);
  const stages=await flowStages(db,deliveries.map(d=>d.id));for(const d of deliveries)d.flow_stage=stages.get(d.id)||null;
  return ok({offers,deliveries,courier,sound_seconds:policy.sound_seconds});
 }
 const shopping=path.match(/^\/api\/courier\/deliveries\/(\d+)\/shopping$/);
 if(shopping&&method==='PUT')return courierShoppingUpdate(db,Number(shopping[1]),uid,body);
 const shoppingPayment=path.match(/^\/api\/courier\/deliveries\/(\d+)\/shopping\/payment$/);
 if(shoppingPayment&&['GET','POST'].includes(method)&&await managedPayment(db,Number(shoppingPayment[1])))return err('Use a cobrança integrada ao Mercado Pago.',409);
 if(shoppingPayment&&['GET','POST'].includes(method))return courierShoppingPayment(db,Number(shoppingPayment[1]),uid,method,body);
 const counter=path.match(/^\/api\/courier\/deliveries\/(\d+)\/counter$/);
 if(counter&&method==='POST'){
  if((await shoppingByDeliveries(db,[Number(counter[1])])).has(Number(counter[1])))return err('Compras possuem valor fechado.',409);
  const id=Number(counter[1]),desired=Number(String(body.desired_pay??'').replace(',','.')),expected=Number(body.expected_pay),total=Number(body.expected_total);
  if(!Number.isFinite(desired)||desired<=0||Math.abs(desired*100-Math.round(desired*100))>1e-7||!Number.isFinite(expected)||expected<0||!Number.isFinite(total)||total<0||desired<=expected||desired-expected>100)return err('Informe um ganho maior que o atual, com adicional de até R$ 100.');
  if(!await one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='private_orders'"))return err('Disponível apenas para entregas particulares.',409);
  await ensureCounter(db);
  const r=await run(db,"INSERT INTO courier_counteroffers(delivery_id,courier_user_id,base_total,base_pay,desired_pay,proposed_total,expires_at) SELECT d.id,c.user_id,round(d.final_delivery_fee,2),round(("+pay+"),2),?,round(d.final_delivery_fee+?-("+pay+"),2),datetime('now','+5 minutes') FROM deliveries d JOIN couriers c ON c.user_id=? JOIN users u ON u.id=c.user_id JOIN private_orders po ON po.delivery_id=d.id WHERE d.id=? AND d.status='AGUARDANDO_ATENDIMENTO' AND d.courier_user_id IS NULL AND c.available=1 AND u.is_active=1 AND "+offerEligible+" AND round(("+pay+"),2)=? AND round(d.final_delivery_fee,2)=? AND round(d.final_delivery_fee-CAST(json_extract(po.price_json,'$.price.total') AS REAL)+?-("+pay+"),2)<=100 ON CONFLICT(delivery_id,courier_user_id) DO UPDATE SET id=excluded.id,base_total=excluded.base_total,base_pay=excluded.base_pay,desired_pay=excluded.desired_pay,proposed_total=excluded.proposed_total,state='PENDING',created_at=excluded.created_at,expires_at=excluded.expires_at WHERE courier_counteroffers.state='REJECTED' OR (courier_counteroffers.state='PENDING' AND (courier_counteroffers.expires_at<=datetime('now') OR courier_counteroffers.base_total<>excluded.base_total OR courier_counteroffers.base_pay<>excluded.base_pay))",desired,desired,uid,id,expected,total,desired);
  if(!changed(r))return err('Oferta alterada, indisponível ou proposta já enviada. Atualize a lista.',409);
  await run(db,"UPDATE courier_offers SET expires_at=max(expires_at,(SELECT expires_at FROM courier_counteroffers WHERE delivery_id=? AND courier_user_id=?)) WHERE delivery_id=? AND courier_user_id=? AND state='OPEN'",id,uid,id,uid);
  return ok({ok:true},201);
 }
 const accept=path.match(/^\/api\/courier\/deliveries\/(\d+)\/accept$/);
 if(accept&&method==='POST'){
  const id=Number(accept[1]),d=await one(db,'SELECT * FROM deliveries WHERE id=?',id);
  if(!d)return err('Entrega não encontrada.',404);
  const expected=body?.expected_pay===undefined?null:Number(body.expected_pay);if(expected!==null&&(!Number.isFinite(expected)||expected<0))return err('Valor de aceite inválido.');
  if(!changed(await run(db,"UPDATE deliveries AS d SET courier_user_id=?,courier_pay=(SELECT "+pay+" FROM couriers c WHERE c.user_id=?),status='ENTREGA_ACEITA',accepted_at=datetime('now'),updated_at=datetime('now') WHERE id=? AND status=? AND courier_user_id IS NULL AND EXISTS(SELECT 1 FROM courier_offers o JOIN couriers c ON c.user_id=o.courier_user_id JOIN users u ON u.id=c.user_id WHERE o.delivery_id=d.id AND o.courier_user_id=? AND o.state='OPEN' AND o.expires_at>datetime('now') AND c.available=1 AND u.is_active=1 AND "+scopeEligible+") AND (? IS NULL OR round((SELECT "+pay+" FROM couriers c WHERE c.user_id=?),2)=?)",uid,uid,id,P,uid,expected,uid,expected)))return err('Oferta encerrada, aceita por outro motoboy ou valor alterado. Atualize a lista.',409);
  await run(db,"UPDATE courier_offers SET state=CASE WHEN courier_user_id=? THEN 'ACCEPTED' ELSE 'CLOSED' END WHERE delivery_id=? AND state='OPEN'",uid,id);await notify(db,d,user,'ENTREGA_ACEITA');return ok({ok:true});
 }
 const abandon=path.match(/^\/api\/courier\/deliveries\/(\d+)\/abandon$/);
 if(abandon&&method==='POST'){
  const id=Number(abandon[1]),reasons={MISTAKE:'Aceitei por engano',PAY:'Valor da corrida',UNEXPECTED:'Imprevisto pessoal',VEHICLE:'Problema com o veículo',ADDRESS:'Problema com o endereço',OTHER:'Outro motivo'};
  const reason=body?.reason,detail=typeof body?.detail==='string'?body.detail.trim():'';
  if(typeof reason!=='string'||!Object.hasOwn(reasons,reason)||detail.length>300||(reason==='OTHER'&&!detail))return err('Informe um motivo válido para abandonar a corrida.');
  const d=await one(db,'SELECT * FROM deliveries WHERE id=? AND courier_user_id=?',id,uid);
  if(!d)return err('Entrega não encontrada.',404);
  if(d.status!=='ENTREGA_ACEITA'||d.collected_at)return err('Após a coleta, solicite ajuda à administração para transferir a encomenda com segurança.',409);
  await ensureDeclines(db);await dispatchPolicy(db);
  const note='Corrida abandonada: '+reasons[reason]+(detail?' — '+detail:'');
  const result=await db.batch([
   q(db,"UPDATE deliveries SET courier_user_id=NULL,courier_pay=0,status='AGUARDANDO_ATENDIMENTO',accepted_at=NULL,updated_at=datetime('now') WHERE id=? AND courier_user_id=? AND status='ENTREGA_ACEITA' AND collected_at IS NULL",id,uid),
   q(db,"INSERT INTO delivery_status_history(delivery_id,previous_status,new_status,changed_by_user_id,changed_by_name,notes) SELECT ?,'ENTREGA_ACEITA','AGUARDANDO_ATENDIMENTO',?,?,? WHERE changes()>0",id,uid,user.name,note),
   q(db,"INSERT INTO courier_offer_declines(delivery_id,user_id) SELECT ?,? WHERE changes()>0 ON CONFLICT(delivery_id,user_id) DO UPDATE SET user_id=excluded.user_id",id,uid),
   q(db,"INSERT INTO internal_notifications(target_role,type,title,message,delivery_id) SELECT 'admin','CORRIDA_ABANDONADA',?,?,? WHERE changes()>0",'Corrida abandonada: '+d.order_code,note,id),
   q(db,"INSERT INTO internal_notifications(target_role,target_pharmacy_id,type,title,message,delivery_id) SELECT 'pharmacy',?,'STATUS_ENTREGA',?,?,? WHERE changes()>0",d.pharmacy_id,'Entrega aguardando novo entregador','O entregador desistiu. A entrega não foi cancelada.',id),
   q(db,"UPDATE courier_offers SET state='CLOSED',push_state='PENDING',whatsapp_state='PENDING' WHERE delivery_id=? AND changes()>0",id)
  ]);
  if(!changed(result[0]))return err('A entrega mudou de situação. Atualize a lista.',409);
  try{await run(db,'DELETE FROM courier_offer_reminders WHERE offer_id IN (SELECT id FROM courier_offers WHERE delivery_id=?)',id);await distribute(db,id);await processOffers(db,origin)}catch(e){console.error('Redistribuição da corrida:',e.message)}
  return ok({ok:true,status:P});
 }
 const st=path.match(/^\/api\/courier\/deliveries\/(\d+)\/status$/);
 if(st&&method==='PATCH'){
  const id=Number(st[1]),d=await one(db,'SELECT * FROM deliveries WHERE id=? AND courier_user_id=?',id,uid);
  if(!d)return err('Entrega não encontrada.',404);
  const n={ENTREGA_ACEITA:['PEDIDO_COLETADO','collected_at'],PEDIDO_COLETADO:['SAIU_PARA_ENTREGA','out_for_delivery_at'],SAIU_PARA_ENTREGA:['ENTREGUE','delivered_at']}[d.status];
  if(!n||body.status!==n[0])return err('Transição inválida.',409);
  if(n[0]==='PEDIDO_COLETADO'&&!await shoppingCanCollect(db,id))return err('Confira os itens e informe o valor real antes da coleta.',409);
  if(n[0]==='ENTREGUE'&&await managedPayment(db,id)&&!await managedPaid(db,id))return err('Confirme o recebimento antes de finalizar.',409);
  if(n[0]==='ENTREGUE'&&!await shoppingCanDeliver(db,id))return err('Confirme o recebimento integral da compra antes de finalizar.',409);
  if(n[0]==='ENTREGUE'){
   const issue=await pinError(db,id,body.delivery_code);
   if(issue)return err(issue.error,issue.status);
  }
  if(!changed(await run(db,"UPDATE deliveries SET status=?,"+n[1]+"=datetime('now'),updated_at=datetime('now') WHERE id=? AND courier_user_id=? AND status=?",n[0],id,uid,d.status)))return err('Entrega alterada.',409);
  let address_learning=null;
  if(body.address_observation&&['PEDIDO_COLETADO','ENTREGUE'].includes(n[0]))try{address_learning=await recordObservation(db,d,uid,n[0]==='PEDIDO_COLETADO'?'pickup':'dropoff',body.address_observation)}catch(e){console.error('address learning:',e.message);address_learning={saved:false};}
  await notify(db,d,user,n[0]);return ok({ok:true,address_learning});
 }
 return err('Rota não encontrada.',404);
}
