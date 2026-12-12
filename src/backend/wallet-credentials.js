// Mercado Pago credentials: encrypted at rest with a separate server-only key.
const enc=new TextEncoder(),dec=new TextDecoder();
const hex=b=>Array.from(b,x=>x.toString(16).padStart(2,'0')).join('');
const bytes=s=>Uint8Array.from(s.match(/../g)||[],x=>parseInt(x,16));
const q=(db,s,...p)=>db.prepare(s).bind(...p);
const one=(db,s,...p)=>q(db,s,...p).first();
const aad=enc.encode('cr-jornada:mercadopago:credentials:v1');
export const credentialsSchema="CREATE TABLE IF NOT EXISTS wallet_mp_credentials(id INTEGER PRIMARY KEY CHECK(id=1),ciphertext TEXT NOT NULL,iv TEXT NOT NULL,account_id TEXT NOT NULL,updated_by INTEGER NOT NULL REFERENCES users(id),updated_at TEXT NOT NULL DEFAULT(datetime('now')))";
const protectionValue=env=>typeof env.WALLET_CREDENTIALS_KEY==='string'?env.WALLET_CREDENTIALS_KEY.trim():'';
export const encryptionReady=env=>/^[a-f0-9]{64}$/i.test(protectionValue(env));
export const protectionStatus=env=>encryptionReady(env)?'ready':env.WALLET_CREDENTIALS_KEY==null||env.WALLET_CREDENTIALS_KEY===''?'missing':'invalid_format';
async function encryptionKey(env){
 if(!encryptionReady(env))throw Error('Chave de proteção do servidor indisponível.');
 return crypto.subtle.importKey('raw',bytes(protectionValue(env)),{name:'AES-GCM'},false,['encrypt','decrypt']);
}
async function stored(db){
 const exists=await one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='wallet_mp_credentials'");
 return exists?one(db,'SELECT * FROM wallet_mp_credentials WHERE id=1'):null;
}
export async function resolveCredentials(db,env){
 const row=await stored(db);
 if(!row)return {DB:db,MERCADO_PAGO_ACCESS_TOKEN:env.MERCADO_PAGO_ACCESS_TOKEN,MERCADO_PAGO_WEBHOOK_SECRET:env.MERCADO_PAGO_WEBHOOK_SECRET};
 const raw=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes(row.iv),additionalData:aad},await encryptionKey(env),bytes(row.ciphertext));
 const data=JSON.parse(dec.decode(raw));
 if(!data.token||!data.secret||data.account!==row.account_id)throw Error('Credenciais protegidas indisponíveis.');
 return {DB:db,MERCADO_PAGO_ACCESS_TOKEN:data.token,MERCADO_PAGO_WEBHOOK_SECRET:data.secret,MERCADO_PAGO_ACCOUNT_ID:row.account_id};
}
export async function credentialStatus(db,env){
 const row=await stored(db);
 let configured=false;
 try{const c=await resolveCredentials(db,env);configured=!!(c.MERCADO_PAGO_ACCESS_TOKEN&&c.MERCADO_PAGO_WEBHOOK_SECRET)}catch{}
 return {configured,storage_ready:encryptionReady(env),protection_status:protectionStatus(env),source:row?'panel':configured?'server':'none',account_id:row?.account_id||null,updated_at:row?.updated_at||null};
}
export async function checkAccount(token){
 const r=await fetch('https://api.mercadopago.com/users/me',{headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(15000)});
 if(!r.ok)throw Error('Mercado Pago recusou a conexão. Confira o Access Token.');
 const data=await r.json(),id=String(data.id||'');
 if(!/^\d+$/.test(id)||data.site_id!=='MLB')throw Error('Use uma conta brasileira válida do Mercado Pago.');
 return id;
}
export async function saveCredentials(db,env,user,body){
 if(!encryptionReady(env))throw Error('Chave de proteção do servidor indisponível.');
 const token=String(body.access_token||'').trim(),secret=String(body.webhook_secret||'').trim();
 if(!/^APP_USR-[A-Za-z0-9_-]{20,500}$/.test(token)||!(/^[A-Za-z0-9_-]{16,512}$/.test(secret)))throw Error('Informe o Access Token de produção e a assinatura secreta.');
 const account=await checkAccount(token);
 const previous=await stored(db);
 // Never silently redirect customer funds to a different account.
 if(previous&&previous.account_id!==account)throw Error('A conta recebedora já está vinculada. Troca de conta exige revisão das recargas.');
 if(!previous){
  const history=await one(db,'SELECT id FROM wallet_topups LIMIT 1');
  if(history){
   if(!env.MERCADO_PAGO_ACCESS_TOKEN||await checkAccount(env.MERCADO_PAGO_ACCESS_TOKEN)!==account)throw Error('A conta recebedora anterior precisa ser preservada.');
  }
 }
 const iv=crypto.getRandomValues(new Uint8Array(12));
 const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad},await encryptionKey(env),enc.encode(JSON.stringify({token,secret,account})));
 await db.prepare(credentialsSchema).run();
 const r=await q(db,"INSERT INTO wallet_mp_credentials(id,ciphertext,iv,account_id,updated_by) VALUES(1,?,?,?,?) ON CONFLICT(id) DO UPDATE SET ciphertext=excluded.ciphertext,iv=excluded.iv,updated_by=excluded.updated_by,updated_at=datetime('now') WHERE wallet_mp_credentials.account_id=excluded.account_id",hex(new Uint8Array(ciphertext)),hex(iv),account,user.id).run();
 if(!r.meta?.changes)throw Error('A conta recebedora já está vinculada.');
 return credentialStatus(db,env);
}
