import {expireAreas} from './proximity.js';
import {getEvolutionStatus} from './whatsapp.js';

const schema='CREATE TABLE IF NOT EXISTS ops_samples (slot INTEGER PRIMARY KEY,db_ms INTEGER,route_ms INTEGER,wa TEXT,wa_ms INTEGER,incident TEXT,notified INTEGER DEFAULT 0)';
const indexes=[
 'CREATE INDEX IF NOT EXISTS ops_offer_user ON courier_offers(courier_user_id,state,expires_at)',
 'CREATE INDEX IF NOT EXISTS ops_offer_expiry ON courier_offers(state,expires_at,delivery_id)',
 'CREATE INDEX IF NOT EXISTS ops_dispatch ON deliveries(status,courier_user_id,id)',
 'CREATE INDEX IF NOT EXISTS ops_queue ON notification_queue(status,next_retry_at)',
 'CREATE INDEX IF NOT EXISTS ops_push ON push_delivery_logs(created_at,status)'
];
const configured=e=>Boolean(e.TELEGRAM_BOT_TOKEN&&e.TELEGRAM_CHAT_ID);
async function probeRoutes(config){
 if(config?.maps_provider!=='osrm'||config.osrm_base_url?.replace(/\/$/,'')!=='https://rotas.crjornada.com')return null;
 const start=Date.now();
 try{
  const headers=config.maps_api_key?{Authorization:'Bearer '+config.maps_api_key.trim()}:{};
  const r=await fetch('https://rotas.crjornada.com/route/v1/driving/-40.3306,-17.1653;-40.3321,-17.1660?overview=false',{headers,redirect:'error',signal:AbortSignal.timeout(5000)});
  if(r.ok&&(await r.json()).code==='Ok')return Date.now()-start;
 }catch{}
 return -1;
}
export function faults({db_ms,route_ms,wa,wa_ms}){
 const issues=[];
 if(db_ms>1000)issues.push('banco lento');
 if(route_ms===-1)issues.push('rotas indisponíveis');
 else if(route_ms>2000)issues.push('rotas lentas');
 if(!['CONECTADO','NAO_CONFIGURADO'].includes(wa))issues.push('WhatsApp sem conexão confirmada');
 else if(wa_ms>3000)issues.push('WhatsApp lento');
 return issues.join(', ');
}
async function notify(env,incident){
 const r=await fetch('https://api.telegram.org/bot'+env.TELEGRAM_BOT_TOKEN+'/sendMessage',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({chat_id:env.TELEGRAM_CHAT_ID,text:'CR Jornada Entregas • '+(incident||'Serviços normalizados')}),signal:AbortSignal.timeout(5000),redirect:'error'});
 return r.ok&&(await r.json()).ok;
}
export async function sampleHealth(env){
 const db=env.DB,slot=Math.floor(Date.now()/120000);
 await db.prepare(schema).run();
 const last=await db.prepare('SELECT slot,incident FROM ops_samples ORDER BY slot DESC LIMIT 1').first();
 if(last?.slot===slot)return;
 if(!last||slot%720===0){
  for(const query of indexes)await db.prepare(query).run();
 }
 await expireAreas(db);
 const start=Date.now();
 const config=await db.prepare('SELECT maps_provider,osrm_base_url,maps_api_key FROM api_configurations WHERE id=1').first();
 const db_ms=Date.now()-start,at=Date.now();
 const [route_ms,{wa,wa_ms}]=await Promise.all([probeRoutes(config),getEvolutionStatus(db,{updateDb:false}).catch(()=>({status:'ERRO'})).then(r=>({wa:r.status||'ERRO',wa_ms:Date.now()-at}))]);
 const incident=faults({db_ms,route_ms,wa,wa_ms});
 const write=await db.prepare('INSERT OR IGNORE INTO ops_samples(slot,db_ms,route_ms,wa,wa_ms,incident) VALUES(?,?,?,?,?,?)').bind(slot,db_ms,route_ms,wa,wa_ms,incident).run();
 if(slot%30===0)await db.prepare('DELETE FROM ops_samples WHERE slot<?').bind(slot-5040).run();
 if(!write.meta.changes||!configured(env)||last?.incident!==incident||last.slot!==slot-1)return;
 const alert=await db.prepare('SELECT slot,incident FROM ops_samples WHERE notified=1 ORDER BY slot DESC LIMIT 1').first();
 if((alert?.incident||'')===incident||(incident&&alert&&slot-alert.slot<15))return;
 if(await notify(env,incident))await db.prepare('UPDATE ops_samples SET notified=1 WHERE slot=?').bind(slot).run();
}
export async function operations(env){
 const db=env.DB;
 const exists=await db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='ops_samples'").first();
 const rows=async sql=>(await db.prepare(sql).all()).results;
 const [history,heat,hours,push,queue]=await Promise.all([
  exists?rows('SELECT slot,db_ms,route_ms,wa,wa_ms,incident,notified FROM ops_samples ORDER BY slot DESC LIMIT 60'):[],
  rows("SELECT round(dest_lat,3) lat,round(dest_lng,3) lng,count(*) n FROM deliveries WHERE created_at>=datetime('now','-30 days') AND status!='CANCELADA' AND dest_lat BETWEEN -90 AND 90 AND dest_lng BETWEEN -180 AND 180 GROUP BY 1,2 ORDER BY n DESC LIMIT 500"),
  rows("SELECT strftime('%H',created_at,'-3 hours') hour,count(*) n FROM deliveries WHERE created_at>=datetime('now','-30 days') AND status!='CANCELADA' GROUP BY 1 ORDER BY n DESC LIMIT 3"),
  rows("SELECT status,count(*) n FROM push_delivery_logs WHERE created_at>=datetime('now','-1 day') GROUP BY status"),
  rows("SELECT status,count(*) n FROM notification_queue WHERE status IN ('FAILED','PENDING') GROUP BY status")
 ]);
 return {history,heat,hours,push,queue,telegram:configured(env)};
}
