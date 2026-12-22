import { API_URL } from './config.js';

export class ApiError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

async function request(url, init, { retries = 1, timeout = 0 } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, timeout ? { ...init, signal: AbortSignal.timeout(timeout) } : init);
      if (!res.ok) throw new ApiError('NETWORK', `連線失敗（HTTP ${res.status}）`);
      const json = await res.json();
      if (json.ok) return json.data;
      // 鎖等太久時再試一次，其他錯誤直接回報
      if (json.error === 'BUSY' && attempt < retries) {
        await new Promise((r) => setTimeout(r, 800 + Math.random() * 1200));
        continue;
      }
      throw new ApiError(json.error, json.message);
    } catch (err) {
      lastErr = err instanceof ApiError ? err : new ApiError('NETWORK', '連線失敗，請檢查網路後再試一次');
      if (lastErr.code !== 'NETWORK' && lastErr.code !== 'BUSY') throw lastErr;
      if (attempt < retries) await new Promise((r) => setTimeout(r, 1000));
    }
  }
  throw lastErr;
}

export function apiGet(action, params = {}) {
  const qs = new URLSearchParams({ action, ...params, _: Date.now() });
  return request(`${API_URL}?${qs}`, { method: 'GET' }, { retries: 2 });
}

/**
 * Apps Script 不支援 CORS preflight，所以用 text/plain 送 JSON。
 * 寫入動作預設不自動重送，避免重複寫入（投票有 vote_id，可以安全重送）。
 * keepalive：離開頁面後瀏覽器仍會把請求送完。
 * timeout：超過幾毫秒沒有回應就當成連線失敗（後端可能仍在處理）。
 */
export function apiPost(body, { retries = 0, keepalive = false, timeout = 0 } = {}) {
  return request(API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(body),
    keepalive,
  }, { retries, timeout });
}
