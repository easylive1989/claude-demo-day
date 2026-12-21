// 免登入投票：每台裝置一個隨機識別碼，存在 localStorage。
const KEY = 'demoday.voter_id';
const VOTED_KEY = 'demoday.voted';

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

/** 本機記住已投的作品，讓頁面不用等後端就能先顯示狀態。 */
export function getLocalVotes() {
  try {
    const v = JSON.parse(localStorage.getItem(VOTED_KEY) || 'null');
    return v && Array.isArray(v.voted) ? v : null;
  } catch {
    return null;
  }
}

export function setLocalVotes(data) {
  localStorage.setItem(VOTED_KEY, JSON.stringify({ voted: data.voted, remaining: data.remaining }));
}
