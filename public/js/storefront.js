import {mountServiceBanner} from './service-status.js?v=2.4.77';
import {regionMarkup,mountRegion} from './store-region.js?v=2.4.75';
import {publicFeedbackMarkup} from './feedback-form.js?v=2.4.69';
// Public storefront. No protected data, no staff links and no authentication on this screen.
const shapes={
 box:'<path d="m3 7 9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10M7.5 5l9 4"/>',
 pin:'<path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',
 phone:'<rect x="6" y="2" width="12" height="20" rx="3"/><path d="M10 18h4"/>',
 wallet:'<path d="M20 8V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1V9a1 1 0 0 0-1-1H5"/><path d="M21 12h-5a2 2 0 0 0 0 4h5"/>',
 chat:'<path d="M21 11a9 9 0 0 1-9 9 10 10 0 0 1-4-.9L3 21l1.9-5A9 9 0 1 1 21 11Z"/><path d="M8 11h8"/>',
 calc:'<rect x="5" y="2" width="14" height="20" rx="2"/><path d="M8 6h8M8 10h2m4 0h2m-8 4h2m4 0h2m-8 4h2m4 0h2"/>',
 arrow:'<path d="M4 12h16m-6-6 6 6-6 6"/>',
 check:'<path d="m5 12 4 4L19 6"/>',
 clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'
};
const ico=n=>'<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'+shapes[n]+'</svg>';
const brand='<span class="store-brand"><img src="/icons/icon.svg" alt="" width="52" height="52"><span><strong>CR Jornada</strong><small>ENTREGAS</small></span></span>';
const benefits=[
 ['phone','Peça de onde estiver','Solicite pelo celular, dentro da região atendida.'],
 ['pin','Rastreio em tempo real','Veja a localização durante a entrega pelo mapa.'],
 ['wallet','Pagamento facilitado','Escolha Pix ou dinheiro ao solicitar.'],
 ['chat','Contato direto','Converse com seu entregador durante a corrida.'],
 ['calc','Preço transparente','Confira o valor da entrega antes de confirmar.'],
 ['box','Praticidade','Envie compras, documentos e encomendas.']
];
const steps=[['01','Informe os endereços','Escolha o local de retirada e o destino.'],['02','Confira o preço','Veja o valor e escolha a forma de pagamento.'],['03','Acompanhe sua entrega','Após confirmar, acompanhe o andamento pelo celular.']];
const request='<a class="store-button store-primary" data-store-request href="/cliente">'+ico('box')+' Solicitar minha entrega '+ico('arrow')+'</a>';
export function trackingToken(value,origin='https://entregas.crjornada.com'){
 const raw=String(value||'').trim();
 if(/^crj_[0-9a-f]{64}$/.test(raw))return raw;
 try{const url=new URL(raw,origin);const allowed=[new URL(origin).origin,'https://entregas.crjornada.com','https://cr-jornada-entregas.netssh3-0.workers.dev'];if(!allowed.includes(url.origin))return null;
 const token=new URLSearchParams(url.hash.slice(1)).get('acompanhar');return /^crj_[0-9a-f]{64}$/.test(token||'')?token:null;}catch{return null}
}
export function storefrontMarkup(){
 return '<div class="cr-store"><header class="store-header"><div class="store-wrap store-top"><a href="/" class="store-logo" aria-label="CR Jornada Entregas - início">'+brand+'</a><nav aria-label="Navegação da vitrine"><a href="#vantagens">Vantagens</a><a href="#como-funciona">Como funciona</a><a href="#acompanhar-entrega">Acompanhar</a><a href="#avaliacoes">Avaliações</a></nav><a href="/cliente" class="store-button store-outline store-login">Entrar '+ico('arrow')+'</a></div></header><main id="inicio"><section class="store-wrap store-hero"><div class="store-hero-copy">'+regionMarkup()+'<div data-service-banner hidden></div><div class="cr-prelaunch"><span class="store-kicker">PRÉ-LANÇAMENTO</span><strong>Garanta já sua vaga!</strong><p>Os primeiros 30 clientes terão vantagens exclusivas no lançamento.</p><a class="store-button store-primary" href="/cliente?precadastro=1">🎁 Garantir meu pré-cadastro '+ico('arrow')+'</a></div><h1>Precisou de uma entrega?<br><em>A gente leva pra você.</em></h1><p>Solicite uma entrega pelo celular, de onde estiver. Mais praticidade para o seu dia a dia, com o valor na tela e acompanhamento pelo mapa.</p><div class="store-actions">'+request+'<a href="#acompanhar-entrega" class="store-button store-outline">'+ico('pin')+' Acompanhar entrega</a></div><p class="store-note" data-guest-note>'+ico('check')+' Na próxima tela, você também pode solicitar sem cadastro.</p></div><div class="store-art"><img src="/icons/storefront-hero.svg" alt="Moto de entrega e acompanhamento pelo mapa no celular" width="620" height="480"><div class="store-art-caption"><span class="store-signal"></span> Sua entrega, na palma da mão.</div></div></section><section class="store-wrap store-section" id="vantagens"><div class="store-heading"><span class="store-kicker">MAIS PRATICIDADE</span><h2>Tudo o que você precisa,<br>em um só lugar.</h2><p>Uma solução para quem precisa enviar ou receber algo em Itanhém.</p></div><div class="store-benefits">'+benefits.map(([icon,title,desc])=>'<article class="store-feature"><span class="store-feature-icon">'+ico(icon)+'</span><h3>'+title+'</h3><p>'+desc+'</p></article>').join('')+'</div></section><section class="store-wrap store-section" id="como-funciona"><div class="store-heading"><span class="store-kicker">SEM COMPLICAÇÃO</span><h2>Como funciona?</h2></div><div class="store-steps">'+steps.map(([number,title,desc])=>'<article class="store-step"><span>'+number+'</span><h3>'+title+'</h3><p>'+desc+'</p></article>').join('')+'</div></section><section class="store-wrap store-section" id="acompanhar-entrega"><div class="store-tracking"><div><span class="store-kicker">ACOMPANHAMENTO</span><h2>Onde está minha entrega?</h2><p>Entre na sua conta para ver as entregas em andamento. Se pediu sem cadastro, use o link privado que recebeu ao solicitar.</p><a class="store-button store-primary" href="/cliente?acompanhar=1">'+ico('pin')+' Acompanhar pela minha conta '+ico('arrow')+'</a></div><form id="store-track-form"><label for="store-track-link">Já tem o link de acompanhamento?</label><input id="store-track-link" name="tracking" autocomplete="off" spellcheck="false" placeholder="Cole aqui o seu link privado" required><button class="store-button store-outline" type="submit">Abrir acompanhamento '+ico('arrow')+'</button><p id="store-track-error" role="status" aria-live="polite"></p></form></div></section>'+publicFeedbackMarkup()+'<section class="store-wrap store-section"><div class="store-cta"><span class="store-kicker">CR JORNADA ENTREGAS</span><h2>Sua entrega a poucos cliques.</h2><p>Mais comodidade para enviar e receber encomendas.</p><div class="store-actions">'+request+'<a href="/cliente" class="store-button store-outline">Entrar na área do cliente</a></div></div></section></main><footer class="store-footer"><div class="store-wrap"><div class="store-footer-top">'+brand+'<span>Itanhém — Bahia</span></div><details id="informacoes-de-uso"><summary>Informações de uso</summary><p>As solicitações dependem da região atendida, dos limites de pacotes e da disponibilidade de entregadores. O preço é calculado antes da confirmação. Acompanhe as atualizações pelo painel ou pelo link privado do pedido.</p></details><details id="privacidade"><summary>Privacidade</summary><p>Registramos acessos à vitrine com cidade aproximada da conexão, horário e categoria de navegador e dispositivo, para estatísticas de cobertura. Com sua permissão, podemos usar a cidade identificada pelo navegador. Os registros são mantidos por 30 dias, sem armazenar coordenadas, endereço IP ou identificador persistente de visitante. Não há rastreamento contínuo. A opção de privacidade do navegador DNT/GPC é respeitada. Os dados informados na solicitação, como nome, telefone e endereços, são utilizados no fluxo de entrega. O link de acompanhamento sem cadastro é privado: guarde-o e não compartilhe com desconhecidos. Para informações sobre seus dados, consulte o responsável pelo serviço.</p></details><p class="store-copyright">CR Jornada Entregas · Desenvolvido por CR Jornada</p></div></footer></div>';
}
export function renderStorefront(root,{origin=location.origin,navigate=url=>location.assign(url),guestEnabled=true}={}){
 root.innerHTML=storefrontMarkup();
 mountRegion(root);
 mountServiceBanner(root);
 if(root.querySelector('#avaliacoes'))import('./feedback.js?v=2.4.69').then(m=>m.mountPublicFeedback(root)).catch(()=>{});
 if(!guestEnabled){root.querySelectorAll('[data-store-request]').forEach(a=>a.href='/cliente');const n=root.querySelector('[data-guest-note]');if(n)n.hidden=true;}
 const form=root.querySelector('#store-track-form');
 form.onsubmit=e=>{e.preventDefault();const value=root.querySelector('#store-track-link').value,token=trackingToken(value,origin);const error=root.querySelector('#store-track-error');if(!token){error.textContent='Cole o link privado de acompanhamento gerado pelo CR Jornada Entregas.';return;}error.textContent='';navigate('/cliente#acompanhar='+encodeURIComponent(token));};
}
