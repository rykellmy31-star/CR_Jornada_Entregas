// Content-addressed JPEG and WebP assets stored separately from the catalog JSON.
// These are public catalog photos, not private customer documents.
const prefix='/api/public/shopping-image/';
const maxEncoded=160000;
const table="CREATE TABLE IF NOT EXISTS shopping_images(id TEXT PRIMARY KEY, data TEXT NOT NULL)";
const q=(db,s,...p)=>db.prepare(s).bind(...p);
export async function prepareCatalogPhoto(db,v){
 if(v===undefined||v===null||v==='')return {ref:'',statement:null};
 if(typeof v!=='string')return null;
 if(/^\/api\/public\/shopping-image\/[0-9a-f]{64}$/.test(v)){
  const exists=await q(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='shopping_images'").first();
  if(!exists||!await q(db,'SELECT id FROM shopping_images WHERE id=?',v.slice(prefix.length)).first())return null;
  return {ref:v,statement:null};
 }
 // Preserve compatibility with old catalog records and older admin bundles.
 if(v.startsWith('https://')&&v.length<=1000){try{const u=new URL(v);if(u.protocol==='https:')return {ref:u.href,statement:null}}catch{}return null;}
 const m=v.match(/^data:image\/(?:jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/);
 if(!m||m[1].length>maxEncoded||m[1].length%4)return null;
 let raw;try{raw=Uint8Array.from(atob(m[1]),c=>c.charCodeAt(0))}catch{return null;}
 if(v.startsWith('data:image/webp;')){
  const view=new DataView(raw.buffer),tag=i=>String.fromCharCode(...raw.slice(i,i+4));
  if(raw.length<30||tag(0)!=='RIFF'||view.getUint32(4,true)!==raw.length-8||tag(8)!=='WEBP'||tag(12)!=='VP8 '||view.getUint32(16,true)+20+(view.getUint32(16,true)%2)!==raw.length)return null;
  if(raw[23]!==157||raw[24]!==1||raw[25]!==42)return null;
  for(const i of [26,28]){const edge=view.getUint16(i,true)&16383;if(!edge||edge>4096)return null}
 }else if(raw.length<64||raw[0]!==255||raw[1]!==216||raw[2]!==255||raw.at(-2)!==255||raw.at(-1)!==217)return null;
 const id=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',raw)),b=>b.toString(16).padStart(2,'0')).join('');
 await db.prepare(table).run();
 return {ref:prefix+id,statement:q(db,'INSERT OR IGNORE INTO shopping_images(id,data) VALUES(?,?)',id,m[1])};
}
export async function catalogImageResponse(db,path,method,ifNoneMatch){
 const id=path.slice(prefix.length);
 const missing=()=>new Response(null,{status:404,headers:{'Cache-Control':'no-store'}});
 if(!/^[0-9a-f]{64}$/.test(id)||!['GET','HEAD'].includes(method))return missing();
 if(!await q(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='shopping_images'").first())return missing();
 const row=await q(db,'SELECT data FROM shopping_images WHERE id=?',id).first();
 if(!row)return missing();
 const etag='"'+id+'"',headers={'Content-Type':row.data.startsWith('UklGR')?'image/webp':'image/jpeg','Cache-Control':'public, max-age=31536000, immutable','ETag':etag,'X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox"};
 if(ifNoneMatch===etag)return new Response(null,{status:304,headers});
 const raw=Uint8Array.from(atob(row.data),c=>c.charCodeAt(0));
 headers['Content-Length']=String(raw.length);
 return new Response(method==='HEAD'?null:raw,{headers});
}
