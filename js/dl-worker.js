// Скачивание и расшифровка оригинала PNG вне main thread.
// Получает { url, key, iv, size }, шлёт { type: 'progress' | 'done' | 'error' }.
import { decryptStreamToBlob } from './crypto.js?v=39a231e8';

self.onmessage = async ({ data }) => {
  try {
    const response = await fetch(data.url);
    if (!response.ok || !response.body) throw new Error('asset');
    let last = 0;
    const blob = await decryptStreamToBlob(data.key, data.iv, response.body, data.size, 'image/png', (bytes, ratio) => {
      const now = performance.now();
      if (now - last < 100 && ratio < 1) return;
      last = now;
      self.postMessage({ type: 'progress', bytes, ratio });
    });
    self.postMessage({ type: 'done', blob });
  } catch {
    self.postMessage({ type: 'error' });
  }
};
