// 投票以 Luma 報名的 Email 認人，換手機或瀏覽器都是同樣的票數。這裡記住這台裝置用的 Email。
const EMAIL_KEY = 'demoday.voter_email';
const VOTED_KEY = 'demoday.voted';
const PENDING_KEY = 'demoday.pending';
localStorage.removeItem('demoday.voter_id'); // 舊版的裝置識別碼，已經不用

/** 這台裝置投票用的 Email；還沒輸入過是空字串。 */
export const getVoterEmail = () => localStorage.getItem(EMAIL_KEY) || '';
export const setVoterEmail = (email) => localStorage.setItem(EMAIL_KEY, email);

function randomHex() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** 目前這個 Email 後端最後一次確認的投票：{ voted, vote_ids, remaining }。 */
export function getLocalVotes() {
  try {
    const v = JSON.parse(localStorage.getItem(VOTED_KEY) || 'null');
    if (!v || !Array.isArray(v.voted) || v.email !== getVoterEmail()) return null;
    return { voted: v.voted, vote_ids: Array.isArray(v.vote_ids) ? v.vote_ids : [], remaining: v.remaining };
  } catch {
    return null;
  }
}

export function setLocalVotes(data) {
  localStorage.setItem(VOTED_KEY, JSON.stringify({
    email: getVoterEmail(), voted: data.voted, vote_ids: data.vote_ids || [], remaining: data.remaining,
  }));
}

// ---------- 送出中的票 ----------
// 按下投票就先記在這裡，畫面立刻當成已投；後端確認後才移除。
// 存在 localStorage，關掉頁面也不會遺失，下次打開網站會自動補送。

export function newVoteId() {
  return `c_${randomHex()}`;
}

export function getPending() {
  try {
    const list = JSON.parse(localStorage.getItem(PENDING_KEY) || '[]');
    return Array.isArray(list) ? list.filter((p) => p && p.vote_id && p.work_id && p.email) : [];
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
  const email = getVoterEmail();
  const pending = getPending().filter((p) => p.email === email && !confirmed.has(p.vote_id));
  const voted = [...server.voted, ...pending.map((p) => p.work_id)];
  const total = perVoter ?? (server.remaining == null ? null : server.remaining + server.voted.length);
  return {
    voted,
    pending,
    remaining: total == null ? null : Math.max(0, total - voted.length),
  };
}
