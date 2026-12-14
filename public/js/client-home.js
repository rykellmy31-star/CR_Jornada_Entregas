import {mountPreregistration} from './preregistration.js?v=2.4.81';
import {getServiceStatus,serviceBanner} from './service-status.js?v=2.4.77';
// Client-only landing screen. All actions use the existing authenticated router.
const glyphs={
 package:'<path d="m3 7 9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10M7.5 5l9 4"/>',
 pin:'<path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',
 list:'<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V2h6v2M9 10h6M9 14h6M9 18h4"/>',
 chat:'<path d="M21 11a9 9 0 0 1-9 9 10 10 0 0 1-4-.9L3 21l1.9-5A9 9 0 1 1 21 11Z"/><path d="M8 11h8"/>',
 wallet:'<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M21 10h-6v4h6"/>',
 arrow:'<path d="m9 6 6 6-6 6"/>'
};
const icon=name=>'<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'+glyphs[name]+'</svg>';
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const CLIENT_ACTIONS=[
 ['private-request','package','Solicitar entrega','Escolha a coleta e o destino'],
 ['private-tracking','pin','Acompanhar entrega','Veja suas entregas em andamento'],
 ['private-orders','list','Minhas entregas','Consulte seu histórico'],
 ['private-support','chat','Suporte','Fale com seu entregador durante a corrida'],
 ['private-addresses','pin','Meus endereços','Salve sua casa, trabalho e outros locais'],
 ['private-wallet','wallet','Minha carteira','Consulte seu saldo e recarregue por Pix']
];
const action=([id,symbol,title,desc],primary=false)=>'<button type="button" class="cr-client-action'+(primary?' cr-client-primary':'')+'" data-client-tab="'+id+'"><span class="cr-client-action-icon">'+icon(symbol)+'</span><span class="cr-client-action-copy"><strong>'+title+'</strong><small>'+desc+'</small></span><span class="cr-client-arrow">'+icon('arrow')+'</span></button>';
export function clientHomeMarkup(name,shopping=null){
 const shoppingAction=shopping?.enabled?'Modo Compra':shopping?.has_orders?'Minhas compras':null;
 const first=String(name||'').trim().split(/\s+/)[0]||'cliente';
 return '<section class="cr-client-home"><div class="cr-client-brand"><img src="/icons/icon.svg" alt="" width="76" height="76"><div><strong>CR Jornada</strong><span>ENTREGAS</span></div></div><div class="cr-client-intro"><span class="cr-client-location">ITANHÉM • BA</span><h1>Olá, '+escape(first)+'!</h1><p>Peça sua entrega de onde estiver, com rapidez e praticidade.</p></div><section class="cr-prelaunch" data-preregistration><strong>Pré-lançamento CR Jornada</strong><p data-pre-status role="status">Consultando sua vaga…</p><button class="btn btn-accent" type="button" disabled>Garantir minha vaga</button></section><div class="cr-client-actions">'+CLIENT_ACTIONS.map((item,i)=>action(item,i===0)+(i===0&&shoppingAction?'<button type="button" class="cr-client-action" data-shopping-home="1" data-client-tab="private-shopping"><span class="cr-client-action-icon">🛒</span><span class="cr-client-action-copy"><strong>'+shoppingAction+'</strong><small>'+(shopping.enabled?'Compre nos estabelecimentos da cidade':'Acompanhe compras anteriores')+'</small></span><span class="cr-client-arrow">›</span></button>':'')).join('')+'</div><p class="cr-client-footnote">Acompanhe pelo mapa e escolha Pix ou dinheiro.</p></section>';
}
export function renderClientHome(root,name,navigate,shopping=null){root.innerHTML=clientHomeMarkup(name,shopping);const target=root.querySelector?.('.cr-client-intro');if(target){mountPreregistration(root);}if(target)void getServiceStatus().then(s=>{if(s.enabled===false&&target?.isConnected)target.insertAdjacentHTML('afterend',serviceBanner(s));});for(const btn of root.querySelectorAll('[data-client-tab]'))btn.onclick=()=>navigate(btn.dataset.clientTab);}
export function renderClientSupport(root,navigate){root.innerHTML='<section class="cr-client-home cr-client-help"><div class="cr-client-intro"><h1>Como podemos ajudar?</h1><p>Após um entregador aceitar sua corrida, você pode conversar com ele pelo chat da própria entrega.</p></div><div class="cr-client-actions">'+action(CLIENT_ACTIONS[1],true)+action(CLIENT_ACTIONS[2])+'</div><p class="cr-client-footnote">O chat é vinculado à corrida. Não há atendimento geral por chat nesta tela.</p></section>';for(const btn of root.querySelectorAll('[data-client-tab]'))btn.onclick=()=>navigate(btn.dataset.clientTab);}
