export function meters(a,b){
 const dy=(a[0]-b[0])*111195,dx=(a[1]-b[1])*111195*Math.cos((a[0]+b[0])*Math.PI/360);
 return Math.hypot(dx,dy);
}
function point(d){return d.status==='ENTREGA_ACEITA'?[d.origin_lat,d.origin_lng]:[d.dest_lat,d.dest_lng]}
// Keep the current stop and any check-in first. Cluster nearby next actions,
// never turn a suggested sequence into a change of delivery status.
export function plan(jobs){
 const rest=jobs.slice(),ordered=[],groups=[];
 if(!rest.length)return {ordered,groups};
 if(!rest.every(d=>point(d).every(Number.isFinite)))return {ordered:rest,groups};
 const fixed=rest.findIndex(d=>d.flow_stage==='PICKUP'||d.flow_stage==='DESTINATION');
 let next=Math.max(0,fixed);
 while(rest.length){
  const [job]=rest.splice(next,1);
  const prev=ordered.at(-1);
  if(!prev||meters(point(prev),point(job))>450)groups.push([]);
  groups.at(-1).push(job);ordered.push(job);
  let best=Infinity;
  rest.forEach((other,i)=>{
   const distance=meters(point(job),point(other));
   if(distance<best){best=distance;next=i}
  });
 }
 return {ordered,groups};
}
