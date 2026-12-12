// Weekly opening hours in Bahia (UTC-03). Legacy text is kept for review,
// never interpreted as a verified weekly schedule.
export const WEEKDAYS=['Domingo','Segunda-feira','Terça-feira','Quarta-feira','Quinta-feira','Sexta-feira','Sábado'];
const minute=(s,end=false)=>typeof s==='string'&&(/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(s)||end&&s==='24:00')?Number(s.slice(0,2))*60+Number(s.slice(3)):NaN;
export function normalizeHours(v){
 if(!v||typeof v!=='object')throw Error('Configure os horários de funcionamento.');
 if(v.mode==='always')return {mode:'always'};
 if(v.mode!=='weekly'||!Array.isArray(v.days)||v.days.length!==7)throw Error('Horários inválidos.');
 const days=v.days.map((day,index)=>{
  if(!Array.isArray(day)||day.length>4)throw Error('Configure até quatro períodos por dia.');
  const ranges=day.map(r=>{const a=minute(r?.start),b=minute(r?.end,true);if(!Number.isFinite(a)||!Number.isFinite(b)||a===b)throw Error('Horário inválido em '+WEEKDAYS[index]+'.');return {start:r.start,end:r.end}});
  return ranges.sort((a,b)=>minute(a.start)-minute(b.start));
 });
 const intervals=[];
 for(let i=0;i<7;i++)for(const r of days[i]){const a=minute(r.start),b=minute(r.end,true),start=i*1440+a,end=i*1440+b+(b<a?1440:0);intervals.push([start,Math.min(end,10080)]);if(end>10080)intervals.push([0,end-10080]);}
 intervals.sort((a,b)=>a[0]-b[0]);
 for(let i=1;i<intervals.length;i++)if(intervals[i][0]<intervals[i-1][1])throw Error('Os períodos de funcionamento não podem se sobrepor.');
 return {mode:'weekly',days};
}
export function decodeHours(raw){try{return normalizeHours(typeof raw==='string'?JSON.parse(raw):raw)}catch{return null}}
const clock=m=>String(Math.floor(m/60)%24).padStart(2,'0')+':'+String(m%60).padStart(2,'0');
export function openingState(raw,now=Date.now()){
 const schedule=decodeHours(raw);
 if(!schedule)return {open:false,label:'Horário não configurado',next_open:null,close_at:null};
 if(schedule.mode==='always')return {open:true,label:'Aberto 24 horas',next_open:null,close_at:null};
 // Itanhém uses UTC-03 throughout the year. Server and browser use the same rule.
 const local=new Date(now-10800000),day=local.getUTCDay(),m=local.getUTCHours()*60+local.getUTCMinutes(),week=day*1440+m;
 const base=now-(m*60000+local.getUTCSeconds()*1000+local.getUTCMilliseconds())-day*86400000;
 const ranges=[];
 for(let i=0;i<7;i++)for(const r of schedule.days[i]){const a=minute(r.start),b=minute(r.end,true);const start=i*1440+a,end=i*1440+b+(b<a?1440:0);for(const shift of [-10080,0,10080])ranges.push([start+shift,end+shift]);}
 ranges.sort((a,b)=>a[0]-b[0]);
 // Join adjacent intervals so midnight and contiguous shifts do not close prematurely.
 const merged=[];for(const r of ranges){const last=merged.at(-1);if(last&&r[0]<=last[1])last[1]=Math.max(last[1],r[1]);else merged.push(r.slice());}
 const active=merged.find(r=>r[0]<=week&&week<r[1]);
 if(active){const end=active[1];return {open:true,label:end-week>=10080?'Aberto 24 horas':'Aberto até '+clock(end%1440),next_open:null,close_at:end-week>=10080?null:base+end*60000};}
 const next=merged.find(r=>r[0]>week);
 if(!next)return {open:false,label:'Sem horário de abertura',next_open:null,close_at:null};
 const d=Math.floor(next[0]/1440),when=d===day?'hoje':d===day+1?'amanhã':WEEKDAYS[d%7].toLowerCase();
 return {open:false,label:'Abre '+when+' às '+clock(next[0]%1440),next_open:base+next[0]*60000,close_at:null};
}
