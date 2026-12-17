// =============================================================================
// CR JORNADA ENTREGAS — AUTENTICAÇÃO, CONFIGURAÇÃO INICIAL E TELA DE LOGIN
// =============================================================================

import { api, esc, setToken, state, toast } from './core.js';
import {currentPortal,acceptsRole} from './portals.js?v=2.4.69';
import {ensureMaps} from './performance.js?v=2.4.69';
const guestModule=()=>Promise.all([import('./private-clients.js?v=2.4.91'),ensureMaps()]).then(([m])=>m);
const renderGuestRequest=(...args)=>guestModule().then(m=>m.renderGuestRequest(...args)).catch(e=>toast(e.message,'error'));
const renderGuestTracking=(...args)=>guestModule().then(m=>m.renderGuestTracking(...args)).catch(e=>toast(e.message,'error'));

function shell(inner, footer = '') {
  const portal=currentPortal();
  return `
  <div class="auth-wrapper">
    <div class="auth-card">
      <div class="auth-header">
        <div class="auth-logo-badge"><img src="/icons/icon.svg" alt="CR Jornada Entregas" width="52" height="52" /></div>
        <h1>CR Jornada Entregas</h1>
        <p>${esc(portal.title)} · ${esc(portal.subtitle)}</p>
      </div>
      <div class="auth-body">${inner}</div>
      ${footer ? `<div class="auth-footer">${footer}</div>` : ''}
    </div>
  </div>`;
}

export async function renderAuth(onAuthenticated) {
  const app = document.getElementById('app');
  const portal=currentPortal(),isClient=portal.id==='cliente';
  const tracking=new URLSearchParams(location.hash.slice(1)).get('acompanhar');
  if(isClient&&tracking){app.innerHTML='<div class="content-container" id="guest-track-root"></div>';return renderGuestTracking(app.querySelector('#guest-track-root'),tracking,()=>renderAuth(onAuthenticated));}
  let bootstrap = { needs_initial_setup: false, has_admin: true };
  try {
    bootstrap = await api('/api/auth/bootstrap-status');
  } catch {
    app.innerHTML = shell(
      `<p style="color:#b91c1c;font-size:0.9rem">Não foi possível conectar ao servidor. Verifique a conexão e recarregue a página.</p>`
    );
    return;
  }

  if (bootstrap.needs_initial_setup) {
    if(portal.id==='admin')renderSetup(onAuthenticated);
    else app.innerHTML=shell('<p>O serviço ainda não está disponível. Tente novamente mais tarde.</p>');
    return;
  }

  if(isClient&&bootstrap.private_signup_enabled&&new URLSearchParams(location.search).get('precadastro')==='1')return renderClientRegistration(onAuthenticated,true);
  app.innerHTML = shell(
    `<form id="login-form" autocomplete="on">
      <div class="form-group" style="margin-bottom:14px">
        <label class="form-label" for="login-user">${esc(portal.identifier)}</label>
        <input class="form-input" id="login-user" name="username" autocomplete="username" placeholder="${isClient?'Ex.: 73999991234':'Informe seu usuário'}" required />
      </div>
      <div class="form-group" style="margin-bottom:18px">
        <label class="form-label" for="login-pass">Senha</label>
        <input class="form-input" id="login-pass" name="password" type="password" autocomplete="current-password" required />
      </div>
      <button class="btn btn-accent btn-lg" type="submit" style="width:100%" id="login-btn">Entrar no sistema</button>
      <p class="form-hint" style="text-align:center;margin-top:12px">
        ${isClient?'Acesse sua conta para solicitar ou acompanhar entregas.':'Acesso exclusivo a usuários autorizados desta área.'}
      </p>
      ${isClient&&bootstrap.guest_order_enabled?'<button class="btn btn-accent" type="button" id="guest-order" style="width:100%;margin-top:12px">Solicitar entrega sem cadastro</button>':''}
      ${isClient&&bootstrap.private_signup_enabled?'<button class="btn btn-outline" type="button" id="client-register" style="width:100%;margin-top:12px">Garantir meu pré-cadastro</button>':''}
    </form>`,
    `<span>Sistema seguro · LGPD</span><span>${esc(bootstrap.timezone || 'America/Sao_Paulo')}</span>`
  );

  document.getElementById('guest-order')?.addEventListener('click',()=>renderGuestRequest(()=>renderAuth(onAuthenticated)));
  document.getElementById('client-register')?.addEventListener('click',()=>renderClientRegistration(onAuthenticated,true));
  document.getElementById('login-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const btn = document.getElementById('login-btn');
    btn.disabled = true;
    btn.textContent = 'Entrando...';
    try {
      const data = await api('/api/auth/login/'+portal.id, {
        method: 'POST',
        body: { username: document.getElementById('login-user').value.trim(), password: document.getElementById('login-pass').value }
      });
      if(!acceptsRole(portal,data.user?.role))throw Error('Acesso negado para esta área.');
      setToken(data.token);
      state.user = data.user;
      toast(`Bem-vindo, ${data.user.name}!`);
      onAuthenticated(data.user);
    } catch (err) {
      toast(err.message, 'error', 6000);
      btn.disabled = false;
      btn.textContent = 'Entrar no sistema';
    }
  });
}

function renderSetup(onAuthenticated) {
  const app = document.getElementById('app');
  app.innerHTML = shell(
    `<div style="background:var(--green-50);border:1px solid var(--green-500);border-radius:10px;padding:12px 14px;margin-bottom:18px">
      <strong style="font-size:0.9rem;color:var(--green-600)">Primeiro acesso — configuração inicial</strong>
      <p class="form-hint" style="margin-top:4px">
        Crie a conta do proprietário (administrador). Por segurança, não utilizamos senhas padrão.
        Após este cadastro, a criação de novos administradores exige autenticação.
      </p>
    </div>
    <form id="setup-form">
      <div class="form-group" style="margin-bottom:12px">
        <label class="form-label" for="su-name">Nome do proprietário *</label>
        <input class="form-input" id="su-name" required value="Proprietário CR Jornada" />
      </div>
      <div class="form-group" style="margin-bottom:12px">
        <label class="form-label" for="su-user">Usuário de acesso *</label>
        <input class="form-input" id="su-user" required placeholder="ex.: crjornada" autocomplete="username" />
      </div>
      <div class="form-group" style="margin-bottom:12px">
        <label class="form-label" for="su-email">E-mail (opcional)</label>
        <input class="form-input" id="su-email" type="email" placeholder="contato@crjornada.com.br" />
      </div>
      <div class="form-group" style="margin-bottom:18px">
        <label class="form-label" for="su-pass">Senha administrativa *</label>
        <input class="form-input" id="su-pass" type="password" required autocomplete="new-password" />
        <span class="form-hint">Mínimo de 8 caracteres. Senhas padrão inseguras são bloqueadas.</span>
      </div>
      <button class="btn btn-accent btn-lg" type="submit" style="width:100%" id="su-btn">Criar conta e acessar</button>
    </form>`,
    `<span>Configuração única e segura</span><span>LGPD</span>`
  );

  document.getElementById('setup-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const btn = document.getElementById('su-btn');
    btn.disabled = true;
    btn.textContent = 'Criando...';
    try {
      const data = await api('/api/auth/setup-initial-admin', {
        method: 'POST',
        body: {
          name: document.getElementById('su-name').value.trim(),
          username: document.getElementById('su-user').value.trim(),
          email: document.getElementById('su-email').value.trim(),
          password: document.getElementById('su-pass').value
        }
      });
      setToken(data.token);
      state.user = data.user;
      toast('Conta administrativa criada com sucesso!');
      onAuthenticated(data.user);
    } catch (err) {
      toast(err.message, 'error', 6500);
      btn.disabled = false;
      btn.textContent = 'Criar conta e acessar';
    }
  });
}

function renderClientRegistration(onAuthenticated,pre=false){
 const app=document.getElementById('app');
 app.innerHTML=shell((pre?'<div class="cr-prelaunch"><strong>Garanta sua vaga no pré-lançamento</strong><p>Vagas promocionais para os primeiros 30 clientes. Crie sua conta para participar.</p></div>':'')+'<form id="client-signup"><div class="form-group"><label class="form-label" for="cs-name">Nome completo</label><input class="form-input" id="cs-name" required autocomplete="name"></div><div class="form-group"><label class="form-label" for="cs-phone">WhatsApp com DDD (Login)</label><input class="form-input" id="cs-phone" type="tel" required autocomplete="tel-national" placeholder="Ex.: 73999991234"></div><div class="form-group"><label class="form-label" for="cs-pass">Senha (mínimo 10 caracteres)</label><input class="form-input" id="cs-pass" type="password" minlength="10" required autocomplete="new-password"></div><p class="form-hint">Seu cadastro é liberado na hora. Cada WhatsApp pode ser usado em apenas uma conta. Para entrar, use apenas DDD + número, sem o 55. Ex.: 73999991234.</p><p class="form-hint">Ao escolher Criar conta e receber boas-vindas, você solicita uma única mensagem da CR Jornada pelo WhatsApp informado, com informações do pré-lançamento, benefícios elegíveis e convite opcional ao grupo.</p><button class="btn btn-accent" type="submit" value="welcome">Criar conta e receber boas-vindas</button> <button class="btn btn-outline" type="submit" value="silent">Criar conta sem mensagem</button> <button class="btn btn-outline" type="button" id="cs-back">Voltar</button></form>');
 document.getElementById('cs-back').onclick=()=>{if(pre)history.replaceState(null,'','/cliente');renderAuth(onAuthenticated)};
 document.getElementById('client-signup').onsubmit=async e=>{e.preventDefault();const btn=e.currentTarget.querySelector('button[type=submit]');btn.disabled=true;try{const result=await api('/api/auth/register-client',{method:'POST',body:{name:document.getElementById('cs-name').value,phone:document.getElementById('cs-phone').value,password:document.getElementById('cs-pass').value,welcome_notice:e.submitter?.value==='welcome'?'welcome-2026-12-v1':null}});toast(result.preregistration?.reserved?'Conta criada! Sua vaga nº '+result.preregistration.slot+' está garantida.':'Conta criada! Você já pode entrar.');if(pre)history.replaceState(null,'','/cliente');await renderAuth(onAuthenticated)}catch(e){toast(e.message,'error')}finally{btn.disabled=false}};
}
