// 免登入投票：每台裝置一個隨機識別碼，存在 localStorage。
const KEY = 'demoday.voter_id';
const VOTED_KEY = 'demoday.voted';
const PENDING_KEY = 'demoday.pending';

export function getVoterId() {
  let id = localStorage.getItem(KEY);
  if (!id || !/^[A-Za-z0-9-]{8,64}$/.test(id)) {
    id = crypto.randomUUID ? crypto.randomUUID() : fallbackId();
    localStorage.setItem(KEY, id);
  }
  return id;
}

function fallbackId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** 後端最後一次確認的投票：{ voted, vote_ids, remaining }。 */
export function getLocalVotes() {
  try {
    const v = JSON.parse(localStorage.getItem(VOTED_KEY) || 'null');
    if (!v || !Array.isArray(v.voted)) return null;
    return { voted: v.voted, vote_ids: Array.isArray(v.vote_ids) ? v.vote_ids : [], remaining: v.remaining };
  } catch {
    return null;
  }
}

export function setLocalVotes(data) {
  localStorage.setItem(VOTED_KEY, JSON.stringify({
    voted: data.voted, vote_ids: data.vote_ids || [], remaining: data.remaining,
  }));
}

// ---------- 送出中的票 ----------
// 按下投票就先記在這裡，畫面立刻當成已投；後端確認後才移除。
// 存在 localStorage，關掉頁面也不會遺失，下次打開網站會自動補送。

export function newVoteId() {
  const id = crypto.randomUUID ? crypto.randomUUID().replace(/-/g, '') : fallbackId();
  return `c_${id}`;
}

export function getPending() {
  try {
    const list = JSON.parse(localStorage.getItem(PENDING_KEY) || '[]');
    return Array.isArray(list) ? list.filter((p) => p && p.vote_id && p.work_id) : [];
  } catch {
    return [];
  }
}

function savePending(list) {
  if (list.length) localStorage.setItem(PENDING_KEY, JSON.stringify(list));
  else localStorage.removeItem(PENDING_KEY);
}

export function addPending(item) {
  savePending([...getPending().filter((p) => p.vote_id !== item.vote_id), item]);
}

export function removePending(voteId) {
  savePending(getPending().filter((p) => p.vote_id !== voteId));
}

/**
 * 畫面上顯示的投票 = 後端確認的 + 還在送出中的。
 * perVoter 是每人票數；不知道時從後端紀錄推算。
 */
export function currentVotes(perVoter) {
  const server = getLocalVotes() || { voted: [], vote_ids: [], remaining: null };
  const confirmed = new Set(server.vote_ids);
  const pending = getPending().filter((p) => !confirmed.has(p.vote_id));
  const voted = [...server.voted, ...pending.map((p) => p.work_id)];
  const total = perVoter ?? (server.remaining == null ? null : server.remaining + server.voted.length);
  return {
    voted,
    pending,
    remaining: total == null ? null : Math.max(0, total - voted.length),
  };
}
