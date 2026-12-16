import {preregistrationStatus} from './preregistration.js';
import {dispatchQueuedNotificationById} from './whatsapp.js';
const q=(db,s,...p)=>db.prepare(s).bind(...p),one=(db,s,...p)=>q(db,s,...p).first();
const json=(v,status=200)=>new Response(JSON.stringify(v),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
export const DEFAULT_GROUP_URL='https://chat.whatsapp.com/EdWjFi6C4nyAJbIfrv5Xpn';
export const NOTICE_VERSION='welcome-2026-12-v1';
export const DEFAULT_WELCOME='🎉 *Parabéns, {nome}!*\n\nSeu cadastro na *CR Jornada Entregas* foi realizado com sucesso! 🏍️💚\n\nVocê já faz parte do nosso pré-lançamento. Explore a plataforma e envie suas sugestões enquanto preparamos o início das entregas.\n\n{beneficio}{grupo}🌐 https://entregas.crjornada.com\n\n*CR Jornada Entregas*';
export async function welcomeSettings(db){
 const table=await one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='customer_welcome_settings'");
 const row=table?await one(db,'SELECT * FROM customer_welcome_settings WHERE id=1'):null;
 return {enabled:row?!!row.enabled:true,group_url:row?.group_url??DEFAULT_GROUP_URL,message:row?.message||DEFAULT_WELCOME,promotion_enabled:!!row?.promotion_enabled};
}
export function welcomeMessage(cfg,name,eligible=false){
 const first=String(name||'cliente').trim().split(/\s+/)[0].replace(/[\r\n*_~]/g,'').slice(0,60);
 const group=cfg.group_url?'📲 *Participe do nosso grupo oficial!* Acompanhe novidades e o lançamento:\n'+cfg.group_url+'\n\n':'';
 const benefit=eligible&&cfg.promotion_enabled?'🎁 *Você está entre os primeiros 30 clientes!* No lançamento oficial, você terá direito a uma entrega grátis (desconto de 100% na taxa de entrega, dentro da área atendida; produtos e outras taxas não inclusos). Consulte a equipe para utilizar o benefício.\n\n':'';
 return cfg.message.replace(/\{nome\}|\{grupo\}|\{beneficio\}/g,k=>({'{nome}':first,'{grupo}':group,'{beneficio}':benefit}[k]));
}
export async function welcomeAdmin(db,method,body,user){
 if(user?.role!=='admin')return json({error:'Acesso negado.'},403);
 if(method==='GET')return json({...await welcomeSettings(db),preregistration:await preregistrationStatus(db)});
 if(method!=='PUT')return json({error:'Método inválido.'},405);
 const link=String(body?.group_url||'').trim(),message=String(body?.message||'').trim();
 if(typeof body?.enabled!=='boolean'||typeof body?.promotion_enabled!=='boolean'||!message||message.length>1800||link&&!/^https:\/\/chat\.whatsapp\.com\/[A-Za-z0-9_-]{10,100}$/.test(link))return json({error:'Confira a mensagem e o link de convite do grupo.'},400);
 await db.batch([db.prepare('CREATE TABLE IF NOT EXISTS customer_welcome_settings(id INTEGER PRIMARY KEY CHECK(id=1),enabled INTEGER NOT NULL,group_url TEXT NOT NULL,message TEXT NOT NULL,promotion_enabled INTEGER NOT NULL DEFAULT 0)'),q(db,'INSERT INTO customer_welcome_settings VALUES(1,?,?,?,?) ON CONFLICT(id) DO UPDATE SET enabled=excluded.enabled,group_url=excluded.group_url,message=excluded.message,promotion_enabled=excluded.promotion_enabled',Number(body.enabled),link,message,Number(body.promotion_enabled))]);
 return json(await welcomeSettings(db));
}
export async function scheduleWelcome(db,phone,name,notice,ctx){
 if(notice!==NOTICE_VERSION||!/^55\d{10,11}$/.test(phone))return;
 const cfg=await welcomeSettings(db);if(!cfg.enabled)return;
 const user=await one(db,'SELECT user_id FROM private_clients WHERE phone=?',phone);if(!user)return;
 const eligible=(await preregistrationStatus(db,user.user_id)).reserved;
 const key='CLIENT_WELCOME_'+phone;
 const message=welcomeMessage(cfg,name,eligible);
 const results=await db.batch([db.prepare("CREATE TABLE IF NOT EXISTS customer_welcome_receipts(user_id INTEGER PRIMARY KEY,notice_version TEXT NOT NULL,accepted_at TEXT NOT NULL DEFAULT(datetime('now')),benefit_reserved INTEGER NOT NULL DEFAULT 0)"),q(db,'INSERT OR IGNORE INTO customer_welcome_receipts(user_id,notice_version,benefit_reserved) VALUES(?,?,?)',user.user_id,NOTICE_VERSION,Number(eligible&&cfg.promotion_enabled)),q(db,"INSERT INTO notification_queue(idempotency_key,delivery_id,notification_type,recipient_number,message_body,status,attempts,max_attempts,next_retry_at) VALUES(?,NULL,'BOAS_VINDAS_CLIENTE',?,?,'PENDING',0,6,datetime('now')) ON CONFLICT(idempotency_key) DO NOTHING",key,phone,message)]);
 if(!results[2]?.meta?.changes||!ctx?.waitUntil)return;
 const job=await one(db,'SELECT id FROM notification_queue WHERE idempotency_key=?',key);
 if(job&&ctx?.waitUntil)ctx.waitUntil(dispatchQueuedNotificationById(db,job.id).catch(()=>{}));
}
