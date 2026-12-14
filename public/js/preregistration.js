import {api} from './core.js';
export function mountPreregistration(root){
 const box=root.querySelector('[data-preregistration]');if(!box)return;
 const status=box.querySelector('[data-pre-status]'),button=box.querySelector('button');
 function show(s){if(!box.isConnected)return;button.hidden=s.reserved||!s.can_confirm;button.disabled=false;
 status.textContent=s.reserved?'Vaga garantida! Você está entre os primeiros 30 clientes. Reserva nº '+String(s.slot).padStart(2,'0')+'.':s.remaining>0?'Garanta sua vaga no pré-lançamento. Vagas promocionais limitadas.':'As 30 vagas promocionais já foram preenchidas ou estão reservadas aos primeiros cadastros. Você ainda pode conhecer a plataforma.';
 if(!s.reserved&&s.can_confirm)button.textContent=s.remaining>0?'Garantir minha vaga':'Consultar minha vaga';
 }
 async function load(method='GET'){button.disabled=true;try{show(await api('/api/private/preregistration',{method,...(method==='POST'?{body:{}}:{})}))}catch(e){if(box.isConnected){status.textContent=e.message||'Não foi possível consultar sua vaga.';button.disabled=false}}}
 button.onclick=()=>void load('POST');void load();
}
