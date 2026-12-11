// Resolve the exact selected point against the same corrected vector streets that are drawn.
export function chooseStreet(candidates,{maxDistance=30,ambiguity=7}={}){
 const valid=candidates.filter(x=>Number.isFinite(x.distance)&&x.distance>=0&&x.distance<=maxDistance).map(x=>({...x,name:String(x.name||'').trim()})).sort((a,b)=>a.distance-b.distance);
 if(!valid.length)return {status:'missing',candidates:[]};
 const closest=valid[0];
 const distinct=new Map();
 for(const x of valid){
  if(x.distance>closest.distance+ambiguity)break;
  const key=x.name.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
  if(!distinct.has(key))distinct.set(key,x);
 }
 const options=[...distinct.values()];
 if(options.length>1)return {status:'ambiguous',candidates:options};
 if(!closest.name)return {status:'unnamed',candidates:[]};
 return {status:'named',street:closest.name,candidates:[closest]};
}
function segmentDistance(p,a,b){
 const dx=b.x-a.x,dy=b.y-a.y,t=Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/(dx*dx+dy*dy||1)));
 return {x:a.x+t*dx,y:a.y+t*dy};
}
export async function resolveMapStreet(map,lat,lng,accuracy=null){
 if(!map||!window.L)return {status:'missing',candidates:[]};
 const at=L.latLng(lat,lng);
 if(!L.latLngBounds([-17.50,-40.65],[-16.80,-40.05]).contains(at))return {status:'missing',candidates:[]};
 // Wait for the actual local layer, not for an external fallback tile.
 const deadline=Date.now()+6500;
 while(!map.__crjLocalLayer&&Date.now()<deadline&&map.getContainer().isConnected)await new Promise(r=>setTimeout(r,100));
 const layer=map.__crjLocalLayer;
 if(!layer?.views)return {status:'missing',candidates:[]};
 // Both correction datasets must be available before trusting a base name.
 try{await Promise.all([window.crjStreetNames.load(),window.crjLoadStreetEdits()]);}catch(e){return {status:'missing',candidates:[]}}
 const z=18,p=map.project(at,z),candidates=[];
 const tiles=[];
 for(const view of layer.views.values()){
  const seen=new Set();
  // Neighbouring display tiles cover the selection near a source tile boundary.
  for(const dx of [-1,0,1])for(const dy of [-1,0,1]){
   const c={z,x:Math.floor(p.x/256)+dx,y:Math.floor(p.y/256)+dy};
   const t=view.dataTileForDisplayTile(c).dataTile,key=[t.z,t.x,t.y].join('/');
   if(seen.has(key))continue;seen.add(key);tiles.push(view.getDisplayTile(c));
  }
 }
 const prepared=await Promise.all(tiles);
 for(const tile of prepared){
  for(const f of tile.data.get('roads')||[]){
   const props=f.props||{};
   if(f.geomType!==2||!['minor_road','major_road','highway','path','other'].includes(props.kind)||['rail','railway','ferry','runway','taxiway','steps','pier'].includes(props.kind_detail))continue;
   let best=Infinity;
   for(const line of f.geom){
    for(let i=1;i<line.length;i++){
     const a={x:tile.origin.x+line[i-1].x*tile.scale,y:tile.origin.y+line[i-1].y*tile.scale};
     const b={x:tile.origin.x+line[i].x*tile.scale,y:tile.origin.y+line[i].y*tile.scale};
     const nearest=segmentDistance(p,a,b);
     best=Math.min(best,map.distance(at,map.unproject(L.point(nearest.x,nearest.y),z)));
    }
   }
   candidates.push({name:props['name:pt']||props.name||'',distance:best});
  }
 }
 // GPS uncertainty must not be disguised as an exact address.
 const result=chooseStreet(candidates,{maxDistance:30,ambiguity:Math.max(7,Math.min(25,Number(accuracy)||0))});
 if(Number(accuracy)>40&&result.status==='named')return {status:'ambiguous',candidates:result.candidates};
 return result;
}
