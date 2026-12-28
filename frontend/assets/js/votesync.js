// 在背景把「送出中的票」送到後端，並在成功或失敗時通知頁面更新。
// 頁面用 votes.addEventListener('change' | 'sent' | 'failed', ...) 接收通知。
import { apiPost } from './api.js';
import { getVoterEmail, setVoterEmail, getPending, removePending, setLocalVotes } from './voter.js';

export const votes = new EventTarget();

// 暫時性的錯誤：票留在佇列裡稍後再送
const TRANSIENT = new Set(['NETWORK', 'BUSY']);
// 雖然回錯誤，但這件作品其實已經投到了
const ALREADY_COUNTED = new Set(['ALREADY_VOTED']);
const VOTE_TIMEOUT = 20000; // 網路卡住時不要一直等；重送帶同一個 vote_id，不會重複計票
const RETRY_DELAYS = [4000, 10000, 20000, 30000];

const inflight = new Map();
let retryTimer = null;
let retryCount = 0;

function emit(type, detail) {
  votes.dispatchEvent(new CustomEvent(type, { detail }));
}

/** 用後端的投票紀錄校正本機：已經寫入的送出中票就移除。途中換了 Email，就不要蓋掉新的紀錄。 */
function reconcile(server, email) {
  if (email === getVoterEmail()) setLocalVotes(server);
  const landed = new Set(server.vote_ids || []);
  getPending().forEach((p) => { if (landed.has(p.vote_id)) removePending(p.vote_id); });
  emit('change');
}

const fetchVotes = (email) => apiPost({ action: 'myvotes', email }, { retries: 1, timeout: 20000 });

/** 確認 Email 有報名並取回已投的票，成功才記住；不能用時丟出錯誤。 */
export async function signIn(email) {
  const server = await fetchVotes(email);
  setVoterEmail(email);
  reconcile(server, email);
}

export async function syncFromServer() {
  const email = getVoterEmail();
  if (!email) return;
  try {
    reconcile(await fetchVotes(email), email);
  } catch { /* 沿用本機紀錄 */ }
}

function send(item) {
  if (inflight.has(item.vote_id)) return inflight.get(item.vote_id);
  const task = apiPost(
    { action: 'vote', work_id: item.work_id, email: item.email, vote_id: item.vote_id },
    { retries: 2, keepalive: true, timeout: VOTE_TIMEOUT },
  ).then((result) => {
    removePending(item.vote_id);
    reconcile(result, item.email);
    emit('sent', { item });
    return 'ok';
  }, async (err) => {
    if (TRANSIENT.has(err.code)) return 'retry';
    removePending(item.vote_id);
    if (!ALREADY_COUNTED.has(err.code)) emit('failed', { item, error: err });
    await syncFromServer();
    return 'failed';
  }).finally(() => inflight.delete(item.vote_id));
  inflight.set(item.vote_id, task);
  return task;
}

/** 送出所有送出中的票；有暫時性失敗就排程稍後再試。 */
export async function flushPending() {
  const list = getPending();
  if (!list.length) { retryCount = 0; return; }
  const results = await Promise.all(list.map(send));
  emit('change');
  clearTimeout(retryTimer);
  if (results.includes('retry')) {
    // 加上隨機，大家才不會同時重送
    retryTimer = setTimeout(flushPending, RETRY_DELAYS[Math.min(retryCount++, RETRY_DELAYS.length - 1)] * (0.5 + Math.random()));
  } else {
    retryCount = 0;
  }
}

// 恢復網路或回到頁面時馬上補送
addEventListener('online', () => flushPending());
document.addEventListener('visibilitychange', () => { if (!document.hidden) flushPending(); });
