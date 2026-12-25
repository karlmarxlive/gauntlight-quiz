// Shared by the static site and scripts/build-site.mjs.
// AES-256-GCM. Key = PBKDF2-SHA-256(UTF-8 token, salt, iterations).
// WebCrypto appends the 16-byte GCM tag to the ciphertext.
// Bundle JSON: { v, iter, salt, iv, ct } with salt/iv/ct in standard base64.
// Reward files are raw ciphertext; their IV lives only inside the decrypted bundle.

export const KDF_ITERATIONS = 100_000;

export function randomBytes(n) {
  const bytes = new Uint8Array(n);
  globalThis.crypto.getRandomValues(bytes);
  return bytes;
}

export function bytesToB64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function b64ToBytes(b64) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export async function sha256Hex(text) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function importAesKey(raw, usages) {
  return globalThis.crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, usages);
}

export async function deriveKey(token, salt, iterations = KDF_ITERATIONS) {
  const material = await globalThis.crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(token),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return globalThis.crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptBytes(key, plain) {
  const bytes = plain instanceof Uint8Array ? new Uint8Array(plain) : new Uint8Array(plain);
  const iv = randomBytes(12);
  const cipher = await globalThis.crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes);
  return { iv, ct: new Uint8Array(cipher) };
}

export async function decryptBytes(key, iv, ct) {
  const plain = await globalThis.crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: new Uint8Array(iv) },
    key,
    new Uint8Array(ct),
  );
  return new Uint8Array(plain);
}
