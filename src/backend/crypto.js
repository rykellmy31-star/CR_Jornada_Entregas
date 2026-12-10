// =============================================================================
// CR JORNADA ENTREGAS — SEGURANÇA E CRIPTOGRAFIA (Web Crypto / Node Crypto)
// Compatível com Cloudflare Workers e Node.js >= 20
// =============================================================================

const cryptoObj = globalThis.crypto;

function bytesToHex(bytes) {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex) {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.substr(i * 2, 2), 16);
  }
  return bytes;
}

export function generateSalt(length = 16) {
  const bytes = new Uint8Array(length);
  cryptoObj.getRandomValues(bytes);
  return bytesToHex(bytes);
}

export function generateSessionToken() {
  const bytes = new Uint8Array(32);
  cryptoObj.getRandomValues(bytes);
  return 'crj_' + bytesToHex(bytes);
}

export async function hashPassword(password, saltHex) {
  const encoder = new TextEncoder();
  const saltBytes = hexToBytes(saltHex);
  const keyMaterial = await cryptoObj.subtle.importKey(
    'raw',
    encoder.encode(String(password)),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const derivedBits = await cryptoObj.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBytes,
      iterations: 100000,
      hash: 'SHA-256'
    },
    keyMaterial,
    256
  );
  return bytesToHex(new Uint8Array(derivedBits));
}

export async function verifyPassword(password, saltHex, expectedHashHex) {
  if (!password || !saltHex || !expectedHashHex) return false;
  const computed = await hashPassword(password, saltHex);
  if (computed.length !== expectedHashHex.length) return false;
  // Comparação em tempo constante
  let diff = 0;
  for (let i = 0; i < computed.length; i++) {
    diff |= computed.charCodeAt(i) ^ expectedHashHex.charCodeAt(i);
  }
  return diff === 0;
}
