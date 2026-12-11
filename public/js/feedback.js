import {api,esc,toast,modal,closeModal,dateTimeBR} from './core.js';
const labels=['Muito ruim','Ruim','Regular','Bom','Excelente'];
const stars=n=>'★'.repeat(Number(n)||0)+'☆'.repeat(5-(Number(n)||0));
function starField(name,title,required){
 return '<fieldset class="cr-feedback-stars"><legend>'+title+(required?' *':'')+'</legend><div class="cr-stars-options">'+[1,2,3,4,5].map(n=>'<label title="'+labels[n-1]+'"><input type="radio" name="'+name+'" value="'+n+'" '+(required?'required':'')+' aria-label="'+n+' estrela(s) — '+labels[n-1]+'"><span aria-hidden="true">★</span></label>').join('')+'</div><small data-star-label="'+name+'" aria-live="polite">'+(required?'Selecione uma nota':'Avaliação opcional')+'</small></fieldset>';
}
function formMarkup(delivery){
 return '<form class="cr-feedback-form">'+(delivery?starField('courier_rating','Como foi sua experiência com o entregador?',true):'')+starField('platform_rating','Como você avalia nossa plataforma?',delivery)+'<label>Comentário sobre sua experiência (opcional)<textarea name="comment" rows="3" maxlength="600" placeholder="Conte como foi sua experiência. Não inclua dados pessoais."></textarea></label><label>O que podemos melhorar?<textarea name="suggestion" rows="3" maxlength="1200" placeholder="Tem alguma sugestão de melhoria ou nova função para o aplicativo? Conte para nós!"></textarea><small>As sugestões serão lidas somente pela administração.</small></label><label class="cr-feedback-consent"><input type="checkbox" name="consent"> Autorizo a publicação da minha nota da plataforma e do comentário, sem meu nome, se a administração selecionar esta avaliação.</label><div class="cr-feedback-trap" aria-hidden="true"><label>Site<input name="website" tabindex="-1" autocomplete="off"></label></div><p class="cr-feedback-result" role="status" aria-live="polite"></p><button type="submit" class="btn btn-accent">Enviar avaliação ou sugestão</button></form>';
}
function bindForm(form,endpoint,extra,onSuccess){
 for(const field of form.querySelectorAll('.cr-feedback-stars')){
  field.addEventListener('change',e=>{const n=Number(e.target.value);if(n>=1&&n<=5){field.dataset.rating=String(n);field.querySelector('small').textContent=labels[n-1];}});
 }
 form.onsubmit=async e=>{
  e.preventDefault();const values=new FormData(form),btn=form.querySelector('button[type=submit]'),result=form.querySelector('.cr-feedback-result');
  if(btn.disabled)return;
  const platform=Number(values.get('platform_rating'))||null,courier=Number(values.get('courier_rating'))||null;
  const payload={platform_rating:platform,comment:String(values.get('comment')||'').trim(),suggestion:String(values.get('suggestion')||'').trim(),consent:values.has('consent'),website:String(values.get('website')||''),...extra};
  if(courier!==null)payload.courier_rating=courier;
  if(!platform&&!payload.suggestion){result.textContent='Selecione uma nota ou escreva uma sugestão.';return;}
  if(payload.comment&&!platform){result.textContent='Selecione uma nota antes de enviar seu comentário.';return;}
  btn.disabled=true;result.textContent='Enviando…';
  try{await api(endpoint,{method:'POST',body:payload});form.reset();result.textContent='Obrigado pela sua opinião!';onSuccess?.();}
  catch(e){result.textContent=e.message;}finally{btn.disabled=false;}
 };
}
export function publicFeedbackMarkup(){
 return '<section class="store-wrap store-section" id="avaliacoes"><div class="store-heading"><span class="store-kicker">SUA OPINIÃO IMPORTA</span><h2>Ajude-nos a melhorar.</h2><p>Queremos tornar suas entregas cada vez melhores. Avalie nossa plataforma ou sugira uma nova função.</p></div><div id="cr-public-reviews" hidden></div><div class="cr-store-feedback">'+formMarkup(false)+'</div></section>';
}
export function mountPublicFeedback(root){
 const section=root.querySelector('#avaliacoes');if(!section)return;
 const form=section.querySelector('form');
 bindForm(form,'/api/public/feedback',{},()=>{for(const f of form.querySelectorAll('.cr-feedback-stars')){delete f.dataset.rating;f.querySelector('small').textContent='Avaliação opcional'}});
 api('/api/public/feedback').then(d=>{
  const target=section.querySelector('#cr-public-reviews');if(!target||!section.isConnected||!d.reviews?.length)return;
  target.innerHTML='<h3>Avaliações selecionadas para a vitrine</h3><p class="form-hint">Depoimentos autorizados pelos autores e selecionados pela administração.</p><div class="cr-review-grid">'+d.reviews.map(r=>'<article class="cr-review"><strong class="cr-review-rating" aria-label="'+Number(r.rating)+' de 5 estrelas">'+stars(r.rating)+'</strong><p>'+esc(r.comment||'')+'</p><small>'+(r.source==='delivery'?'Cliente · entrega concluída':'Visitante da plataforma')+'</small></article>').join('')+'</div>';
  target.hidden=false;
 }).catch(()=>{});
}
export function deliveryReviewButton(d){
 if(d.status!=='ENTREGUE')return '';
 return d.reviewed?'<p class="form-hint">✓ Avaliação enviada. Obrigado!</p>':'<div class="cr-review-call"><strong>Entrega concluída!</strong><p>Como foi sua experiência? Sua opinião nos ajuda a melhorar.</p><button type="button" class="btn btn-accent" data-feedback-order="'+Number(d.id)+'">★ Avaliar entrega</button></div>';
}
const prompted=new Set();
export function bindDeliveryReviews(root,orders,endpoint,extra,refresh,{auto=true}={}){
 const open=d=>{
  if(!d||d.status!=='ENTREGUE'||d.reviewed)return;
  prompted.add(d.id);
  const m=modal({title:'Entrega concluída! Avalie sua experiência',body:formMarkup(true)+'<button type="button" class="btn btn-outline" id="cr-review-later" style="margin-top:12px">Avaliar mais tarde</button>'});
  m.querySelector('#cr-review-later').onclick=closeModal;
  bindForm(m.querySelector('form'),endpoint(d.id),extra,()=>{closeModal();toast('Obrigado pela sua avaliação!');Promise.resolve(refresh()).catch(()=>{});});
 };
 root.querySelectorAll('[data-feedback-order]').forEach(b=>b.onclick=()=>open(orders.find(d=>d.id===Number(b.dataset.feedbackOrder))));
 if(!auto||document.hidden||document.querySelector('.modal-backdrop'))return;
 const recent=orders.find(d=>{const t=Date.parse(String(d.updated_at||'').replace(' ','T')+'Z');return d.status==='ENTREGUE'&&!d.reviewed&&!prompted.has(d.id)&&Number.isFinite(t)&&Date.now()-t<86400000&&Date.now()>=t;});
 if(recent)open(recent);
}
const card=(title,body)=>'<section class="card"><div class="card-header"><div class="card-title">'+title+'</div></div><div class="card-body">'+body+'</div></section>';
const average=x=>x===null||x===undefined?'—':Number(x).toFixed(1).replace('.',',')+' ★';
const statusLabel={new:'Nova',read:'Lida',implemented:'Implementada'};
export async function render(root){
 let filters={},page=1,busy=false;
 async function load(){
  const params=new URLSearchParams({...filters,page:String(page)}),data=await api('/api/admin/feedback?'+params);
  if(!root.isConnected)return;
  const s=data.summary;
  const metrics=[['Nota da plataforma',average(s.platform_average)],['Nota dos entregadores',average(s.courier_average)],['Avaliações recebidas',s.rated],['Sugestões não lidas',s.unread_suggestions],['Publicadas na vitrine',s.published]];
  const options=(items,value)=>items.map(([v,l])=>'<option value="'+esc(v)+'" '+(String(value||'')===String(v)?'selected':'')+'>'+esc(l)+'</option>').join('');
  const field=(label,html)=>'<label>'+label+html+'</label>';
  root.innerHTML=card('⭐ Avaliações e Sugestões','<p>Consulte todas as opiniões recebidas. Somente avaliações autorizadas e selecionadas por você aparecem na vitrine; sugestões nunca são públicas.</p><form id="feedback-filters" class="cr-feedback-filters">'+field('De','<input class="form-input" type="date" name="from" value="'+esc(filters.from||'')+'">')+field('Até','<input class="form-input" type="date" name="to" value="'+esc(filters.to||'')+'">')+field('Origem','<select class="form-select" name="source">'+options([['','Todas'],['visitor','Vitrine'],['delivery','Entrega concluída']],filters.source)+'</select>')+field('Situação','<select class="form-select" name="state">'+options([['','Todas'],['new','Novas'],['read','Lidas'],['implemented','Implementadas']],filters.state)+'</select>')+field('Entregador','<select class="form-select" name="courier">'+options([['','Todos'],...data.choices.map(c=>[c.id,c.name])],filters.courier)+'</select>')+'<label class="cr-feedback-consent"><input type="checkbox" name="suggestions" value="1" '+(filters.suggestions?'checked':'')+'> Somente sugestões</label><button class="btn btn-accent">Filtrar</button></form><div class="cr-feedback-metrics">'+metrics.map(([k,v])=>'<div><small>'+k+'</small><strong>'+esc(v)+'</strong></div>').join('')+'</div><h3>Distribuição das notas da plataforma</h3>'+[5,4,3,2,1].map(n=>{const count=Number(data.distribution.find(d=>d.rating===n)?.total||0);return '<div class="cr-feedback-bar"><span>'+n+' ★</span><progress value="'+count+'" max="'+Math.max(1,Number(s.rated))+'"></progress><span>'+count+'</span></div>'}).join(''))+card('Avaliações por entregador',data.couriers.length?data.couriers.map(c=>'<p><strong>'+esc(c.name)+'</strong> · '+average(c.average)+' · '+Number(c.total)+' avaliação(ões)</p>').join(''):'<p>Nenhuma avaliação de entregador.</p>')+card('Opiniões recebidas',data.rows.length?data.rows.map(r=>'<article class="cr-feedback-row"><div class="cr-feedback-row-head"><strong>'+(r.source==='delivery'?'Entrega '+esc(r.order_code||'#'+r.delivery_id):'Visitante da vitrine')+'</strong><span class="status-badge">'+statusLabel[r.state]+'</span></div><p class="form-hint">'+esc(dateTimeBR(r.created_at))+(r.courier_name?' · '+esc(r.courier_name):'')+'</p>'+(r.platform_rating?'<p>Plataforma: <span class="cr-review-rating">'+stars(r.platform_rating)+'</span></p>':'')+(r.courier_rating?'<p>Entregador: <span class="cr-review-rating">'+stars(r.courier_rating)+'</span></p>':'')+(r.comment?'<p class="cr-feedback-text"><strong>Comentário:</strong> '+esc(r.comment)+'</p>':'')+(r.suggestion?'<p class="cr-feedback-text"><strong>Sugestão privada:</strong> '+esc(r.suggestion)+'</p>':'')+'<p class="form-hint">'+(r.published?'Publicada na vitrine':r.consent?'Publicação autorizada':'Sem autorização para publicação')+'</p><div class="cr-feedback-actions">'+(r.consent&&r.platform_rating?'<button class="btn '+(r.published?'btn-outline':'btn-accent')+' btn-sm" data-feedback-id="'+r.id+'" data-publish="'+(r.published?'0':'1')+'">'+(r.published?'Retirar da vitrine':'Publicar na vitrine')+'</button>':'')+(r.state==='new'?'<button class="btn btn-outline btn-sm" data-feedback-id="'+r.id+'" data-state="read">Marcar como lida</button>':'')+(r.suggestion&&r.state!=='implemented'?'<button class="btn btn-outline btn-sm" data-feedback-id="'+r.id+'" data-state="implemented">Marcar como implementada</button>':'')+(r.state!=='new'?'<button class="btn btn-outline btn-sm" data-feedback-id="'+r.id+'" data-state="new">Reabrir</button>':'')+'</div></article>').join(''):'<p>Nenhuma opinião recebida neste filtro.</p>')+'<div class="cr-feedback-actions"><button class="btn btn-outline" id="feedback-prev" '+(page<=1?'disabled':'')+'>Anterior</button><span>Página '+page+'</span><button class="btn btn-outline" id="feedback-next" '+(page*data.page_size>=s.total?'disabled':'')+'>Próxima</button></div>';
  root.querySelector('#feedback-filters').onsubmit=e=>{e.preventDefault();filters=Object.fromEntries(new FormData(e.currentTarget));page=1;load().catch(e=>toast(e.message,'error'));};
  root.querySelector('#feedback-prev').onclick=()=>{page=Math.max(1,page-1);load().catch(e=>toast(e.message,'error'))};
  root.querySelector('#feedback-next').onclick=()=>{page++;load().catch(e=>toast(e.message,'error'))};
  root.querySelectorAll('[data-feedback-id]').forEach(b=>b.onclick=async()=>{if(busy)return;const payload=b.dataset.publish!==undefined?{published:b.dataset.publish==='1'}:{state:b.dataset.state};if(payload.published&&!window.confirm('Publicar a nota e o comentário autorizado na vitrine? Revise se o texto contém informações pessoais.'))return;busy=true;b.disabled=true;try{await api('/api/admin/feedback/'+b.dataset.feedbackId,{method:'PUT',body:payload});toast('Atualizado com sucesso.');await load()}catch(e){toast(e.message,'error')}finally{busy=false;b.disabled=false}});
 }
 await load();
}
