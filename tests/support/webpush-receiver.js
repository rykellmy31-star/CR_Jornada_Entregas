// =============================================================================
// RECEPTOR DE TESTE DO PROTOCOLO WEB PUSH (RFC 8291)
// -----------------------------------------------------------------------------
// Gera um par de chaves de "dispositivo" e decifra o corpo aes128gcm recebido.
// Isso prova que a criptografia implementada no servidor é padrão e decifrável
// por um cliente real — o endpoint HTTP é local (simulado), a criptografia é real.
// =============================================================================

function b64url(buffer) {
  return Buffer.from(buffer).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromB64url(str) {
  const pad = '='.repeat((4 - (str.length % 4)) % 4);
  return Buffer.from(String(str).replace(/-/g, '+').replace(/_/g, '/') + pad, 'base64');
}

export async function createTestDeviceKeys() {
  const keyPair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
    'deriveBits'
  ]);
  const publicJwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey);
  const x = fromB64url(publicJwk.x);
  const y = fromB64url(publicJwk.y);
  const publicRaw = Buffer.concat([Buffer.from([0x04]), x, y]);
  const authSecret = crypto.getRandomValues(new Uint8Array(16));

  return {
    keyPair,
    publicRaw,
    p256dh: b64url(publicRaw),
    auth: b64url(Buffer.from(authSecret)),
    subscription: {
      endpoint: 'http://placeholder/push',
      keys: { p256dh: b64url(publicRaw), auth: b64url(Buffer.from(authSecret)) }
    }
  };
}

async function hmac(keyBytes, data) {
  const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign'
  ]);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, data));
}

async function hkdf(salt, ikm, info, length) {
  const prk = await hmac(salt, ikm);
  const out = new Uint8Array(0);
  let block = new Uint8Array(0);
  let counter = 1;
  const acc = [];
  let total = 0;
  while (total < length) {
    block = await hmac(prk, Buffer.concat([Buffer.from(block), Buffer.from(info), Buffer.from([counter])]));
    acc.push(block);
    total += block.length;
    counter++;
  }
  return Buffer.concat(acc.map(Buffer.from)).subarray(0, length);
}

/** Decifra o corpo recebido e devolve o JSON original. */
export async function decryptPushBody(body, deviceKeys) {
  const buf = Buffer.from(body);
  const salt = buf.subarray(0, 16);
  const recordSize = buf.readUInt32BE(16);
  const idLen = buf.readUInt8(20);
  const senderPublic = buf.subarray(21, 21 + idLen);
  const ciphertext = buf.subarray(21 + idLen);

  const senderKey = await crypto.subtle.importKey(
    'raw',
    senderPublic,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );
  const shared = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: senderKey }, deviceKeys.keyPair.privateKey, 256)
  );

  const keyInfo = Buffer.concat([
    Buffer.from('WebPush: info\u0000', 'utf8'),
    Buffer.from(deviceKeys.publicRaw),
    Buffer.from(senderPublic)
  ]);

  const ikm = await hmac(fromB64url(deviceKeys.auth), shared);
  const prkKey = await hkdf(fromB64url(deviceKeys.auth), shared, keyInfo, 32);
  const prk = await hmac(salt, prkKey);
  const cek = await hkdf(salt, prkKey, Buffer.from('Content-Encoding: aes128gcm\u0000'), 16);
  const nonce = await hkdf(salt, prkKey, Buffer.from('Content-Encoding: nonce\u0000'), 12);

  const aesKey = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['decrypt']);
  const plaintext = Buffer.from(
    await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, aesKey, ciphertext)
  );

  return {
    json: JSON.parse(plaintext.subarray(0, plaintext.length - 1).toString('utf8')),
    recordSize,
    paddingByte: plaintext[plaintext.length - 1],
    prk,
    ikm
  };
}
