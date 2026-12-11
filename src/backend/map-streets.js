// Locally managed street corrections. The immutable PMTiles basemap is never changed.
const schema="CREATE TABLE IF NOT EXISTS map_street_edits (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, original_name TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL CHECK(kind IN ('new','correction')), coordinates_json TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL DEFAULT (datetime('now')), deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0,1)))";
const clean=v=>typeof v==='string'?v.trim():'';
export function validateStreet(body){
 const name=clean(body?.name),original_name=clean(body?.original_name),kind=body?.kind;
 if(!name||name.length>150||original_name.length>150||!['new','correction'].includes(kind))return {error:'Informe nome e tipo de rua válidos.'};
 if(kind==='correction'&&!original_name)return {error:'Informe o nome anterior (ou Sem nome).'};
 const coordinates=body?.coordinates;
 if(!Array.isArray(coordinates)||coordinates.length<2||coordinates.length>250)return {error:'Desenhe de 2 a 250 pontos para a rua.'};
 if(coordinates.some(p=>!Array.isArray(p)||p.length!==2||p.some(n=>typeof n!=='number'||!Number.isFinite(n))||Math.abs(p[0])>180||Math.abs(p[1])>85))return {error:'Coordenadas inválidas.'};
 const rounded=coordinates.map(p=>p.map(n=>Number(n.toFixed(6))));
 if(new Set(rounded.map(p=>p.join(','))).size<2)return {error:'A rua precisa ter pelo menos dois pontos diferentes.'};
 return {name,original_name:kind==='correction'?original_name:'',kind,coordinates:rounded};
}
async function ensure(db){await db.prepare(schema).run()}
export async function streetFeatures(db){
 await ensure(db);
 const rows=(await db.prepare('SELECT id,name,original_name,kind,coordinates_json,revision,updated_at FROM map_street_edits WHERE deleted=0 ORDER BY id').all()).results||[];
 return {type:'FeatureCollection',features:rows.map(r=>({type:'Feature',id:r.id,geometry:{type:'LineString',coordinates:JSON.parse(r.coordinates_json)},properties:{name:r.name,original_name:r.original_name,kind:r.kind,revision:r.revision,updated_at:r.updated_at}}))};
}
export async function mutateStreet(db,method,id,body){
 await ensure(db);
 if(method==='POST'){
  const v=validateStreet(body);if(v.error)return {status:400,error:v.error};
  const count=await db.prepare('SELECT COUNT(*) AS total FROM map_street_edits WHERE deleted=0').first();
  if(Number(count.total)>=1000)return {status:409,error:'Limite de 1.000 correções ativas atingido. Exporte e revise o mapa.'};
  const res=await db.prepare('INSERT INTO map_street_edits(name,original_name,kind,coordinates_json) VALUES(?,?,?,?)').bind(v.name,v.original_name,v.kind,JSON.stringify(v.coordinates)).run();
  return {status:201,id:Number(res.meta.last_row_id)};
 }
 const row=await db.prepare('SELECT revision FROM map_street_edits WHERE id=? AND deleted=0').bind(id).first();
 if(!row)return {status:404,error:'Rua não encontrada.'};
 if(!Number.isInteger(body?.revision)||body.revision!==Number(row.revision))return {status:409,error:'A rua foi alterada. Recarregue o editor.'};
 let res;
 if(method==='DELETE')res=await db.prepare("UPDATE map_street_edits SET deleted=1,revision=revision+1,updated_at=datetime('now') WHERE id=? AND revision=? AND deleted=0").bind(id,body.revision).run();
 else {
  const v=validateStreet(body);if(v.error)return {status:400,error:v.error};
  res=await db.prepare("UPDATE map_street_edits SET name=?,original_name=?,kind=?,coordinates_json=?,revision=revision+1,updated_at=datetime('now') WHERE id=? AND revision=? AND deleted=0").bind(v.name,v.original_name,v.kind,JSON.stringify(v.coordinates),id,body.revision).run();
 }
 if(!res.meta.changes)return {status:409,error:'A rua foi alterada. Recarregue o editor.'};
 return {status:200,id};
}

// Street names tied to the source vector feature ID, not to a global name.
const nameSchema="CREATE TABLE IF NOT EXISTS map_street_names (source_id TEXT PRIMARY KEY, name TEXT NOT NULL, original_name TEXT NOT NULL DEFAULT '', revision INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL DEFAULT (datetime('now')))";
export async function streetNames(db){
 await db.prepare(nameSchema).run();
 const rows=(await db.prepare('SELECT source_id,name,original_name,revision,updated_at FROM map_street_names ORDER BY source_id').all()).results||[];
 return {names:rows};
}
export async function saveStreetName(db,body){
 const id=typeof body?.source_id==='string'?body.source_id:'',name=clean(body?.name),original=clean(body?.original_name);
 if(!/^\d{1,16}$/.test(id)||!Number.isSafeInteger(Number(id))||!name||name.length>150||original.length>150)return {status:400,error:'Identificação ou nome inválido.'};
 await db.prepare(nameSchema).run();
 const existing=await db.prepare('SELECT revision FROM map_street_names WHERE source_id=?').bind(id).first();
 const rev=body.revision;
 if(!Number.isInteger(rev)||rev!==(existing?Number(existing.revision):0))return {status:409,error:'Nome alterado por outra sessão. Atualize o mapa.'};
 if(existing){
  const result=await db.prepare("UPDATE map_street_names SET name=?,revision=revision+1,updated_at=datetime('now') WHERE source_id=? AND revision=?").bind(name,id,rev).run();
  if(!result.meta.changes)return {status:409,error:'Nome alterado. Atualize o mapa.'};
 }else{
  const result=await db.prepare('INSERT OR IGNORE INTO map_street_names(source_id,name,original_name) VALUES(?,?,?)').bind(id,name,original).run();
  if(!result.meta.changes)return {status:409,error:'Nome alterado. Atualize o mapa.'};
 }
 return {status:200,source_id:id};
}
export async function resetStreetName(db,body){
 const id=body?.source_id,rev=body?.revision;
 if(typeof id!=='string'||!/^\d{1,16}$/.test(id)||!Number.isInteger(rev)||rev<1)return {status:400,error:'Identificação inválida.'};
 await db.prepare(nameSchema).run();
 const r=await db.prepare('DELETE FROM map_street_names WHERE source_id=? AND revision=?').bind(id,rev).run();
 return r.meta.changes?{status:200,source_id:id}:{status:409,error:'Nome alterado. Atualize o mapa.'};
}
