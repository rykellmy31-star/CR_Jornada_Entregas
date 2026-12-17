import {clientPins} from './delivery-pin.js';
import {serviceStatus,pausedResponse} from './service-control.js';
import {flowStages} from './courier-flow.js';
import {managedPayment,managedPaid,managedCharges} from './courier-wallet.js';
import {normalizeHours,decodeHours,openingState} from '../../public/js/shop-hours.js';
import {prepareCatalogPhoto} from './catalog-images.js';
// Modo Compra: pagamento integral ao entregador na entrega. Pedidos legados preservados.
const q=(db,s,...p)=>db.prepare(s).bind(...p);
const one=(db,s,...p)=>q(db,s,...p).first();
const all=async(db,s,...p)=>(await q(db,s,...p).all()).results||[];
const run=(db,s,...p)=>q(db,s,...p).run();
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
const err=(error,status=400)=>json({error},status);
const schema=[
"CREATE TABLE IF NOT EXISTS shopping_settings(id INTEGER PRIMARY KEY CHECK(id=1),enabled INTEGER NOT NULL DEFAULT 0,fee_mode TEXT NOT NULL DEFAULT 'PERCENT',fee_value INTEGER NOT NULL DEFAULT 500,minimum_cents INTEGER NOT NULL DEFAULT 0,courier_cents INTEGER NOT NULL DEFAULT 800)",
"INSERT OR IGNORE INTO shopping_settings(id) VALUES(1)",
"CREATE TABLE IF NOT EXISTS shopping_stores(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL,category TEXT NOT NULL,street TEXT NOT NULL,number TEXT NOT NULL,phone TEXT NOT NULL,lat REAL NOT NULL,lng REAL NOT NULL,photo TEXT NOT NULL DEFAULT '',hours TEXT NOT NULL DEFAULT '',enabled INTEGER NOT NULL DEFAULT 0,fee_mode TEXT,fee_value INTEGER,minimum_cents INTEGER,courier_cents INTEGER)",
"CREATE TABLE IF NOT EXISTS shopping_products(id INTEGER PRIMARY KEY AUTOINCREMENT,store_id INTEGER NOT NULL REFERENCES shopping_stores(id),name TEXT NOT NULL,category TEXT NOT NULL,description TEXT NOT NULL DEFAULT '',photo TEXT NOT NULL DEFAULT '',price_cents INTEGER NOT NULL CHECK(price_cents>0),enabled INTEGER NOT NULL DEFAULT 0)",
"CREATE INDEX IF NOT EXISTS shopping_products_store ON shopping_products(store_id,enabled)",
"CREATE TABLE IF NOT EXISTS shopping_orders(id INTEGER PRIMARY KEY AUTOINCREMENT,quote_id TEXT NOT NULL UNIQUE,user_id INTEGER NOT NULL,store_id INTEGER NOT NULL,details_json TEXT NOT NULL,delivery_id INTEGER UNIQUE, state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','released','rejected','cancelled')),payment_reference TEXT NOT NULL DEFAULT '',reviewed_by INTEGER,reviewed_at TEXT,created_at TEXT NOT NULL DEFAULT(datetime('now')),checklist_json TEXT NOT NULL DEFAULT '{}',receipt TEXT NOT NULL DEFAULT '',actual_cents INTEGER,receipt_ref TEXT NOT NULL DEFAULT '')",
"CREATE INDEX IF NOT EXISTS shopping_orders_user ON shopping_orders(user_id,id)",
"CREATE INDEX IF NOT EXISTS shopping_orders_delivery ON shopping_orders(delivery_id)"
];
export async function shoppingReady(db){return !!await one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='shopping_settings'")}
async function ensure(db){if(!await shoppingReady(db))await db.batch(schema.map(s=>db.prepare(s)))}
async function ensurePayments(db){
 if(!await one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='shopping_receipts'"))await db.batch([
 db.prepare("CREATE TABLE IF NOT EXISTS shopping_pix_config(id INTEGER PRIMARY KEY CHECK(id=1),pix_key TEXT NOT NULL,receiver TEXT NOT NULL,city TEXT NOT NULL)"),
 db.prepare("CREATE TABLE IF NOT EXISTS shopping_receipts(delivery_id INTEGER PRIMARY KEY REFERENCES deliveries(id),courier_id INTEGER NOT NULL,method TEXT NOT NULL CHECK(method IN ('PIX','DINHEIRO')),amount_cents INTEGER NOT NULL CHECK(amount_cents>0),received_at TEXT NOT NULL DEFAULT(datetime('now')))")
 ]);
}
function ascii(v,max){return String(v??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase().replace(/[^A-Z0-9 .-]/g,'').trim().slice(0,max)}
function pixKey(v){const k=String(v??'').trim();return k.length<=77&&/^(?:\d{11}|\d{14}|\+[1-9]\d{7,14}|[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/.test(k)?k:''}
export function pixPayload(config,amount,id){
 const key=pixKey(config.pix_key),receiver=ascii(config.receiver,25),city=ascii(config.city,15);
 if(!key||!receiver||!city||!integer(amount,1,20000000)||!Number.isSafeInteger(id)||id<1)throw Error('Dados Pix inválidos.');
 const tlv=(tag,v)=>{if(v.length>99)throw Error('Campo Pix muito longo.');return tag+String(v.length).padStart(2,'0')+v};
 let payload=tlv('00','01')+tlv('26',tlv('00','br.gov.bcb.pix')+tlv('01',key))+tlv('52','0000')+tlv('53','986')+tlv('54',(amount/100).toFixed(2))+tlv('58','BR')+tlv('59',receiver)+tlv('60',city)+tlv('62',tlv('05','CRJC'+id))+'6304';
 let crc=0xffff;for(const ch of payload){crc^=ch.charCodeAt(0)<<8;for(let i=0;i<8;i++)crc=((crc<<1)^((crc&0x8000)?0x1021:0))&0xffff;}
 return payload+crc.toString(16).toUpperCase().padStart(4,'0');
}
async function paymentRows(db,ids){
 if(!ids.length)return new Map();
 const rows=await one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='shopping_receipts'")?await all(db,'SELECT delivery_id,method,amount_cents,received_at FROM shopping_receipts WHERE delivery_id IN ('+ids.map(()=>'?').join(',')+')',...ids):[];
 const map=new Map(rows.map(r=>[r.delivery_id,r]));
 for(const [id,p] of await managedCharges(db,ids)){if(p.status==='paid')map.set(id,{method:p.method,amount_cents:p.amount_cents});else map.delete(id);}
 return map;
}

// Return both flags together; no catalog or order details are loaded.
export async function shoppingAvailability(db,userId){
 if(!await shoppingReady(db))return {enabled:false,has_orders:false};
 const r=await one(db,'SELECT coalesce((SELECT enabled FROM shopping_settings WHERE id=1),0) AS enabled, EXISTS(SELECT 1 FROM shopping_orders WHERE user_id=?) AS has_orders',userId);
 return {enabled:!!r?.enabled,has_orders:!!r?.has_orders};
}
export async function shoppingEnabled(db){return await shoppingReady(db)&&!!(await one(db,'SELECT enabled FROM shopping_settings WHERE id=1'))?.enabled}
const str=(v,max=160)=>String(v??'').trim().slice(0,max);
const integer=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const coord=(v,max)=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=max;
const phone=v=>{const n=str(v,30).replace(/\D/g,'');return /^(?:55)?\d{10,11}$/.test(n)?(n.length<=11?'55'+n:n):''};
function feeConfig(b,nullable=false){
 if(nullable&&b.fee_mode===null)return {fee_mode:null,fee_value:null,minimum_cents:null,courier_cents:null};
 if(!['PERCENT','FIXED','FREE'].includes(b.fee_mode)||!integer(b.fee_value,0,b.fee_mode==='PERCENT'?10000:100000)||!integer(b.minimum_cents,0,100000)||!integer(b.courier_cents,0,100000))throw Error('Taxas inválidas.');
 return {fee_mode:b.fee_mode,fee_value:b.fee_value,minimum_cents:b.minimum_cents,courier_cents:b.courier_cents};
}
export function shoppingTotals(subtotal,config,delivery){
 if(!integer(subtotal,1,10000000)||!integer(delivery,0,10000000))throw Error('Total inválido.');
 const service=config.fee_mode==='FREE'?0:Math.max(config.minimum_cents,config.fee_mode==='PERCENT'?Math.round(subtotal*config.fee_value/10000):config.fee_value);
 return {subtotal_cents:subtotal,service_cents:service,delivery_cents:delivery,total_cents:subtotal+service+delivery,courier_cents:config.courier_cents};
}
function storePublic(s){return {id:s.id,name:s.name,category:s.category,street:s.street,number:s.number,phone:s.phone,photo:s.photo,schedule:decodeHours(s.hours),...openingState(s.hours)}}
function orderPublic(r,admin=false){const {purchase}=JSON.parse(r.details_json);return {payment:r.payment||null,id:r.id,state:r.state,delivery_id:r.delivery_id,delivery_status:r.delivery_status,order_code:r.order_code,created_at:r.created_at,purchase,checklist:JSON.parse(r.checklist_json||'{}'),actual_cents:r.actual_cents,receipt_ref:r.receipt_ref,...(admin?{customer_name:r.customer_name,payment_reference:r.payment_reference,receipt:r.receipt,reviewed_at:r.reviewed_at}: {})}}
export async function shoppingByDeliveries(db,ids,{courier=false}={}){
 if(!ids.length||!await shoppingReady(db))return new Map();
 const rows=await all(db,'SELECT id,delivery_id,details_json,checklist_json,actual_cents,receipt_ref FROM shopping_orders WHERE delivery_id IN ('+ids.map(()=>'?').join(',')+')',...ids);
 const payments=await paymentRows(db,ids),stages=await flowStages(db,ids);
 return new Map(rows.map(r=>{const {purchase}=JSON.parse(r.details_json);return [r.delivery_id,{...purchase,id:r.id,flow_stage:stages.get(r.delivery_id)||null,payment:payments.get(r.delivery_id)||null,...(courier?{checklist:JSON.parse(r.checklist_json||'{}'),actual_cents:r.actual_cents,receipt_ref:r.receipt_ref}:{})}]}));
}
export async function shoppingRoute(db,{path,method,body,user,origin,onOfferChange,privateRoute}){
 const admin=path.startsWith('/api/admin/'),base=admin?'/api/admin/shopping':'/api/private/shopping';
 if(admin?user.role!=='admin':user.role!=='private_client')return err('Acesso negado.',403);
 if(!admin&&path===base+'/availability'&&method==='GET')return json(await shoppingAvailability(db,user.id));
 if(admin){await ensure(db);await ensurePayments(db);}
 else if(!await shoppingReady(db))return err('Modo Compra indisponível.',403);
 const cfg=await one(db,'SELECT * FROM shopping_settings WHERE id=1');
 if(admin){
  if(path===base&&method==='GET'){
   const stores=await all(db,'SELECT * FROM shopping_stores ORDER BY name');
   const products=await all(db,'SELECT * FROM shopping_products ORDER BY store_id,name');
   const orders=await all(db,'SELECT o.*,u.name AS customer_name,d.status AS delivery_status,d.order_code FROM shopping_orders o JOIN users u ON u.id=o.user_id LEFT JOIN deliveries d ON d.id=o.delivery_id ORDER BY o.id DESC LIMIT 100');
   const receipts=await paymentRows(db,orders.map(o=>o.delivery_id).filter(Boolean));
   return json({settings:cfg,pix:await one(db,'SELECT pix_key,receiver,city FROM shopping_pix_config WHERE id=1'),stores,products,orders:orders.map(r=>orderPublic({...r,payment:receipts.get(r.delivery_id)},true))});
  }
  if(path===base+'/pix'&&method==='PUT'){
   const key=pixKey(body.pix_key),receiver=ascii(body.receiver,25),city=ascii(body.city,15);
   if(!key||!receiver||!city)return err('Informe chave Pix cadastrada, nome do recebedor e cidade.');
   await run(db,"INSERT INTO shopping_pix_config(id,pix_key,receiver,city) VALUES(1,?,?,?) ON CONFLICT(id) DO UPDATE SET pix_key=excluded.pix_key,receiver=excluded.receiver,city=excluded.city",key,receiver,city);return json({ok:true});
  }
  if(path===base+'/settings'&&method==='PUT'){
   let f;try{f=feeConfig(body)}catch(e){return err(e.message)}
   if(typeof body.enabled!=='boolean')return err('Informe se o módulo está ativo.');
   await run(db,'UPDATE shopping_settings SET enabled=?,fee_mode=?,fee_value=?,minimum_cents=?,courier_cents=? WHERE id=1',body.enabled?1:0,f.fee_mode,f.fee_value,f.minimum_cents,f.courier_cents);return json({ok:true});
  }
  const store=path.match(/^\/api\/admin\/shopping\/stores(?:\/(\d+))?$/);
  if(store&&['POST','PUT'].includes(method)){
   const id=Number(store[1]),name=str(body.name,100),category=str(body.category,60),street=str(body.street),number=str(body.number,30),tel=phone(body.phone),media=await prepareCatalogPhoto(db,body.photo),img=media?.ref??null;
   let f;try{f=feeConfig(body,true)}catch(e){return err(e.message)}
   if(!name||!category||!street||!/^\d+[A-Za-z0-9 ]*$/.test(number)||!tel||!coord(body.lat,90)||!coord(body.lng,180)||typeof body.enabled!=='boolean')return err('Informe nome, categoria, endereço, número, WhatsApp e ponto no mapa.');
   if(!media)return err('Imagem inválida. Selecione uma foto JPEG, PNG ou WebP e tente novamente.');
   let hours;try{hours=JSON.stringify(normalizeHours(body.schedule));}catch(e){return err(e.message)}
   const values=[name,category,street,number,tel,body.lat,body.lng,img,hours,body.enabled?1:0,f.fee_mode,f.fee_value,f.minimum_cents,f.courier_cents];
   if(method==='PUT'&&(!id||!await one(db,'SELECT id FROM shopping_stores WHERE id=?',id)))return err('Estabelecimento não encontrado.',404);
   const write=method==='PUT'?q(db,'UPDATE shopping_stores SET name=?,category=?,street=?,number=?,phone=?,lat=?,lng=?,photo=?,hours=?,enabled=?,fee_mode=?,fee_value=?,minimum_cents=?,courier_cents=? WHERE id=?',...values,id):q(db,'INSERT INTO shopping_stores(name,category,street,number,phone,lat,lng,photo,hours,enabled,fee_mode,fee_value,minimum_cents,courier_cents) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',...values);
   await db.batch(media.statement?[media.statement,write]:[write]);
   return json({ok:true});
  }
  const product=path.match(/^\/api\/admin\/shopping\/products(?:\/(\d+))?$/);
  if(product&&['POST','PUT'].includes(method)){
   const id=Number(product[1]),name=str(body.name,120),category=str(body.category,60),media=await prepareCatalogPhoto(db,body.photo),img=media?.ref??null;
   if(!name||!category||!integer(body.price_cents,1,1000000)||typeof body.enabled!=='boolean'||!integer(body.store_id,1,1e9)||!await one(db,'SELECT id FROM shopping_stores WHERE id=?',body.store_id))return err('Produto inválido.');
   if(!media)return err('Imagem inválida. Selecione uma foto JPEG, PNG ou WebP e tente novamente.');
   const values=[body.store_id,name,category,str(body.description,300),img,body.price_cents,body.enabled?1:0];
   if(method==='PUT'&&(!id||!await one(db,'SELECT id FROM shopping_products WHERE id=?',id)))return err('Produto não encontrado.',404);
   const write=method==='PUT'?q(db,'UPDATE shopping_products SET store_id=?,name=?,category=?,description=?,photo=?,price_cents=?,enabled=? WHERE id=?',...values,id):q(db,'INSERT INTO shopping_products(store_id,name,category,description,photo,price_cents,enabled) VALUES(?,?,?,?,?,?,?)',...values);
   await db.batch(media.statement?[media.statement,write]:[write]);
   return json({ok:true});
  }
  const decision=path.match(/^\/api\/admin\/shopping\/orders\/(\d+)$/);
  if(decision&&method==='POST'){
   const id=Number(decision[1]),order=await one(db,'SELECT * FROM shopping_orders WHERE id=?',id);
   if(!order)return err('Compra não encontrada.',404);
   if(order.state!=='pending')return err('Compra já analisada.',409);
   if(body.decision==='reject'){const r=await run(db,"UPDATE shopping_orders SET state='rejected',reviewed_by=?,reviewed_at=datetime('now'),payment_reference=? WHERE id=? AND state='pending'",user.id,str(body.reference,200),id);return r.meta?.changes?json({ok:true}):err('Compra alterada.',409);}
   if(body.decision!=='release'||body.confirmed!==true||str(body.reference,200).length<3)return err('Confirme que o pagamento dos produtos foi recebido pelo estabelecimento.');
   if(!cfg.enabled)return err('Modo Compra desativado.',409);
   const owner=await one(db,'SELECT id,name,is_active FROM users WHERE id=?',order.user_id);
   if(!owner?.is_active)return err('Cliente indisponível.',409);
   return privateRoute(db,{path:'/api/private/orders',method:'POST',body:{quote_id:order.quote_id},user:{...owner,role:'private_client'},origin,onOfferChange,shoppingRelease:{id,adminId:user.id,reference:str(body.reference,200)}});
  }
  return err('Rota não encontrada.',404);
 }
 if(path===base+'/orders'&&method==='GET'){
  const rows=await all(db,'SELECT o.*,d.status AS delivery_status,d.order_code FROM shopping_orders o LEFT JOIN deliveries d ON d.id=o.delivery_id WHERE o.user_id=? ORDER BY o.id DESC LIMIT 100',user.id);
  const receipts=await paymentRows(db,rows.map(r=>r.delivery_id).filter(Boolean));return json({orders:rows.map(r=>orderPublic({...r,payment:receipts.get(r.delivery_id)}))});
 }
 const cancel=path.match(/^\/api\/private\/shopping\/orders\/(\d+)\/cancel$/);
 if(cancel&&method==='POST'){const r=await run(db,"UPDATE shopping_orders SET state='cancelled' WHERE id=? AND user_id=? AND state='pending'",Number(cancel[1]),user.id);return r.meta?.changes?json({ok:true}):err('Compra não pode ser cancelada por aqui.',409);}
 if(!cfg.enabled)return err('Modo Compra desativado.',403);
 if(path===base&&method==='GET'){const stores=await all(db,'SELECT * FROM shopping_stores WHERE enabled=1 ORDER BY name');return json({stores:stores.map(storePublic),server_now:Date.now()});}
 const catalog=path.match(/^\/api\/private\/shopping\/stores\/(\d+)$/);
 if(catalog&&method==='GET'){
  const s=await one(db,'SELECT * FROM shopping_stores WHERE id=? AND enabled=1',Number(catalog[1]));if(!s)return err('Estabelecimento indisponível.',404);
  return json({store:storePublic(s),server_now:Date.now(),products:await all(db,'SELECT id,name,category,description,photo,price_cents FROM shopping_products WHERE store_id=? AND enabled=1 ORDER BY category,name',s.id)});
 }
 if(path===base+'/quote'&&method==='POST'){
  if(!(await serviceStatus(db)).enabled)return pausedResponse();
  const s=await one(db,'SELECT * FROM shopping_stores WHERE id=? AND enabled=1',Number(body.store_id));if(!s)return err('Estabelecimento indisponível.',404);
  if(!openingState(s.hours).open)return err('Estabelecimento fechado. '+openingState(s.hours).label,409);
  if(!Array.isArray(body.items)||!body.items.length||body.items.length>50)return err('Carrinho inválido.');
  const items=[],seen=new Set();let subtotal=0,qty=0;
  for(const item of body.items){if(!integer(item.id,1,1e9)||!integer(item.qty,1,99)||seen.has(item.id))return err('Quantidade inválida.');seen.add(item.id);const p=await one(db,'SELECT id,name,price_cents FROM shopping_products WHERE id=? AND store_id=? AND enabled=1',item.id,s.id);if(!p)return err('Produto indisponível. Atualize o carrinho.',409);subtotal+=p.price_cents*item.qty;qty+=item.qty;items.push({...p,qty:item.qty});}
  if(qty>200||subtotal>10000000)return err('Compra acima do limite.');
  if(!['PIX','DINHEIRO'].includes(body.payment_method))return err('Selecione Pix ou dinheiro para pagar na entrega.');
  const config=s.fee_mode? s:cfg;
  const purchase={store:storePublic(s),items,subtotal_cents:subtotal,fee_mode:config.fee_mode,fee_value:config.fee_value,minimum_cents:config.minimum_cents,courier_cents:config.courier_cents};
  return privateRoute(db,{path:'/api/private/quote',method:'POST',body:{...body,pickup_address:s.street,pickup_number:s.number,pickup_contact:s.name,pickup_phone:s.phone,originLat:s.lat,originLng:s.lng,count:1,size:undefined,weight:undefined,package_description:undefined},user,origin,shoppingQuote:purchase});
 }
 if(path===base+'/orders'&&method==='POST'){
  if(!(await serviceStatus(db)).enabled)return pausedResponse();
  const key=str(body.quote_id,100);
  const previous=await one(db,'SELECT id FROM shopping_orders WHERE quote_id=? AND user_id=?',key,user.id);if(previous){const existing=await one(db,'SELECT delivery_id,state FROM shopping_orders WHERE id=?',previous.id);const delivery={id:existing?.delivery_id};if(delivery.id)await clientPins(db,[delivery]);return existing?.delivery_id?json({ok:true,id:previous.id,delivery_id:existing.delivery_id,delivery_code:delivery.delivery_code}):err('Este é um pedido antigo. Consulte o suporte.',409);}
  const quote=await one(db,"SELECT details_json FROM private_quotes WHERE id=? AND user_id=? AND expires_at>datetime('now')",key,user.id);
  if(!quote)return err('Cotação expirada.',409);
  const details=JSON.parse(quote.details_json),p=details.purchase;if(!p)return err('Cotação inválida.',409);
  const store=await one(db,'SELECT id,hours FROM shopping_stores WHERE id=? AND enabled=1',p.store.id);if(!store)return err('Estabelecimento indisponível.',409);
  const opening=openingState(store.hours);if(!opening.open)return err('Estabelecimento fechado. '+opening.label,409);
  for(const item of p.items){const product=await one(db,'SELECT price_cents FROM shopping_products WHERE id=? AND store_id=? AND enabled=1',item.id,p.store.id);if(!product||product.price_cents!==item.price_cents)return err('O catálogo mudou. Recalcule a compra.',409);}
  const result=await privateRoute(db,{path:'/api/private/orders',method:'POST',body:{quote_id:key},user,origin,onOfferChange,shoppingDirect:true,shoppingWindow:{hours:store.hours,close_at:opening.close_at}});
  if(!result.ok)return result;
  const row=await one(db,'SELECT id,delivery_id FROM shopping_orders WHERE quote_id=? AND user_id=?',key,user.id);
  return row?json({ok:true,id:row.id,delivery_id:row.delivery_id,delivery_code:(await result.json()).delivery.delivery_code},result.status):err('Não foi possível registrar a compra.',409);
 }
 return err('Rota não encontrada.',404);
}
export async function courierShoppingUpdate(db,id,uid,body){
 if(!await shoppingReady(db))return err('Compra não encontrada.',404);
 const row=await one(db,"SELECT o.*,d.status FROM shopping_orders o JOIN deliveries d ON d.id=o.delivery_id WHERE o.delivery_id=? AND d.courier_user_id=? AND d.status='ENTREGA_ACEITA'",id,uid);
 if(!row)return err('Compra não encontrada ou já coletada.',404);
 const {purchase}=JSON.parse(row.details_json),checks=body.checklist;
 if(!checks||typeof checks!=='object'||Array.isArray(checks)||Object.keys(checks).length!==purchase.items.length||!purchase.items.every(i=>['found','missing'].includes(checks[i.id])))return err('Confira todos os itens.');
 const actual=body.actual_cents,reference=str(body.receipt_ref,180);
 if(!integer(actual,0,10000000))return err('Informe o valor do comprovante.');
 const receipt=String(body.receipt||'');
 if(receipt&&(!/^data:image\/(?:jpeg|png);base64,[A-Za-z0-9+/]+={0,2}$/.test(receipt)||receipt.length>240000))return err('Imagem inválida ou muito grande.');
 if(purchase.payment_flow==='COD'){
  if(actual<1||!purchase.items.some(i=>checks[i.id]==='found'))return err('Informe pelo menos um produto encontrado e o valor real da compra.');
  const changed=actual!==purchase.quoted_subtotal_cents||purchase.items.some(i=>checks[i.id]==='missing');
  if(changed&&body.customer_agreed!==true)return err('Confirme que o cliente concordou com os itens e o novo valor antes de continuar.');
  const total=shoppingTotals(actual,purchase,purchase.delivery_cents),updated={...purchase,...total};
  const details=JSON.parse(row.details_json);details.purchase=updated;details.price.total=(total.service_cents+total.delivery_cents)/100;details.price.extras=details.price.total-details.price.base;
  const result=await db.batch([
   q(db,"UPDATE shopping_orders SET details_json=?,checklist_json=?,actual_cents=?,receipt_ref=?,receipt=CASE WHEN ?='' THEN receipt ELSE ? END WHERE delivery_id=? AND EXISTS(SELECT 1 FROM deliveries WHERE id=? AND courier_user_id=? AND status='ENTREGA_ACEITA')",JSON.stringify(details),JSON.stringify(checks),actual,reference,receipt,receipt,id,id,uid),
   q(db,"UPDATE private_orders SET price_json=? WHERE delivery_id=? AND changes()>0",JSON.stringify({price:details.price,pricing:details.pricing,purchase:updated}),id),
   q(db,"UPDATE deliveries SET final_delivery_fee=?,courier_pay=round(courier_pay+?,2),updated_at=datetime('now') WHERE id=? AND changes()>0 AND courier_user_id=? AND status='ENTREGA_ACEITA'",details.price.total,(total.service_cents-purchase.service_cents)/100,id,uid)
  ]);
  return result[0].meta?.changes?json({ok:true,purchase:updated}):err('Compra alterada.',409);
 }
 const r=await run(db,"UPDATE shopping_orders SET checklist_json=?,actual_cents=?,receipt_ref=?,receipt=CASE WHEN ?='' THEN receipt ELSE ? END WHERE delivery_id=? AND EXISTS(SELECT 1 FROM deliveries WHERE id=? AND courier_user_id=? AND status='ENTREGA_ACEITA')",JSON.stringify(checks),actual,reference,receipt,receipt,id,id,uid);
 return r.meta?.changes?json({ok:true}):err('Compra alterada.',409);
}
export async function shoppingCanCollect(db,id){
 if(!await shoppingReady(db))return true;
 const r=await one(db,'SELECT details_json,checklist_json,actual_cents,receipt_ref,receipt FROM shopping_orders WHERE delivery_id=?',id);
 if(!r)return true;
 const {purchase}=JSON.parse(r.details_json),checks=JSON.parse(r.checklist_json);
 return purchase.payment_flow==='COD'?purchase.items.every(i=>['found','missing'].includes(checks[i.id]))&&purchase.items.some(i=>checks[i.id]==='found')&&r.actual_cents===purchase.subtotal_cents&&r.actual_cents>0:purchase.items.every(i=>checks[i.id]==='found')&&r.actual_cents===purchase.subtotal_cents&&!!(r.receipt_ref||r.receipt);
}

export async function shoppingCanDeliver(db,id){
 if(await managedPayment(db,id))return managedPaid(db,id);
 if(!await shoppingReady(db))return true;
 const r=await one(db,'SELECT details_json FROM shopping_orders WHERE delivery_id=?',id);
 if(!r||JSON.parse(r.details_json).purchase.payment_flow!=='COD')return true;
 const payment=(await paymentRows(db,[id])).get(id);
 return !!payment&&payment.amount_cents===JSON.parse(r.details_json).purchase.total_cents;
}
export async function courierShoppingPayment(db,id,uid,method,body){
 if(!await shoppingReady(db))return err('Compra não encontrada.',404);
 const row=await one(db,"SELECT o.details_json,d.status FROM shopping_orders o JOIN deliveries d ON d.id=o.delivery_id WHERE o.delivery_id=? AND d.courier_user_id=?",id,uid);
 if(!row)return err('Compra não encontrada.',404);
 const p=JSON.parse(row.details_json).purchase;
 if(p.payment_flow!=='COD')return err('Pedido legado: não cobre novamente as mercadorias.',409);
 if(!['SAIU_PARA_ENTREGA','ENTREGUE'].includes(row.status))return err('Confirme a compra e inicie a entrega antes de receber.',409);
 await ensurePayments(db);
 const existing=await one(db,'SELECT method,amount_cents,received_at FROM shopping_receipts WHERE delivery_id=?',id);
 if(existing)return json({payment:existing,total_cents:p.total_cents});
 if(row.status==='ENTREGUE')return err('Entrega encerrada.',409);
 if(method==='GET'){
  const cfg=await one(db,'SELECT * FROM shopping_pix_config WHERE id=1');
  return json({total_cents:p.total_cents,pix:cfg?pixPayload(cfg,p.total_cents,id):null,receiver:cfg?.receiver||null,payment:null});
 }
 if(method!=='POST'||!['PIX','DINHEIRO'].includes(body.method)||body.confirmed!==true||body.amount_cents!==p.total_cents)return err('Confirme o recebimento integral do valor atualizado.');
 const result=await db.batch([
 q(db,"INSERT INTO shopping_receipts(delivery_id,courier_id,method,amount_cents) SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM deliveries WHERE id=? AND courier_user_id=? AND status='SAIU_PARA_ENTREGA') ON CONFLICT(delivery_id) DO NOTHING",id,uid,body.method,p.total_cents,id,uid),
 q(db,"UPDATE deliveries SET payment_method=?,updated_at=datetime('now') WHERE id=? AND courier_user_id=? AND changes()>0",body.method,id,uid)
 ]);
 const payment=await one(db,'SELECT method,amount_cents,received_at FROM shopping_receipts WHERE delivery_id=?',id);
 return payment?json({payment,total_cents:p.total_cents}):err('Entrega alterada.',409);
}
