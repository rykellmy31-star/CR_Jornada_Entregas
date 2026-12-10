// =============================================================================
// CR JORNADA ENTREGAS — WEB PUSH REAL (VAPID + RFC 8291 / aes128gcm)
// -----------------------------------------------------------------------------
// Implementação sem dependências externas, compatível com Cloudflare Workers e
// Node.js 18+ (Web Crypto API). Envia notificações reais para Android, iOS
// (PWA instalado), Chrome, Edge, Firefox e Safari via protocolo Web Push.
//
// Nada aqui é simulado: se o provedor de push responder erro, o erro é gravado
// em push_delivery_logs e a inscrição pode ser desativada (410/404 = expirada).
// =============================================================================

const b64u = {
  encode(bytes) {
    let binary = '';
    const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    for (let i = 0; i < arr.length; i++) binary += String.fromCharCode(arr[i]);
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  },
  decode(str) {
    const pad = '='.repeat((4 - (String(str).length % 4)) % 4);
    const normalized = String(str).replace(/-/g, '+').replace(/_/g, '/') + pad;
    const binary = atob(normalized);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  }
};

function concatBytes(...chunks) {
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

/** Gera um par de chaves VAPID novo (P-256). Guardar a privada com segurança. */
export async function generateVapidKeys(subject = 'mailto:admin@crjornadaentregas.app') {
  const keyPair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
    'sign',
    'verify'
  ]);
  const publicJwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey);
  const privateJwk = await crypto.subtle.exportKey('jwk', keyPair.privateKey);

  const publicRaw = concatBytes(
    Uint8Array.of(0x04),
    b64u.decode(publicJwk.x),
    b64u.decode(publicJwk.y)
  );

  return {
    public_key: b64u.encode(publicRaw),
    private_key: JSON.stringify(privateJwk),
    subject
  };
}

async function importVapidPrivate(privateKeyJson) {
  const jwk = JSON.parse(privateKeyJson);
  return crypto.subtle.importKey(
    'jwk',
    { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, d: jwk.d, ext: true },
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );
}

async function buildVapidHeaders(endpoint, publicKeyB64, privateKeyJson, subject) {
  const aud = new URL(endpoint).origin;
  const header = { typ: 'JWT', alg: 'ES256' };
  const payloadObj = {
    aud,
    exp: Math.floor(Date.now() / 1000) + 12 * 60 * 60,
    sub: subject || 'mailto:admin@crjornadaentregas.app'
  };
  const signingInput = `${b64u.encode(new TextEncoder().encode(JSON.stringify(header)))}.${b64u.encode(
    new TextEncoder().encode(JSON.stringify(payloadObj))
  )}`;

  const key = await importVapidPrivate(privateKeyJson);
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    new TextEncoder().encode(signingInput)
  );

  const jwt = `${signingInput}.${b64u.encode(new Uint8Array(signature))}`;
  return `vapid t=${jwt}, k=${publicKeyB64}`;
}

async function hkdfExtract(salt, ikm) {
  const key = await crypto.subtle.importKey('raw', salt, { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign'
  ]);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, ikm));
}

async function hkdfExpand(prk, info, length) {
  const key = await crypto.subtle.importKey('raw', prk, { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign'
  ]);
  let result = new Uint8Array(0);
  let block = new Uint8Array(0);
  let counter = 1;
  while (result.length < length) {
    block = new Uint8Array(
      await crypto.subtle.sign('HMAC', key, concatBytes(block, info, Uint8Array.of(counter)))
    );
    result = concatBytes(result, block);
    counter++;
  }
  return result.slice(0, length);
}

/** Criptografa o payload conforme RFC 8291 (aes128gcm). */
async function encryptPayload(payloadString, p256dhB64, authB64) {
  const uaPublic = b64u.decode(p256dhB64);
  const authSecret = b64u.decode(authB64);

  const localKeys = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
    'deriveBits'
  ]);
  const localPublicJwk = await crypto.subtle.exportKey('jwk', localKeys.publicKey);
  const localPublic = concatBytes(
    Uint8Array.of(0x04),
    b64u.decode(localPublicJwk.x),
    b64u.decode(localPublicJwk.y)
  );

  const uaKey = await crypto.subtle.importKey(
    'raw',
    uaPublic,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );
  const sharedSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, localKeys.privateKey, 256)
  );

  const keyInfo = concatBytes(
    new TextEncoder().encode('WebPush: info\u0000'),
    uaPublic,
    localPublic
  );
  const ikm = await hkdfExtract(authSecret, sharedSecret);
  const prkKey = await hkdfExpand(ikm, keyInfo, 32);

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const prk = await hkdfExtract(salt, prkKey);
  const cek = await hkdfExpand(prk, new TextEncoder().encode('Content-Encoding: aes128gcm\u0000'), 16);
  const nonce = await hkdfExpand(prk, new TextEncoder().encode('Content-Encoding: nonce\u0000'), 12);

  const plaintext = concatBytes(new TextEncoder().encode(payloadString), Uint8Array.of(0x02));
  const aesKey = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['encrypt']);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aesKey, plaintext)
  );

  const recordSize = new Uint8Array(4);
  new DataView(recordSize.buffer).setUint32(0, plaintext.length + 128 + 16);

  return concatBytes(salt, recordSize, Uint8Array.of(localPublic.length), localPublic, ciphertext);
}

/**
 * Envia uma notificação Web Push real.
 * Retorna { ok, status, expired, error }.
 */
export async function sendWebPush(subscription, payloadObject, vapid) {
  const endpoint = subscription.endpoint;
  const p256dh = subscription.p256dh;
  const auth = subscription.auth;

  if (!endpoint || !p256dh || !auth) {
    return { ok: false, status: 400, expired: true, error: 'Inscrição de push incompleta.' };
  }
  if (!vapid?.public_key || !vapid?.private_key) {
    return { ok: false, status: 503, error: 'Chaves VAPID não configuradas no servidor.' };
  }

  try {
    const body = await encryptPayload(JSON.stringify(payloadObject || {}), p256dh, auth);
    const authorization = await buildVapidHeaders(
      endpoint,
      vapid.public_key,
      vapid.private_key,
      vapid.subject
    );

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: authorization,
          'Content-Encoding': 'aes128gcm',
          'Content-Type': 'application/octet-stream',
          TTL: String(Math.max(0,Math.min(86400,Number(payloadObject?.ttl??86400)||0))),
          Urgency: payloadObject?.urgency || 'high'
        },
        body,
        signal: controller.signal
      });

      const text = resp.ok ? '' : (await resp.text().catch(() => '')).slice(0, 300);
      const expired = resp.status === 404 || resp.status === 410;
      return {
        ok: resp.ok,
        status: resp.status,
        expired,
        error: resp.ok ? null : text || `HTTP ${resp.status}`
      };
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    return { ok: false, status: 0, error: String(err?.message || err) };
  }
}

/**
 * Envia push para todas as inscrições ativas de um papel/usuário/farmácia.
 * Registra histórico e desativa inscrições expiradas.
 */
export async function sendPushToAudience(db, { audience, payload, notificationType = 'NOVA_ENTREGA', deliveryId = null }) {
  const cfg = await db.prepare('SELECT * FROM api_configurations WHERE id = 1').first();
  if (!cfg?.push_enabled) {
    return { ok: false, skipped: true, reason: 'push_disabled', sent: 0, failed: 0 };
  }
  if (!cfg?.vapid_public_key || !cfg?.vapid_private_key) {
    return { ok: false, skipped: true, reason: 'vapid_missing', sent: 0, failed: 0 };
  }

  const where = ["is_active = 1"];
  const params = [];
  if (audience?.role) {
    where.push('role = ?');
    params.push(audience.role);
  }
  if (audience?.userId) {
    where.push('user_id = ?');
    params.push(audience.userId);
  }
  if (audience?.pharmacyId) {
    where.push('pharmacy_id = ?');
    params.push(audience.pharmacyId);
  }

  const subs = await db
    .prepare(`SELECT * FROM push_subscriptions WHERE ${where.join(' AND ')}`)
    .bind(...params)
    .all();

  const list = subs.results || [];
  const vapid = {
    public_key: cfg.vapid_public_key,
    private_key: cfg.vapid_private_key,
    subject: cfg.vapid_subject
  };

  let sent = 0;
  let failed = 0;
  const errors = [];

  for (const sub of list) {
    const result = await sendWebPush(sub, payload, vapid);
    if (result.ok) {
      sent++;
      await db
        .prepare(
          `UPDATE push_subscriptions
           SET failure_count = 0, last_error = '', last_success_at = datetime('now'), updated_at = datetime('now')
           WHERE id = ?`
        )
        .bind(sub.id)
        .run();
    } else {
      failed++;
      errors.push({status:result.status||0,expired:!!result.expired,error:String(result.error||'').slice(0,300)});
      await db
        .prepare(
          `UPDATE push_subscriptions
           SET failure_count = failure_count + 1, last_error = ?, is_active = ?, updated_at = datetime('now')
           WHERE id = ?`
        )
        .bind(String(result.error || '').slice(0, 300), result.expired ? 0 : 1, sub.id)
        .run();
    }

    await db
      .prepare(
        `INSERT INTO push_delivery_logs
         (subscription_id, user_id, notification_type, delivery_id, title, body, status, http_status, error_message)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        sub.id,
        sub.user_id,
        notificationType,
        deliveryId,
        String(payload?.title || ''),
        String(payload?.body || ''),
        result.ok ? 'SENT' : result.expired ? 'EXPIRED' : 'FAILED',
        result.status || null,
        String(result.error || '').slice(0, 300)
      )
      .run();
  }

  return { ok: sent > 0, sent, failed, total_subscriptions: list.length, errors };
}
