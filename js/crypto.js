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

// ---------------------------------------------------------------------------
// Крупные файлы (оригиналы PNG) шифруются кусками по CHUNK_SIZE байт открытого
// текста, чтобы их можно было расшифровывать потоком, не держа в памяти ни
// весь шифртекст, ни весь результат. Кусок i: AES-GCM, IV = baseIv, у которого
// последние 4 байта xor номер куска (big-endian), AAD = [последний ? 1 : 0, i (4 байта BE)].
// Флаг «последний» в AAD защищает от обрезки и перестановки кусков.
// Шифртекст = конкатенация кусков, каждый на 16 байт (GCM-тег) длиннее.

export const CHUNK_SIZE = 1024 * 1024;
const TAG = 16;

export function chunkCount(plainSize) {
  return Math.max(1, Math.ceil(plainSize / CHUNK_SIZE));
}

export function cipherSize(plainSize) {
  return plainSize + chunkCount(plainSize) * TAG;
}

function chunkParams(baseIv, index, last) {
  const iv = new Uint8Array(baseIv);
  const view = new DataView(iv.buffer);
  view.setUint32(8, (view.getUint32(8) ^ index) >>> 0);
  const aad = new Uint8Array(5);
  aad[0] = last ? 1 : 0;
  new DataView(aad.buffer).setUint32(1, index);
  return { iv, additionalData: aad };
}

export async function encryptChunked(key, plain) {
  const baseIv = randomBytes(12);
  const n = chunkCount(plain.byteLength);
  const out = new Uint8Array(cipherSize(plain.byteLength));
  let offset = 0;
  for (let i = 0; i < n; i += 1) {
    const part = plain.subarray(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE);
    const ct = new Uint8Array(await globalThis.crypto.subtle.encrypt(
      { name: 'AES-GCM', ...chunkParams(baseIv, i, i === n - 1) },
      key,
      part,
    ));
    out.set(ct, offset);
    offset += ct.byteLength;
  }
  return { iv: baseIv, ct: out };
}

export async function decryptChunk(key, baseIv, index, last, cipher) {
  const plain = await globalThis.crypto.subtle.decrypt(
    { name: 'AES-GCM', ...chunkParams(baseIv, index, last) },
    key,
    cipher,
  );
  return new Uint8Array(plain);
}

// Целиком из памяти (Node, проверки сборки).
export async function decryptChunked(key, baseIv, cipher, plainSize) {
  const n = chunkCount(plainSize);
  if (cipher.byteLength !== cipherSize(plainSize)) throw new Error('size');
  const out = new Uint8Array(plainSize);
  let from = 0;
  let to = 0;
  for (let i = 0; i < n; i += 1) {
    const len = Math.min(CHUNK_SIZE, plainSize - i * CHUNK_SIZE) + TAG;
    const part = await decryptChunk(key, baseIv, i, i === n - 1, cipher.subarray(from, from + len));
    out.set(part, to);
    from += len;
    to += part.byteLength;
  }
  return out;
}

// Потоком: читает Response.body, расшифровывает по куску, возвращает Blob.
// Живая память: один кусок шифртекста + накопленные куски Blob (их браузер
// может держать вне кучи JS).
export async function decryptStreamToBlob(key, baseIv, body, plainSize, mime, onProgress) {
  const n = chunkCount(plainSize);
  const parts = [];
  const reader = body.getReader();
  let pending = [];
  let pendingLen = 0;
  let received = 0;
  let index = 0;
  const wantLen = (i) => Math.min(CHUNK_SIZE, plainSize - i * CHUNK_SIZE) + TAG;

  async function drain(final) {
    while (index < n && pendingLen >= wantLen(index)) {
      const need = wantLen(index);
      const buf = new Uint8Array(need);
      let filled = 0;
      while (filled < need) {
        const head = pending[0];
        const take = Math.min(head.byteLength, need - filled);
        buf.set(head.subarray(0, take), filled);
        filled += take;
        if (take === head.byteLength) pending.shift();
        else pending[0] = head.subarray(take);
      }
      pendingLen -= need;
      // Сразу в Blob: так открытый кусок уходит из кучи JS в хранилище блобов.
      parts.push(new Blob([await decryptChunk(key, baseIv, index, index === n - 1, buf)]));
      index += 1;
      onProgress?.(received, index / n);
    }
    if (final && (index !== n || pendingLen !== 0)) throw new Error('truncated');
  }

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    pending.push(value);
    pendingLen += value.byteLength;
    received += value.byteLength;
    await drain(false);
    onProgress?.(received, index / n);
  }
  await drain(true);
  return new Blob(parts, { type: mime });
}
