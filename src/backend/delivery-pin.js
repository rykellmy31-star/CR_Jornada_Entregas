// Keep the code outside deliveries: generic exports, offers and courier reads
// must never include the answer. Create it in the order's own transaction.
const schema=`CREATE TABLE IF NOT EXISTS delivery_pins(
 delivery_id INTEGER PRIMARY KEY REFERENCES deliveries(id) ON DELETE CASCADE,
 pin TEXT NOT NULL CHECK(pin GLOB '[0-9][0-9][0-9][0-9]'),
 failures INTEGER NOT NULL DEFAULT 0, last_failure INTEGER NOT NULL DEFAULT 0)`;

function randomPin(){
 const n=new Uint16Array(1);
 do{crypto.getRandomValues(n)}while(n[0]>=60000);
 return String(n[0]%10000).padStart(4,'0');
}
export async function pinInsert(db,orderCode,key){
 await db.prepare(schema).run();
 return db.prepare(`INSERT OR IGNORE INTO delivery_pins(delivery_id,pin)
  SELECT id,? FROM deliveries WHERE order_code=? AND idempotency_key=?`).bind(randomPin(),orderCode,key);
}
const installed=db=>db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='delivery_pins'").first();
export async function clientPins(db,orders){
 const active=orders.filter(d=>d&&!['ENTREGUE','CANCELADA'].includes(d.status));
 if(!active.length||!await installed(db))return;
 const {results}=await db.prepare(`SELECT p.delivery_id,p.pin FROM delivery_pins p JOIN deliveries d ON d.id=p.delivery_id
 WHERE d.status IN ('PEDIDO_COLETADO','SAIU_PARA_ENTREGA') AND p.delivery_id IN (${active.map(()=>'?').join(',')})`).bind(...active.map(d=>d.id)).all();
 const codes=new Map(results.map(r=>[r.delivery_id,r.pin]));
 for(const d of active)if(codes.has(d.id))d.delivery_code=codes.get(d.id);
}
export async function flagPins(db,orders){
 const active=orders.filter(d=>d.status==='SAIU_PARA_ENTREGA');
 if(!active.length||!await installed(db))return;
 const {results}=await db.prepare(`SELECT delivery_id FROM delivery_pins WHERE delivery_id IN (${active.map(()=>'?').join(',')})`).bind(...active.map(d=>d.id)).all();
 const ids=new Set(results.map(r=>r.delivery_id));
 for(const d of active)d.code_required=ids.has(d.id);
}
export async function pinError(db,id,value){
 if(!await installed(db))return null;
 const row=await db.prepare('SELECT pin,failures,last_failure FROM delivery_pins WHERE delivery_id=?').bind(id).first();
 if(!row)return null;
 if(typeof value!=='string'||!/^\d{4}$/.test(value))return {status:428,error:'Informe os 4 números do código de entrega do cliente.'};
 const now=Math.floor(Date.now()/1000);
 if(row.failures>=5&&now-row.last_failure<300)return {status:429,error:'Limite de tentativas. Aguarde 5 minutos.'};
 if(value===row.pin)return null;
 await db.prepare(`UPDATE delivery_pins SET failures=CASE WHEN last_failure<=? THEN 1 ELSE failures+1 END,
 last_failure=? WHERE delivery_id=? AND (failures<5 OR last_failure<=?)`).bind(now-300,now,id,now-300).run();
 return {status:409,error:'Código incorreto. Confira os 4 números com o cliente.'};
}
