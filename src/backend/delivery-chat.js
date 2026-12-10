const active="('ENTREGA_ACEITA','PEDIDO_COLETADO','SAIU_PARA_ENTREGA')";
const q=(db,s,...p)=>db.prepare(s).bind(...p);
const one=(db,s,...p)=>q(db,s,...p).first();
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'}});
const err=(error,status=400)=>json({error},status);
async function exists(db){return !!await one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='delivery_chat_messages'")}
async function ensure(db){if(await exists(db))return;await db.batch([db.prepare("CREATE TABLE IF NOT EXISTS delivery_chat_messages (id INTEGER PRIMARY KEY AUTOINCREMENT,delivery_id INTEGER NOT NULL REFERENCES deliveries(id) ON DELETE CASCADE,courier_id INTEGER NOT NULL REFERENCES users(id),sender TEXT NOT NULL CHECK(sender IN ('client','courier')),body TEXT NOT NULL,nonce TEXT NOT NULL,created_at TEXT NOT NULL DEFAULT (datetime('now')),read_at TEXT,UNIQUE(delivery_id,courier_id,sender,nonce))"),db.prepare("CREATE INDEX IF NOT EXISTS idx_delivery_chat_thread ON delivery_chat_messages(delivery_id,courier_id,id)")]);}
export async function chatSummary(db,d,side){if(!['ENTREGA_ACEITA','PEDIDO_COLETADO','SAIU_PARA_ENTREGA'].includes(d.status))return null;
 const row=await one(db,'SELECT d.courier_user_id FROM deliveries d JOIN private_orders p ON p.delivery_id=d.id WHERE d.id=? AND d.courier_user_id IS NOT NULL AND d.status IN '+active,d.id);
 if(!row)return null;if(!await exists(db))return {unread:0};
 const count=await one(db,'SELECT count(*) AS total FROM delivery_chat_messages WHERE delivery_id=? AND courier_id=? AND sender<>? AND read_at IS NULL',d.id,row.courier_user_id,side);
 return {unread:Number(count?.total||0)};
}
export async function deliveryChat(db,{id,side,userId,token,body}){
 if(!Number.isSafeInteger(id)||id<=0)return err('Entrega não encontrada.',404);
 const condition=side==='courier'?'d.courier_user_id=?':token?'d.idempotency_key=? AND p.user_id=?':'p.user_id=?';
 const args=side==='courier'?[userId]:token?['PRIVATE_'+token,userId]:[userId];
 const where='d.id=? AND '+condition;
 const d=await one(db,'SELECT d.id,d.courier_user_id,d.status FROM deliveries d JOIN private_orders p ON p.delivery_id=d.id WHERE '+where,id,...args);
 if(!d)return err('Entrega não encontrada.',404);
 if(!d.courier_user_id||!['ENTREGA_ACEITA','PEDIDO_COLETADO','SAIU_PARA_ENTREGA'].includes(d.status))return err('Chat disponível somente durante a entrega.',409);
 await ensure(db);
 const cid=d.courier_user_id;
 if(body.action==='send'){
  const msg=typeof body.message==='string'?body.message.trim():'',nonce=body.nonce;
  if(!msg||msg.length>500||typeof nonce!=='string'||!/^[a-zA-Z0-9_-]{16,80}$/.test(nonce))return err('Mensagem inválida (até 500 caracteres).');
  const existing=await one(db,'SELECT id FROM delivery_chat_messages WHERE delivery_id=? AND courier_id=? AND sender=? AND nonce=?',id,cid,side,nonce);
  if(!existing){
   const r=await q(db,"INSERT OR IGNORE INTO delivery_chat_messages(delivery_id,courier_id,sender,body,nonce) SELECT d.id,d.courier_user_id,?,?,? FROM deliveries d JOIN private_orders p ON p.delivery_id=d.id WHERE "+where+" AND d.courier_user_id=? AND d.status IN "+active+" AND (SELECT count(*) FROM delivery_chat_messages WHERE delivery_id=d.id AND courier_id=d.courier_user_id)<500 AND (SELECT count(*) FROM delivery_chat_messages WHERE delivery_id=d.id AND courier_id=d.courier_user_id AND sender=? AND created_at>=datetime('now','-1 minute'))<20",side,msg,nonce,id,...args,cid,side).run();
   if(!Number(r.meta?.changes||0))return err('Limite de mensagens ou entrega encerrada. Tente novamente.',429);
  }
 }else if(body.action!=='read')return err('Ação inválida.');
 // Re-check assignment/status at read time; never return another courier's thread.
 const rows=(await q(db,'SELECT m.id,m.sender,m.body,m.created_at FROM delivery_chat_messages m JOIN deliveries d ON d.id=m.delivery_id JOIN private_orders p ON p.delivery_id=d.id WHERE '+where+' AND d.courier_user_id=? AND m.courier_id=? AND d.status IN '+active+' ORDER BY m.id DESC LIMIT 100',id,...args,cid,cid).all()).results||[];
 const last=rows[0]?.id||0;
 if(last)await q(db,"UPDATE delivery_chat_messages SET read_at=datetime('now') WHERE delivery_id=? AND courier_id=? AND sender<>? AND read_at IS NULL AND id<=?",id,cid,side,last).run();
 return json({messages:rows.reverse(),side});
}
