// =============================================================================
// CR JORNADA ENTREGAS — CLIENTE WEB PUSH (registro de dispositivo)
// -----------------------------------------------------------------------------
// Fluxo real: permissão → inscrição no PushManager com a chave VAPID pública do
// servidor → envio da inscrição para o back-end → envio de teste opcional.
// Limitações documentadas: no iPhone/iPad o push só funciona com o app instalado
// na tela de início (iOS 16.4+); no Android funciona em navegador e instalado.
// =============================================================================

import { api } from './core.js';

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) output[i] = raw.charCodeAt(i);
  return output;
}

export function pushSupported() {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

export function isIosWithoutInstall() {
  const isIos = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone =
    window.navigator.standalone === true ||
    window.matchMedia('(display-mode: standalone)').matches;
  return isIos && !standalone;
}

async function getRegistration() {
  if (!('serviceWorker' in navigator)) throw new Error('Este navegador não suporta Service Worker.');
  const existing = await navigator.serviceWorker.getRegistration('/');
  if (existing) return existing;
  return navigator.serviceWorker.register('/sw.js', { scope: '/' });
}

/** Estado atual do push neste dispositivo. */
export async function getPushState() {
  if (!pushSupported()) return { supported: false, permission: 'unsupported', subscribed: false };
  const permission = Notification.permission;
  let subscribed = false;
  try {
    const reg = await navigator.serviceWorker.getRegistration('/');
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    subscribed = Boolean(sub);
  } catch {
    subscribed = false;
  }
  return { supported: true, permission, subscribed };
}

/** Ativa as notificações neste dispositivo (requer gesto do usuário). */
export async function enablePushNotifications({ requestPermission = true } = {}) {
  if (!pushSupported()) {
    throw new Error(
      'Este navegador não suporta Web Push. No iPhone, instale o app na tela de início (Compartilhar → Adicionar à Tela de Início) e abra por lá.'
    );
  }
  if (isIosWithoutInstall()) {
    throw new Error(
      'No iPhone/iPad o push só funciona com o app instalado: toque em Compartilhar → Adicionar à Tela de Início e abra pelo ícone instalado.'
    );
  }

  // iOS exige que o pedido de permissão seja iniciado diretamente pelo toque.
  let permission = Notification.permission;
  if (permission === 'default' && requestPermission) permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('Permissão de notificações negada. Habilite nas configurações do aparelho.');
  const config = await api('/api/push/config');
  if (!config.enabled || !config.has_keys || !config.public_key) throw new Error('Peça ao administrador para ativar o serviço Push em Ajustes → Notificações Push.');

  const reg = await getRegistration();
  await navigator.serviceWorker.ready;

  let subscription = await reg.pushManager.getSubscription();
  const serverKey=urlBase64ToUint8Array(config.public_key);
  if(subscription?.options?.applicationServerKey){const old=new Uint8Array(subscription.options.applicationServerKey);if(old.length!==serverKey.length||old.some((v,i)=>v!==serverKey[i])){await subscription.unsubscribe();subscription=null;}}
  if (!subscription) {
    subscription = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: serverKey
    });
  }

  const json = subscription.toJSON();
  const res = await api('/api/push/subscribe', {
    method: 'POST',
    body: {
      subscription: { endpoint: json.endpoint, keys: json.keys },
      user_agent: navigator.userAgent,
      device_label:
        (/Android/i.test(navigator.userAgent) && 'Android') ||
        (/iPhone|iPad|iPod/i.test(navigator.userAgent) && 'iPhone/iPad') ||
        'Navegador desktop'
    }
  });

  return { ok: true, subscription_id: res.subscription_id, created: Boolean(res.created) };
}

/** Desativa as notificações neste dispositivo e remove a inscrição no servidor. */
export async function disablePushNotifications() {
  const reg = await navigator.serviceWorker.getRegistration('/');
  const subscription = reg ? await reg.pushManager.getSubscription() : null;
  if (!subscription) {
    return { ok: true, alreadyDisabled: true };
  }
  const endpoint = subscription.endpoint;
  try {
    await api('/api/push/unsubscribe', { method: 'POST', body: { endpoint } });
  } finally {
    await subscription.unsubscribe();
  }
  return { ok: true };
}

/**
 * Sincroniza a inscrição existente com o servidor (ex.: após renovação de chaves
 * pelo administrador). Chamado ao abrir o painel.
 */
export async function syncPushSubscription() {
  try {
    const state = await getPushState();
    if (!state.supported || state.permission !== 'granted') return { synced: false };
    const reg = await navigator.serviceWorker.getRegistration('/');
    const subscription = reg ? await reg.pushManager.getSubscription() : null;
    if (!subscription) return { synced: false };
    const json = subscription.toJSON();
    await api('/api/push/subscribe', {
      method: 'POST',
      body: {
        subscription: { endpoint: json.endpoint, keys: json.keys },
        user_agent: navigator.userAgent,
        device_label: 'Sincronizado automaticamente'
      }
    });
    return { synced: true };
  } catch {
    return { synced: false };
  }
}
