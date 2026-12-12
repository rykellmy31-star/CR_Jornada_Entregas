// Checkout Transparente Orders. The resource is always read from Mercado Pago,
// never credited from a webhook body. Numeric legacy payment IDs remain separate.
export const orderId=v=>/^ORD[A-Z0-9]{12,60}$/i.test(String(v||''));
export const orderIntentSchema="CREATE TABLE IF NOT EXISTS wallet_order_intents(topup_id TEXT PRIMARY KEY REFERENCES wallet_topups(id))";
export const hookSchema="CREATE TABLE IF NOT EXISTS wallet_order_hook_status(id INTEGER PRIMARY KEY CHECK(id=1),verified_at TEXT NOT NULL)";
export function orderPayload(t){
 const amount=(t.amount_cents/100).toFixed(2);
 return {type:'online',processing_mode:'automatic',total_amount:amount,external_reference:'CRJO_'+t.id,description:'Crédito pré-pago CR Jornada Entregas',config:{location:{state_id:'BR-BA'}},transactions:{payments:[{amount,payment_method:{id:'pix',type:'bank_transfer'},expiration_time:'PT1H'}]},payer:{email:t.email,identification:{type:t.document_type,number:t.document_number}}};
}
export function orderSnapshot(o,cents,account){
 if(!o||!orderId(o.id)||!/^CRJO_[a-f0-9-]{36}$/.test(String(o.external_reference))||o.type!=='online'||o.country_code!=='BRA'||o.live_mode===false||String(o.user_id||'')!==String(account||'')||!account||o.currency_id&&o.currency_id!=='BRL')return null;
 const payments=o.transactions?.payments;
 if(!Array.isArray(payments)||payments.length!==1)return null;
 const p=payments[0],m=p.payment_method;
 if(m?.id!=='pix'||m.type!=='bank_transfer'||/\/sandbox\//i.test(String(m.ticket_url||'')))return null;
 let amount;
 try{amount=cents(o.total_amount);if(amount<=0||cents(p.amount)!==amount)return null;}catch{return null}
 const s=o.status,d=o.status_detail;
 let status='pending',target=null;
 if(s==='refunded'||s==='charged_back'){status=s;target=0}
 else if(s==='processed'&&['accredited','partially_refunded'].includes(d)){
  if(p.status!=='processed'||!['accredited','partially_refunded'].includes(p.status_detail))return null;
  // A production Pix must have either explicit live mode or a real Pix trace.
  // Orders GET may omit live_mode, unlike legacy Payments.
  if(o.live_mode!==true&&!/^PIX[A-Za-z0-9]{15,80}$|^E[A-Za-z0-9]{20,80}$/.test(String(m.e2e_id||'')))return null;
  try{if(cents(o.total_paid_amount)!==amount||cents(p.paid_amount)!==amount)return null;}catch{return null}
  let refunded=0;
  if(d==='partially_refunded'||p.status_detail==='partially_refunded'){
   const rs=o.transactions.refunds;
   if(!Array.isArray(rs)||!rs.length)return null;
   const ids=new Set();
   for(const r of rs){
    if(!r.id||ids.has(r.id)||r.transaction_id!==p.id)return null;ids.add(r.id);
    if(!['processed','refunded'].includes(r.status))return null;
    try{refunded+=cents(r.amount)}catch{return null}
   }
   if(refunded<=0||refunded>=amount)return null;
  }
  status='approved';target=amount-refunded;
 }else if(s==='canceled'||s==='failed'){status=s==='canceled'?'cancelled':'rejected'}
 else if(s==='processing'){status='in_process'}
 else if(!['created','action_required'].includes(s))return null;
 return {id:String(o.id).toUpperCase(),reference:o.external_reference.slice(5),amount,status,target,qr:m};
}
