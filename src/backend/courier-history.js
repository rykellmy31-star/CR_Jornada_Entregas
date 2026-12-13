const q=(db,s,...p)=>db.prepare(s).bind(...p);
const all=async(db,s,...p)=>(await q(db,s,...p).all()).results||[];
const json=(x,status=200)=>new Response(JSON.stringify(x),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
const validDate=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
export async function courierHistory(db,uid,params){
 const start=params?.get('start'),end=params?.get('end'),page=Number(params?.get('page')||1);
 if(!validDate(start)||!validDate(end)||start>end||!Number.isSafeInteger(page)||page<1||page>100000)return json({error:'Informe um período válido.'},400);
 const tables=new Set((await all(db,"SELECT name FROM sqlite_master WHERE type='table' AND name IN ('private_orders','shopping_orders','shopping_receipts','courier_charges')")).map(r=>r.name));
 const s=tables.has('shopping_orders'),p=tables.has('private_orders'),sr=tables.has('shopping_receipts'),cc=tables.has('courier_charges');
 const joins=(s?' LEFT JOIN shopping_orders s ON s.delivery_id=d.id':'')+(p?' LEFT JOIN private_orders p ON p.delivery_id=d.id':'')+(sr?' LEFT JOIN shopping_receipts sr ON sr.delivery_id=d.id':'')+(cc?' LEFT JOIN courier_charges cc ON cc.delivery_id=d.id':'');
 const kind=(s||p)?"CASE "+(s?"WHEN s.delivery_id IS NOT NULL THEN 'COMPRA' ":"")+(p?"WHEN p.delivery_id IS NOT NULL THEN 'PARTICULAR' ":"")+"ELSE 'ESTABELECIMENTO' END":"'ESTABELECIMENTO'";
 const name="CASE WHEN "+kind+"='PARTICULAR' THEN NULL ELSE coalesce("+(s?"nullif(json_extract(s.details_json,'$.purchase.store.name'),'')":"NULL")+",e.trade_name) END";
 const method="coalesce("+(cc?"cc.method,":"")+(sr?"sr.method,":"")+"nullif(d.payment_method,''),'NAO_INFORMADO')";
 const paid=cc&&sr?"CASE WHEN cc.delivery_id IS NOT NULL THEN CASE WHEN cc.status='paid' AND cc.received_cents=cc.amount_cents THEN cc.received_cents END ELSE sr.amount_cents END":cc?"CASE WHEN cc.status='paid' AND cc.received_cents=cc.amount_cents THEN cc.received_cents END":sr?"sr.amount_cents":"NULL";
 const goods=s?"s.actual_cents":"NULL",earn="CAST(round(coalesce(d.courier_pay,0)*100) AS INTEGER)";
 const common=" FROM deliveries d LEFT JOIN pharmacies e ON e.id=d.pharmacy_id"+joins+" WHERE d.courier_user_id=? AND d.status='ENTREGUE' AND date(d.delivered_at,'-3 hours') BETWEEN ? AND ?";
 const args=[uid,start,end];
 const grouped=await all(db,"SELECT "+method+" AS method,count(*) AS count,coalesce(sum("+earn+"),0) AS earnings_cents"+common+" GROUP BY 1",...args);
 const count=grouped.reduce((n,r)=>n+Number(r.count),0),earnings_cents=grouped.reduce((n,r)=>n+Number(r.earnings_cents),0);
 const deliveries=await all(db,"SELECT d.id,d.order_code,d.delivered_at,"+kind+" AS kind,"+name+" AS establishment_name,"+method+" AS payment_method,"+earn+" AS earnings_cents,"+paid+" AS confirmed_received_cents,"+goods+" AS goods_cents"+common+" ORDER BY d.delivered_at DESC,d.id DESC LIMIT 50 OFFSET ?",...args,(page-1)*50);
 return json({start,end,page,page_size:50,count,earnings_cents,by_payment:grouped,deliveries});
}
