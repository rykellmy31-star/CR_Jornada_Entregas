const selector='input[type="password"]:not([id^="mp-"])';
function attach(field){
 if(field.closest('.cr-password'))return;
 const wrap=document.createElement('div'),button=document.createElement('button');
 wrap.className='cr-password';
 button.type='button';
 if(field.id)button.setAttribute('aria-controls',field.id);
 button.innerHTML='<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><path d="M2 12Q12 -4 22 12Q12 28 2 12Z"/><circle cx="12" cy="12" r="3"/><path class="slash" d="M3 3L21 21"/></svg>';
 function show(visible){
  field.type=visible?'text':'password';
  button.title=visible?'Ocultar senha':'Mostrar senha';
  button.setAttribute('aria-label',button.title);
  button.setAttribute('aria-pressed',String(visible));
 }
 field.before(wrap);wrap.append(field,button);
 show(false);
 button.onmousedown=e=>e.preventDefault();
 button.onclick=()=>{
  const {selectionStart,selectionEnd}=field;
  show(field.type==='password');
  field.setSelectionRange(selectionStart,selectionEnd);
 };
}
function scan(node){
 if(node.nodeType!==1)return;
 if(node.matches(selector))attach(node);
 node.querySelectorAll(selector).forEach(attach);
}
scan(document.body);
new MutationObserver(changes=>{
 for(const change of changes)change.addedNodes.forEach(scan);
}).observe(document.body,{childList:true,subtree:true});
