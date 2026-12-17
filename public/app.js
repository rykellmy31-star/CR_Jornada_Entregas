import './js/password-toggle.js?v=2.4.90';
import {watchOffers} from './js/live-offers.js?v=2.4.90';
// =============================================================================
// CR JORNADA ENTREGAS — APLICAÇÃO PRINCIPAL (ROTEADOR E ESTRUTURA DOS PAINÉIS)
// Painel Administrativo do Proprietário + Painel Operacional das Farmácias
// =============================================================================

import {lazyFeature,ensureMaps,ensureQr,pollingInterval,singleFlight,shoppingNavLabel} from './js/performance.js?v=2.4.90';
const renderAuth=(...args)=>import('./js/auth.js?v=2.4.90').then(m=>m.renderAuth(...args));
import {currentPortal,acceptsRole} from './js/portals.js?v=2.4.90';
import { api, esc, playChime, setToken, state, toast, modal, closeModal, dateTimeBR, dateBR } from './js/core.js';

const operations=lazyFeature(()=>import('./js/operations.js?v=2.4.90'),ensureMaps);
const dashboard=lazyFeature(()=>import('./js/admin-dashboard.js?v=2.4.90'));
const deliveries=lazyFeature(()=>import('./js/admin-deliveries.js?v=2.4.90'),ensureMaps);
const pharmacies=lazyFeature(()=>import('./js/admin-pharmacies.js?v=2.4.90'),ensureMaps);
const contracts=lazyFeature(()=>import('./js/admin-contracts.js?v=2.4.90'));
const financial=lazyFeature(()=>import('./js/admin-financial.js?v=2.4.90'));
const closings=lazyFeature(()=>import('./js/admin-closings.js?v=2.4.90'));
const motorcycle=lazyFeature(()=>import('./js/admin-motorcycle.js?v=2.4.90'));
const maintenance=lazyFeature(()=>import('./js/admin-maintenance.js?v=2.4.90'));
const accessReports=lazyFeature(()=>import('./js/admin-accesses.js?v=2.4.90'));
const serviceControl=lazyFeature(()=>import('./js/admin-service-control.js?v=2.4.90'));
const reports=lazyFeature(()=>import('./js/admin-reports.js?v=2.4.90'));
const welcome=lazyFeature(()=>import('./js/admin-welcome.js?v=2.4.90'));
const whatsapp=lazyFeature(()=>import('./js/admin-whatsapp.js?v=2.4.90'),ensureQr);
const mapsConfig=lazyFeature(()=>import('./js/admin-maps.js?v=2.4.90'),ensureMaps);
const settings=lazyFeature(()=>import('./js/admin-settings.js?v=2.4.90'));
const pharmacyPanel=lazyFeature(()=>import('./js/pharmacy-panel.js?v=2.4.90'));
const couriers=lazyFeature(()=>import('./js/couriers.js?v=2.4.90'));
const privateClients=lazyFeature(()=>import('./js/private-clients.js?v=2.4.90'),options=>state.user?.role==='private_client'&&['request','orders','tracking'].includes(options?.view)?ensureMaps():Promise.resolve());
const courierWallet=lazyFeature(()=>import('./js/courier-wallet.js?v=2.4.90'));
const wallet=lazyFeature(()=>import('./js/wallet.js?v=2.4.90'));
const addresses=lazyFeature(()=>import('./js/client-addresses.js?v=2.4.90'));
const shopping=lazyFeature(()=>import('./js/shopping.js?v=2.4.90'));
const feedback=lazyFeature(()=>import('./js/feedback.js?v=2.4.90'));
const PRIVATE_TABS=[{id:'private-home',label:'Início',icon:'⌂',module:privateClients,view:'home'},{id:'private-request',label:'Solicitar entrega',icon:'📦',module:privateClients,view:'request'},{id:'private-tracking',label:'Acompanhar entrega',icon:'📍',module:privateClients,view:'tracking'},{id:'private-orders',label:'Minhas entregas',icon:'🧾',module:privateClients,view:'orders'},{id:'private-shopping',label:'Modo Compra',icon:'🛒',module:shopping,hiddenFromNav:true},{id:'private-addresses',label:'Meus endereços',icon:'📍',module:addresses},{id:'private-wallet',label:'Minha carteira',icon:'💳',module:wallet},{id:'private-support',label:'Suporte',icon:'💬',module:privateClients,view:'support'}];
const COURIER_TABS=[{id:'courier',label:'Mapa',icon:'🏍️',module:couriers},{id:'courier-history',label:'Histórico e ganhos',icon:'🧾',module:couriers,view:'history'},{id:'courier-wallet',label:'Minha carteira',icon:'💳',module:courierWallet},{id:'courier-notifications',label:'Notificações',icon:'🔔',module:couriers,view:'notifications',sidebarOnly:true}];

const ADMIN_TABS = [
  { id: 'dashboard', label: 'Dashboard', icon: '📊', module: dashboard },
  { id: 'operations', label: 'Operação ao vivo', icon: '📡', module: operations },
  { id: 'deliveries', label: 'Entregas', icon: '📦', module: deliveries },
  { id: 'delivery-service', label: 'Disponibilidade das entregas', icon: '⏻', module: serviceControl },
  { id: 'couriers', label: 'Entregadores', icon: '🏍️', module: couriers },
  { id: 'pharmacies', label: 'Estabelecimentos', icon: '🏪', module: pharmacies },
  { id: 'private-admin', label: 'Clientes particulares', icon: '👥', module: privateClients },
  { id: 'contracts', label: 'Contratos', icon: '📄', module: contracts },
  { id: 'financial', label: 'Financeiro', icon: '💰', module: financial },
  { id: 'courier-wallet-admin', label: 'Acerto de entregadores', icon: '💸', module: courierWallet },
  { id: 'wallet-admin', label: 'Carteiras', icon: '💳', module: wallet },
  { id: 'shopping-admin', label: 'Modo Compra', icon: '🛒', module: shopping },
  { id: 'feedback-admin', label: 'Avaliações e Sugestões', icon: '⭐', module: feedback },
  { id: 'closings', label: 'Fechamento financeiro', icon: '🧾', module: closings },
  { id: 'motorcycle', label: 'Minha motocicleta', icon: '🏍️', module: motorcycle },
  { id: 'maintenance', label: 'Manutenção', icon: '🔧', module: maintenance },
  { id: 'reports', label: 'Relatórios', icon: '📈', module: reports },
  { id: 'storefront-accesses', label: 'Acessos à vitrine', icon: '🌐', module: accessReports },
  { id: 'whatsapp', label: 'WhatsApp', icon: '💬', module: whatsapp },
  { id: 'customer-welcome', label: 'Boas-vindas aos clientes', icon: '👋', module: welcome },
  { id: 'maps', label: 'Mapas e rotas', icon: '🗺️', module: mapsConfig },
  { id: 'settings', label: 'Configurações', icon: '⚙️', module: settings }
];

const PHARMACY_TABS = [
  { id: 'request', label: 'Nova entrega', icon: '➕', module: pharmacyPanel, view: 'request' },
  { id: 'deliveries', label: 'Minhas entregas', icon: '📦', module: pharmacyPanel, view: 'deliveries' },
  { id: 'closings', label: 'Meus fechamentos', icon: '🧾', module: pharmacyPanel, view: 'closings' },
  { id: 'settings', label: 'Conta e notificações', icon: '⚙️', module: pharmacyPanel, view: 'settings' }
];

// Version of this loaded bundle, not the latest remote release.
const LOADED_WEB_VERSION = new URL(import.meta.url).searchParams.get('v') || '2.4.90';
const versionLabel = '<span class="cr-loaded-version" aria-label="Versão do sistema carregada: '+esc(LOADED_WEB_VERSION)+'">v'+esc(LOADED_WEB_VERSION)+'</span>';

const developerCredit = '<span class="cr-developer-credit">Desenvolvido por Carlos Rykellmy Santos Correia</span>';

let deferredInstallPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
});

export function getInstallPrompt() {
  return deferredInstallPrompt;
}

export async function promptInstall() {
  if (!deferredInstallPrompt) {
    toast('Instalação automática indisponível neste navegador. Use o menu do navegador → “Adicionar à tela de início”.', 'error', 7000);
    return;
  }
  deferredInstallPrompt.prompt();
  const choice = await deferredInstallPrompt.userChoice;
  if (choice?.outcome === 'accepted') toast('Aplicativo instalado com sucesso!');
  deferredInstallPrompt = null;
}

function tabs() {
  return state.user?.role === 'admin' ? ADMIN_TABS : state.user?.role === 'courier' ? COURIER_TABS : state.user?.role==='private_client' ? PRIVATE_TABS : PHARMACY_TABS;
}

function currentTab() {
  return tabs().find((t) => t.id === state.tab) || tabs()[0];
}

// -----------------------------------------------------------------------------
// ESTRUTURA VISUAL
// -----------------------------------------------------------------------------
function renderShell() {
  const isAdmin = state.user.role === 'admin';
  const initialShoppingLabel=state.user.role==='private_client'?shoppingNavLabel(shoppingStatus):null;
  const navItems = tabs()
    .map(
      (t) => `<button class="nav-item ${t.id === state.tab ? 'active' : ''}" data-tab="${t.id}" ${t.hiddenFromNav&&!initialShoppingLabel?'hidden style="display:none"':''}>
        <span class="nav-item-left"><span class="nav-icon">${t.icon}</span><span data-tab-label>${esc(t.hiddenFromNav?(initialShoppingLabel||t.label):t.label)}</span></span>
        <span class="nav-badge" data-nav-badge="${t.id}" style="display:none">0</span>
      </button>`
    )
    .join('');

  const mobileItems = (isAdmin
    ? [
        { id: 'dashboard', label: 'Início', icon: '📊' },
        { id: 'deliveries', label: 'Entregas', icon: '📦' },
        { id: 'financial', label: 'Financeiro', icon: '💰' },
        { id: 'settings', label: 'Ajustes', icon: '⚙️' }
      ]
    : state.user.role==='private_client' ? [{id:'private-home',label:'Início',icon:'⌂'},{id:'private-orders',label:'Entregas',icon:'📦'},{id:'private-wallet',label:'Carteira',icon:'💳'},{id:'private-support',label:'Suporte',icon:'💬'}] : tabs().filter(t=>!t.sidebarOnly).slice(0, 3).map((t) => ({ id: t.id, label: t.label.split(' ')[0], icon: t.icon }))
  )
    .map(
      (t) => `<button class="mobile-nav-btn ${t.id === state.tab || (state.user.role==='private_client'&&t.id==='private-orders'&&state.tab==='private-tracking') || (state.user.role==='private_client'&&t.id==='private-home'&&state.tab==='private-request') ? 'active' : ''}" data-tab="${t.id}">
        <span style="font-size:1.15rem">${t.icon}</span>${esc(t.label)}
      </button>`
    )
    .join('');

  document.getElementById('app').innerHTML = `
    <div class="app-layout ${state.user.role==='private_client'?'cr-client-layout '+(state.tab==='private-home'||state.tab==='private-support'?'cr-client-dark':''):''} ${state.user.role==='courier'&&state.tab==='courier'?'cr-courier-layout':''}">
      <aside class="sidebar" id="sidebar">
        <div class="sidebar-brand">
          <img src="/icons/icon.svg" alt="CR Jornada Entregas" />
          <div>
            <div class="sidebar-brand-title">CR JORNADA</div>
            <div class="sidebar-brand-sub">Entregas</div>
          </div>
          <button type="button" class="sidebar-close" id="menu-close" aria-label="Fechar menu lateral">×</button>
        </div>
        <nav class="sidebar-nav">${navItems}</nav>
        <div class="sidebar-footer">
          <div style="color:#e2e8f0;font-weight:700">${esc(state.user.name)}</div>
          <div style="color:#94a3b8;font-size:0.76rem">${
            isAdmin ? 'Administrador' : state.user.role==='courier' ? 'Entregador' : state.user.role==='private_client' ? 'Cliente particular' : esc(state.user.pharmacy?.trade_name || 'Estabelecimento')
          }</div>
          <button class="btn btn-outline btn-sm" style="margin-top:10px;width:100%" id="logout-btn">Sair</button>
          <div class="cr-sidebar-credit">${developerCredit}</div><div class="cr-sidebar-version">${versionLabel}</div>
        </div>
      </aside>
      <button type="button" class="sidebar-backdrop" id="menu-backdrop" aria-label="Fechar menu lateral" tabindex="-1" hidden></button>

      <div class="main-area">
        <header class="topbar">
          <div class="topbar-left">
            <button type="button" class="mobile-menu-btn" id="menu-toggle" aria-label="Abrir menu lateral" aria-controls="sidebar" aria-expanded="false">☰</button>
            <div class="topbar-title" id="page-title">${esc(currentTab().label)}</div>
          </div>
          <div class="topbar-right">
            <button class="btn btn-outline btn-sm" id="notif-btn" style="position:relative">
              🔔 <span id="notif-count" class="nav-badge" style="display:none">0</span>
            </button>
            <span class="form-hint" style="white-space:nowrap">${dateBR(new Date())} · Itanhém-BA</span>
          </div>
        </header>
        <main class="content-container" id="tab-content">
          <div style="padding:40px;text-align:center;color:var(--text-light)">Carregando...</div>
        </main>
      </div>
    </div>
    <nav class="mobile-bottom-nav ${state.user.role==='private_client'?'cr-client-bottom-nav':''}">${mobileItems}${developerCredit}${versionLabel}</nav>`;

  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.onclick = () => {
      setSidebarOpen(false);
      if(btn.dataset.tab!==state.tab)switchTab(btn.dataset.tab);
    };
  });
  document.getElementById('logout-btn').onclick = logout;
  if(['courier','private_client'].includes(state.user.role)) document.getElementById('notif-btn').style.display='none';
  else document.getElementById('notif-btn').onclick = openNotificationCenter;
  const sidebar=document.getElementById('sidebar');
  document.getElementById('menu-toggle').onclick=()=>setSidebarOpen(!sidebar.classList.contains('open'));
  document.getElementById('menu-close').onclick=()=>setSidebarOpen(false,{restoreFocus:true});
  document.getElementById('menu-backdrop').onclick=()=>setSidebarOpen(false,{restoreFocus:true});
  sidebar.onkeydown=e=>{if(e.key==='Escape'&&sidebar.classList.contains('open')){e.preventDefault();setSidebarOpen(false,{restoreFocus:true})}};
}
let shoppingStatus=null,shoppingSession=null,shoppingPending=null,shoppingChecked=0;
function applyShoppingNavigation(){
 if(state.user?.role!=='private_client'||shoppingSession!==state.token)return;
 const label=shoppingNavLabel(shoppingStatus),button=document.querySelector('.sidebar-nav [data-tab="private-shopping"]');
 if(button){button.hidden=!label;button.style.display=label?'':'none';button.querySelector('[data-tab-label]').textContent=label||'Modo Compra';}
 const actions=document.querySelector('#tab-content .cr-client-actions');
 if(actions&&state.tab==='private-home'){
  let b=actions.querySelector('[data-shopping-home]');
  if(!label){b?.remove();return;}
  if(!b){b=document.createElement('button');b.type='button';b.className='cr-client-action';b.dataset.shoppingHome='1';b.innerHTML='<span class="cr-client-action-icon">🛒</span><span class="cr-client-action-copy"><strong></strong><small></small></span><span class="cr-client-arrow">›</span>';b.onclick=()=>switchTab('private-shopping');actions.insertBefore(b,actions.children[1]||null);}
  b.querySelector('strong').textContent=label;b.querySelector('small').textContent=shoppingStatus.enabled?'Compre nos estabelecimentos da cidade':'Acompanhe compras anteriores';
 }
 if(state.tab==='private-shopping'){const title=document.getElementById('page-title');if(title)title.textContent=label||'Modo Compra';}
}
async function refreshShoppingNavigation({force=false}={}){
 if(state.user?.role!=='private_client')return;
 const token=state.token;
 if(shoppingSession!==token){shoppingSession=token;shoppingStatus=null;shoppingPending=null;shoppingChecked=0;}
 applyShoppingNavigation();
 if(shoppingPending)return shoppingPending;
 if(!force&&Date.now()-shoppingChecked<15000)return;
 shoppingChecked=Date.now();
 const request=api('/api/private/shopping/availability').then(data=>{if(state.token===token&&shoppingSession===token&&state.user?.role==='private_client'){shoppingStatus=data;state.user.shopping_navigation=data;applyShoppingNavigation();}}).catch(()=>{}).finally(()=>{if(shoppingPending===request)shoppingPending=null;});
 shoppingPending=request;return request;
}
function setSidebarOpen(open,{restoreFocus=false}={}){
  const sidebar=document.getElementById('sidebar'),toggle=document.getElementById('menu-toggle'),backdrop=document.getElementById('menu-backdrop');
  if(!sidebar||!toggle||!backdrop)return;
  const visible=Boolean(open&&window.matchMedia('(max-width: 960px)').matches);
  sidebar.classList.toggle('open',visible);
  backdrop.hidden=!visible;
  toggle.setAttribute('aria-expanded',String(visible));
  if(visible){void refreshShoppingNavigation({force:true});document.getElementById('menu-close')?.focus({preventScroll:true});}
  else if(restoreFocus)toggle.focus({preventScroll:true});
}

export function switchTab(tabId) {
  if(!tabs().some(t=>t.id===tabId))return;
  if(state.tab===tabId&&document.getElementById('tab-content')?.querySelector('.cr-courier-map-shell')){setSidebarOpen(false);return;}
  const old=document.getElementById('tab-content');
  state.tab = tabId;
  try {
    localStorage.setItem('crj_last_tab', tabId);
  } catch {
    /* ignora */
  }
  if(!old){renderShell();}else{
    // Preserve the shell and isolate outstanding async renders in the old node.
    const next=old.cloneNode(false);old.replaceWith(next);
    document.getElementById('page-title').textContent=currentTab().label;
    document.querySelectorAll('[data-tab]').forEach(btn=>{const id=btn.dataset.tab;btn.classList.toggle('active',id===tabId||(btn.classList.contains('mobile-nav-btn')&&state.user.role==='private_client'&&((id==='private-orders'&&tabId==='private-tracking')||(id==='private-home'&&tabId==='private-request'))));});
    const layout=document.querySelector('.app-layout');layout?.classList.toggle('cr-client-dark',state.user.role==='private_client'&&['private-home','private-support'].includes(tabId));layout?.classList.toggle('cr-courier-layout',state.user.role==='courier'&&tabId==='courier');
    document.querySelector('.main-area')?.scrollTo(0,0);
  }
  renderCurrentTab();
  setSidebarOpen(false);
}

const rendering=new WeakSet();
async function renderCurrentTab({quiet=false}={}) {
  const tab = currentTab();
  const container = document.getElementById('tab-content');
  if (!container||rendering.has(container)) return;
  rendering.add(container);const session=state.token;
  if(!quiet)container.innerHTML = `<div style="padding:40px;text-align:center;color:var(--text-light)">Carregando ${esc(tab.label)}...</div>`;
  try {
    await tab.module.render(container, { view: tab.view });
    if(container.isConnected&&session===state.token&&state.user?.role==='private_client')void refreshShoppingNavigation();
  } catch (err) {
    if(!container.isConnected||session!==state.token)return;
    if (err.status === 401) {
      handleUnauthorized();
      return;
    }
    if(quiet&&state.user?.role==='courier'&&container.querySelector('.cr-courier-map-shell')){return;}
    container.innerHTML = `<div class="card"><div class="card-body" style="color:#b91c1c">
      <strong>Não foi possível carregar esta aba.</strong><p class="form-hint">${esc(err.message)}</p>
      <button class="btn btn-outline btn-sm" data-retry-tab> Tentar novamente </button></div></div>`;
    container.querySelector('[data-retry-tab]').onclick=()=>renderCurrentTab();
  }finally{rendering.delete(container);}
}

function handleUnauthorized() {
  setToken('');
  state.user = null;
  state.tab = 'dashboard';
  if(state.pollTimer)clearInterval(state.pollTimer);
  boot();
}

async function logout() {
  window.__crjNativeOnline=false;window.__crjNativeActive=false;
  try {
    await api('/api/auth/logout', { method: 'POST' });
  } catch {
    /* ignora */
  }
  setToken('');
  state.user = null;
  state.tab = 'dashboard';
  if (state.pollTimer) clearInterval(state.pollTimer);
  boot();
}

// -----------------------------------------------------------------------------
// NOTIFICAÇÕES INTERNAS / PUSH / SOM
// -----------------------------------------------------------------------------
let lastAdminChime=0,refreshingRole=false;
let lastWithdrawalCount=null;
const refreshNotifications=singleFlight(refreshNotificationBadge);
watchOffers(state,api,refreshNotifications);
window.__crjRefreshCourier=()=>{if(state.user?.role==='courier'&&!document.hidden){void refreshNotifications();void checkWebVersion();}};
async function refreshNotificationBadge({ alertOnNew = true } = {}) {
  if(['private_client','courier'].includes(state.user?.role)){
   if(state.user.role==='private_client')void refreshShoppingNavigation();
   const courier=state.user.role==='courier',activeTabs=courier?['courier']:['private-orders','private-tracking'],module=courier?couriers:privateClients;
   if(alertOnNew&&activeTabs.includes(state.tab)&&!document.hidden&&!module.isBusy()&&!refreshingRole&&(!document.querySelector('.modal-backdrop')||document.querySelector('#cr-chat-form'))){
    refreshingRole=true;try{await renderCurrentTab({quiet:true})}finally{refreshingRole=false}
   }
   return;
  }
  const session=state.token;
  try {
    const data = await api('/api/notifications');
    if(session!==state.token||!state.user)return;
    state.notifications = {
      list: data.notifications || [],
      unread: data.unread_count || 0,
      pending: data.pending_deliveries_count || 0,
      sound: Boolean(data.sound_alerts_enabled),
      push: Boolean(data.push_notifications_enabled)
    };

    const countEl = document.getElementById('notif-count');
    if (countEl) {
      countEl.textContent = String(state.notifications.unread);
      countEl.style.display = state.notifications.unread > 0 ? 'inline-block' : 'none';
    }

    tabs().forEach((t) => {
      const badge = document.querySelector(`[data-nav-badge="${t.id}"]`);
      if (!badge) return;
      if (t.id === 'deliveries' || t.id === 'request') {
        badge.textContent = String(state.notifications.pending);
        badge.style.display = state.notifications.pending > 0 ? 'inline-block' : 'none';
      }
    });

    const grew = state.notifications.pending > state.lastPendingCount;
    if (alertOnNew && grew && state.lastPendingCount >= 0) {
      if (state.notifications.sound) {playChime(2);lastAdminChime=Date.now();}
      if (state.notifications.push) sendPushNotification();
      const newest = state.notifications.list.find((n) => !n.is_read);
      toast(newest ? newest.title : 'Nova atualização de entregas', 'success', 6000);
      if (!document.querySelector('.modal-backdrop')&&['dashboard', 'deliveries'].includes(state.tab)) renderCurrentTab({quiet:true});
    }
    if(alertOnNew&&state.user?.role==='admin'&&!document.hidden&&state.notifications.pending>0&&state.notifications.sound&&Date.now()-lastAdminChime>=30000){playChime(2);lastAdminChime=Date.now();}
    state.lastPendingCount = state.notifications.pending;
    if(state.user?.role==='admin')void api('/api/admin/courier-wallet/pending-count').then(d=>{if(session!==state.token)return;const b=document.querySelector('[data-nav-badge="courier-wallet-admin"]');if(b){b.textContent=String(d.count);b.style.display=d.count?'inline-block':'none';}if(lastWithdrawalCount!==null&&d.count>lastWithdrawalCount&&alertOnNew){toast('Nova solicitação de saque de entregador.','success',6000);if(state.notifications.sound)playChime(1);}lastWithdrawalCount=d.count;}).catch(()=>{});
  } catch (err) {
    if (err.status === 401&&session===state.token&&state.user) handleUnauthorized();
  }
}

async function sendPushNotification() {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) {
      reg.showNotification('CR Jornada Entregas', {
        body: 'Você tem novas solicitações de entrega aguardando atendimento.',
        icon: '/icons/icon-192.png',
        badge: '/icons/icon-192.png',
        tag: 'crj-pending'
      });
    }
  } catch {
    /* ignora */
  }
}

export async function requestPushPermission() {
  if (!('Notification' in window)) {
    toast('Este navegador não suporta notificações push.', 'error');
    return false;
  }
  if (Notification.permission === 'granted') return true;
  const perm = await Notification.requestPermission();
  return perm === 'granted';
}

function openNotificationCenter() {
  const list = state.notifications.list || [];
  const body = list.length
    ? '<div class="cr-notification-list" role="list">'+list.map(n=>{
      const unread=!Number(n.is_read),id=Number(n.delivery_id);
      return `<article role="listitem" class="cr-notification-item${unread?' is-unread':''}">
        <div class="cr-notification-heading"><strong>${esc(n.title||'Notificação')}</strong><small>${esc(dateTimeBR(n.created_at))}</small></div>
        <p class="cr-notification-message">${esc(n.message||'Sem detalhes adicionais.')}</p>
        ${Number.isSafeInteger(id)&&id>0?`<button class="btn btn-outline btn-sm" data-open-delivery="${id}">Abrir entrega</button>`:''}
      </article>`;
    }).join('')+'</div>'
    : '<p class="form-hint">Nenhuma notificação registrada.</p>';
  const root=modal({
    title: '🔔 Central de notificações',
    body,
    footer: `<button class="btn btn-outline" id="notif-read">Marcar todas como lidas</button>
             <button class="btn btn-accent" id="notif-test">Testar notificação</button>`
  });
  root.querySelector('.modal-backdrop').classList.add('cr-notification-backdrop');
  root.querySelector('.modal-content').classList.add('cr-notification-modal');
  root.querySelectorAll('[data-open-delivery]').forEach(btn=>{
    btn.onclick=()=>{closeModal();openDeliveryDetail(Number(btn.dataset.openDelivery));};
  });
  const read=root.querySelector('#notif-read'),test=root.querySelector('#notif-test');
  read.onclick=async()=>{
    read.disabled=true;
    try{await api('/api/notifications/mark-read',{method:'POST'});await refreshNotificationBadge({alertOnNew:false});if(read.isConnected)openNotificationCenter();}
    catch(err){toast(err.message,'error');if(read.isConnected)read.disabled=false;}
  };
  test.onclick=async()=>{
    test.disabled=true;
    try{await api('/api/notifications/test',{method:'POST'});playChime(1);await requestPushPermission();await sendPushNotification();toast('Notificação de teste enviada (som + push quando permitido).');await refreshNotificationBadge({alertOnNew:false});if(test.isConnected)openNotificationCenter();}
    catch(err){toast(err.message,'error');}
    finally{if(test.isConnected)test.disabled=false;}
  };
}

export async function openDeliveryDetail(deliveryId) {
  const [{openDetailModal}]=await Promise.all([deliveries.preload(),ensureMaps()]);
  if(state.user)await openDetailModal(deliveryId);
}

// -----------------------------------------------------------------------------
// INICIALIZAÇÃO
// -----------------------------------------------------------------------------
let preregistrationAccessRecorded=false;
function recordPreregistrationEntry(){
  if(preregistrationAccessRecorded)return;
  preregistrationAccessRecorded=true;
  if(navigator.globalPrivacyControl===true||navigator.doNotTrack==='1')return;
  void fetch('/api/public/region?visit=1&page=preregistration',{cache:'no-store'}).then(async response=>{
    if(!response.ok)return;const d=await response.json();if(!d.visit_id||!navigator.geolocation||!navigator.permissions)return;
    // Refine only with existing permission; do not interrupt the registration flow.
    const perm=await navigator.permissions.query({name:'geolocation'});if(perm.state!=='granted')return;
    navigator.geolocation.getCurrentPosition(p=>{void fetch('/api/public/region',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({source:'browser',visit_id:d.visit_id,lat:Number(p.coords.latitude.toFixed(3)),lng:Number(p.coords.longitude.toFixed(3))})}).catch(()=>{});},()=>{},{enableHighAccuracy:false,maximumAge:60000,timeout:10000});
  }).catch(()=>{});
}
async function boot() {
  const portal=currentPortal();
  if(portal.id==='cliente'&&['/cliente','/cliente/'].includes(location.pathname)&&new URLSearchParams(location.search).get('precadastro')==='1')recordPreregistrationEntry();
  // Old shared guest links remain usable; the customer area now has its own URL.
  if(location.pathname==='/'&&portal.id==='cliente'){
    const params=new URLSearchParams(location.search),tracking=new URLSearchParams(location.hash.slice(1)).get('acompanhar');
    if(tracking||params.get('solicitar')==='1'||params.get('acompanhar')==='1'){
      history.replaceState(null,'','/cliente'+location.search+location.hash);
    }else{
      const {renderStorefront}=await import('./js/storefront.js?v=2.4.90');
      const root=document.getElementById('app');
      document.title='CR Jornada Entregas — Sua entrega em Itanhém';
      document.querySelector('meta[name="viewport"]')?.setAttribute('content','width=device-width, initial-scale=1');
      renderStorefront(root);
      try{const cfg=await api('/api/auth/bootstrap-status');if(!cfg.guest_order_enabled&&root.querySelector('.cr-store')){const note=root.querySelector('[data-guest-note]');if(note)note.hidden=true;}}catch{}
      return;
    }
  }
  const manifest=document.querySelector('link[rel="manifest"]');
  if(manifest)manifest.setAttribute('href',portal.manifest);
  const tracking=new URLSearchParams(location.hash.slice(1)).get('acompanhar');
  if(portal.id==='cliente'&&tracking){
    const app=document.getElementById('app');
    app.innerHTML='<div class="content-container" id="guest-track-root"></div>';
    const root=app.querySelector('#guest-track-root');root.textContent='Carregando acompanhamento…';
    try{await Promise.all([ensureMaps(),privateClients.preload()]);if(root.isConnected)await privateClients.call('renderGuestTracking',root,tracking,()=>boot());}catch(e){if(root.isConnected){root.innerHTML='<p>'+esc(e.message)+'</p><button class="btn btn-accent">Tentar novamente</button>';root.querySelector('button').onclick=()=>boot();}}
    return;
  }
  if(portal.id==='cliente'&&new URLSearchParams(location.search).get('solicitar')==='1'){
    try{await Promise.all([ensureMaps(),privateClients.preload()]);await privateClients.call('renderGuestRequest',()=>{history.replaceState(null,'','/cliente');boot()});}catch(e){const root=document.getElementById('app');root.innerHTML='<div class="content-container"><p>'+esc(e.message)+'</p><button class="btn btn-accent">Tentar novamente</button></div>';root.querySelector('button').onclick=()=>boot();}
    return;
  }
  if (!state.token) {
    await renderAuth((user) => {
      state.user = user;
      state.tab = user.role === 'admin' ? 'dashboard' : user.role==='courier' ? 'courier' : user.role==='private_client'?'private-home':'request';
      start();
    });
    return;
  }

  try {
    const data = await api('/api/auth/me?portal='+portal.id);
    if(!acceptsRole(portal,data.user?.role))throw Error('Acesso negado para esta área.');
    setToken(state.token);
    state.user = data.user;
    if(state.user.role==='private_client')state.tab='private-home';
  } catch {
    setToken('');
    await boot();
    return;
  }
  start();
}

/**
 * Registra o service worker aplicando a estratégia de atualização:
 * quando há versão nova, avisa o usuário e ativa imediatamente; se a versão
 * antiga estava controlando a página, recarrega uma única vez para não servir
 * arquivos obsoletos após o deploy.
 */
// Independent version probe also works in Android WebViews without ServiceWorker support.
let serviceWorkerStarted=false,versionProbeStarted=false,versionChecking=false,pendingWebVersion='',versionReloading=false,lastVersionCheck=0;
const webVersionKey='crj-web-update-attempt';
const versionValid=v=>typeof v==='string'&&/^\d+\.\d+\.\d+$/.test(v);
function newerVersion(v){if(!versionValid(v)||!versionValid(LOADED_WEB_VERSION))return false;const a=v.split('.').map(Number),b=LOADED_WEB_VERSION.split('.').map(Number);for(let i=0;i<3;i++){if(a[i]!==b[i])return a[i]>b[i]}return false;}
function queueWebUpdate(v){if(!newerVersion(v))return;pendingWebVersion=v;void applyWebUpdate();}
async function applyWebUpdate(){
 if(!pendingWebVersion||versionReloading||document.hidden||document.querySelector('.modal-backdrop,[data-flow-shopping],#cr-chat-form')||state.user?.role==='courier'&&(couriers.isBusy()||window.__crjNativeActive===true))return;
 // Before reloading a courier session, verify the active jobs on the server,
 // including when the driver is viewing history instead of the map.
 if(state.user?.role==='courier'){
  if(applyWebUpdate.checking)return;applyWebUpdate.checking=true;
  try{const d=await api('/api/courier/deliveries?live=1');if(d.deliveries?.length||d.offers?.length)return;}catch{return;}finally{applyWebUpdate.checking=false;}
  if(document.hidden||state.user?.role!=='courier'||couriers.isBusy()||window.__crjNativeActive===true||document.querySelector('.modal-backdrop,[data-flow-shopping],#cr-chat-form'))return;
 }
 // Avoid reload loops if a CDN returns mismatched HTML and version metadata.
 let last;try{last=JSON.parse(sessionStorage.getItem(webVersionKey)||'null')}catch{}
 if(last?.version===pendingWebVersion&&Date.now()-last.at<90000)return;
 versionReloading=true;
 try{sessionStorage.setItem(webVersionKey,JSON.stringify({version:pendingWebVersion,at:Date.now()}))}catch{}
 toast('Atualizando o sistema automaticamente…','success',1500);
 const url=new URL(location.href);url.searchParams.set('_crjv',pendingWebVersion+'-'+Date.now());location.replace(url.href);
}
async function checkWebVersion(force=false){
 if(document.hidden||versionChecking||versionReloading||(!force&&Date.now()-lastVersionCheck<12000))return;
 versionChecking=true;lastVersionCheck=Date.now();
 try{const response=await fetch('/api/web-version?check='+Date.now(),{cache:'no-store',credentials:'same-origin',signal:AbortSignal.timeout(8000)});if(response.ok){const data=await response.json();if(newerVersion(data.version))queueWebUpdate(data.version);}}catch{}finally{versionChecking=false;}
 if(pendingWebVersion)void applyWebUpdate();
}
function startVersionProbe(){
 if(versionProbeStarted)return;versionProbeStarted=true;
 void checkWebVersion(true);setInterval(()=>{void checkWebVersion()},60000);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)void checkWebVersion(true)});
 window.addEventListener('focus',()=>void checkWebVersion(true));window.addEventListener('online',()=>void checkWebVersion(true));
 // Strip the reload nonce once the current release has loaded; preserve deep links.
 const url=new URL(location.href);if(url.searchParams.has('_crjv')){url.searchParams.delete('_crjv');history.replaceState(history.state,'',url.pathname+url.search+url.hash);}
}
async function registerServiceWorker(){
 if(serviceWorkerStarted||!('serviceWorker' in navigator))return;serviceWorkerStarted=true;
 navigator.serviceWorker.addEventListener('controllerchange',()=>void checkWebVersion(true));
 navigator.serviceWorker.addEventListener('message',e=>{if(e.data?.type==='SW_ACTIVATED')queueWebUpdate(e.data.version)});
 try{
  const registration=await navigator.serviceWorker.register('/sw.js',{scope:'/',updateViaCache:'none'});
  const activate=worker=>worker?.postMessage('SKIP_WAITING');
  if(registration.waiting)activate(registration.waiting);
  registration.addEventListener('updatefound',()=>{const worker=registration.installing;worker?.addEventListener('statechange',()=>{if(worker.state==='installed')activate(worker)})});
  const check=()=>registration.update().catch(()=>{});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)check()});
  setInterval(()=>{if(!document.hidden)check()},30000);
 }catch{}
}

async function start() {
  // Authentication already knows shopping availability: render the complete menu on first paint.
  shoppingSession=state.token;shoppingPending=null;
  shoppingStatus=state.user.role==='private_client'?state.user.shopping_navigation??null:null;
  shoppingChecked=shoppingStatus?Date.now():0;
  window.__crj = { switchTab, openDeliveryDetail, requestPushPermission, promptInstall };
  const savedTab = localStorage.getItem('crj_last_tab');
  if (!state.tab || state.tab === 'dashboard' || !tabs().some((t) => t.id === state.tab)) {
    const fallback = state.user.role === 'admin' ? 'dashboard' : state.user.role==='courier' ? 'courier' : state.user.role==='private_client'?'private-home':'request';
    state.tab = tabs().some((t) => t.id === savedTab) ? savedTab : fallback;
  }
  renderShell();
  if(!shoppingStatus)void refreshShoppingNavigation();
  // Notifications and push must not delay the first page or deep links.
  const firstRender=renderCurrentTab();
  void refreshNotifications();
  void registerServiceWorker();
  void firstRender.then(()=>{if(!state.user)return;return import('./js/push-client.js').then(m=>m.syncPushSubscription())}).catch(()=>{});

  // Deep link de notificação (push ou WhatsApp): /?deliveryId=125
  // O back-end valida o acesso: farmácia só abre as próprias entregas.
  const params = new URLSearchParams(location.search);
  if(state.user.role==='private_client'&&params.get('acompanhar')==='1'){switchTab('private-tracking');history.replaceState({},'',location.pathname);}
  if (params.get('deliveryId')) {
    if(state.user.role==='courier') { const id=Number(params.get('deliveryId')); switchTab('courier'); setTimeout(()=>document.getElementById('courier-delivery-'+id)?.scrollIntoView({block:'center'}),700); }
    else if(state.user.role==='private_client')switchTab('private-orders');
    else setTimeout(() => openDeliveryDetail(Number(params.get('deliveryId'))), 700);
    history.replaceState({}, '', location.pathname);
  }

  if (state.pollTimer) clearInterval(state.pollTimer);
  state.pollTimer = setInterval(()=>{if(state.user&&(!document.hidden||state.user.role==='admin'))void refreshNotifications()},pollingInterval(state.user?.role));
  // Warm the client's most likely next screen only after the first paint.
  void firstRender.then(()=>{if(state.user?.role==='private_client'&&!navigator.connection?.saveData){const warm=()=>{if(state.user?.role==='private_client'){void privateClients.preload().catch(()=>{});void wallet.preload().catch(()=>{});void ensureMaps().catch(()=>{});}};if(window.requestIdleCallback)requestIdleCallback(warm,{timeout:2000});else setTimeout(warm,500);}});
}

boot();
startVersionProbe();
void registerServiceWorker();
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&state.user){void refreshNotifications();void refreshShoppingNavigation({force:true});}});
window.addEventListener('focus',()=>{void refreshShoppingNavigation({force:true})});
