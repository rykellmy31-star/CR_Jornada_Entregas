// Capture a new GPS fix for the requested pickup; never reuse an old cached address.
export function freshPosition(geo,{timeout=15000,now=()=>Date.now()}={}){
 return new Promise((resolve,reject)=>{
  if(!geo?.watchPosition){reject(Error('Localização indisponível neste navegador.'));return;}
  const started=now();let watch=null,best=null,done=false,timer;
  const finish=(p,e)=>{if(done)return;done=true;clearTimeout(timer);if(watch!==null)geo.clearWatch(watch);if(p)resolve(p);else reject(Error(e||'Não foi possível obter uma localização atual precisa. Marque o ponto no mapa.'));};
  timer=setTimeout(()=>finish(best),timeout);
  try{
   watch=geo.watchPosition(p=>{
    const c=p?.coords,t=p?.timestamp;
    if(!c||!Number.isFinite(t)||t<started-2000||t>now()+2000||now()-t>10000||![c.latitude,c.longitude,c.accuracy].every(Number.isFinite)||Math.abs(c.latitude)>90||Math.abs(c.longitude)>180||c.accuracy<0||c.accuracy>100)return;
    if(!best||c.accuracy<best.coords.accuracy||t>best.timestamp+5000)best=p;
    if(c.accuracy<=40)finish(p);
   },e=>{if(e?.code===1)finish(null,'Permita o acesso à localização nos ajustes do navegador.');else if(best)finish(best);},{enableHighAccuracy:true,maximumAge:0,timeout});
   if(done&&watch!==null)geo.clearWatch(watch);
  }catch(e){finish(null,'Não foi possível acessar sua localização.');}
 });
}
