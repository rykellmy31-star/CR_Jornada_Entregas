// GPS-derived direction, never inferred from the planned route.
const rad=n=>n*Math.PI/180;
const deg=n=>n*180/Math.PI;
export const validTrackingPoint=p=>Array.isArray(p)&&p.length===2&&p.every(x=>typeof x==='number'&&Number.isFinite(x))&&Math.abs(p[0])<=90&&Math.abs(p[1])<=180;
export function distanceMeters(a,b){
 const x=rad(b[0]-a[0]),y=rad(b[1]-a[1]);
 const h=Math.sin(x/2)**2+Math.cos(rad(a[0]))*Math.cos(rad(b[0]))*Math.sin(y/2)**2;
 return 6371000*2*Math.asin(Math.sqrt(Math.min(1,Math.max(0,h))));
}
export function headingBetween(a,b){
 const l=rad(b[1]-a[1]),p=rad(a[0]),q=rad(b[0]);
 return (deg(Math.atan2(Math.sin(l)*Math.cos(q),Math.cos(p)*Math.sin(q)-Math.sin(p)*Math.cos(q)*Math.cos(l)))+360)%360;
}
export function closestHeading(from,to){return from+((to-from+180)%360+360)%360-180;}
export function planTrackingFix(previous,point,at,accuracy){
 if(!validTrackingPoint(point)||!Number.isFinite(at)||previous&&at<=previous.at)return null;
 if(!previous)return {point,at,heading:0,anchor:point,duration:0};
 const distance=distanceMeters(previous.point,point),gap=at-previous.at;
 const threshold=Math.max(5,Math.min(15,Number.isFinite(accuracy)?accuracy*.35:5));
 const anchor=previous.anchor||previous.point;
 const reliable=distanceMeters(anchor,point)>=threshold;
 const jump=distance>180||gap>30000;
 const heading=reliable&&!jump?closestHeading(previous.heading,headingBetween(anchor,point)):previous.heading;
 return {point,at,heading,anchor:reliable||jump?point:anchor,duration:jump||distance<.5?0:Math.min(1400,Math.max(450,gap*.25))};
}
export function paintHeading(marker,heading){
 const rotor=marker.getElement()?.querySelector('.cr-moto-rotor');
 if(rotor)rotor.style.transform='rotate('+heading+'deg)';
}
export function clearCourierMotion(entry){
 if(entry.frame!=null)cancelAnimationFrame(entry.frame);
 entry.frame=null;entry.motion=null;
}
export function applyCourierFix(entry,point,at,accuracy,{reduced=globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches??false}={}){
 const marker=entry.markers.courier;if(!marker)return;
 const next=planTrackingFix(entry.motion,point,at,accuracy);if(!next)return;
 const previous=entry.motion;entry.motion=next;
 if(entry.frame!=null)cancelAnimationFrame(entry.frame);
 entry.frame=null;paintHeading(marker,next.heading);
 if(!previous||reduced||!next.duration){marker.setLatLng(point);return;}
 const from=marker.getLatLng(),started=performance.now(),duration=next.duration;
 const animate=now=>{
  if(!entry.el.isConnected||entry.markers.courier!==marker||entry.motion!==next){entry.frame=null;return;}
  const f=Math.min(1,Math.max(0,(now-started)/duration)),e=f*f*(3-2*f);
  marker.setLatLng(f===1?point:[from.lat+(point[0]-from.lat)*e,from.lng+(point[1]-from.lng)*e]);
  entry.frame=f<1?requestAnimationFrame(animate):null;
 };
 entry.frame=requestAnimationFrame(animate);
}
export const courierMarkerHtml='<span class="cr-moto-rotor"><img src="/icons/courier-motorcycle-3d.svg" alt="" width="64" height="64" draggable="false"></span>';
