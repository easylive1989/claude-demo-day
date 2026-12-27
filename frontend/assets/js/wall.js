import './connection.js';
import { apiGet } from './api.js';
import { h, categoryOf, toast, formatDeadline } from './ui.js';
import { currentVotes, getVoterEmail } from './voter.js';
import { votes, flushPending, syncFromServer } from './votesync.js';

const READ_TIMEOUT = 20000;
const list = document.getElementById('works');
const loader = document.getElementById('loader');
const loading = document.getElementById('loading');
const filters = document.getElementById('filters');

let works = []; // null 代表作品牆還沒公開
let lineup = []; // 未公開時的投稿名單，只有名稱、作者、類型
let pending = []; // 公開後還在審核的，欄位同上
let state = null;

function statusText(s) {
  if (!works) return ['作品牆尚未公開', ''];
  if (s.voting_open) return ['投票進行中', 'is-live'];
  if (s.voting_ended) return ['投票已結束', 'is-off'];
  return [s.voting_opens_at ? `投票 ${formatDeadline(s.voting_opens_at)}開放` : '投票尚未開放', ''];
}

function renderStatus() {
  if (!state) return;
  const pill = document.getElementById('voting-pill');
  const [text, cls] = statusText(state);
  pill.textContent = text;
  pill.className = `pill ${cls}`;
  const { remaining } = currentVotes(state.votes_per_voter);
  document.getElementById('my-votes').textContent = !works || !state.voting_open ? ''
    : getVoterEmail() ? `你還有 ${remaining} 票` : `每人 ${state.votes_per_voter} 票`;
  document.getElementById('submit-link').hidden = !state.submission_open;
}

/** 未公開與公開後用同一個版面；未公開時作品不能點，右邊標「尚未公開」。 */
function renderWorks() {
  const open = Boolean(works);
  const all = open ? [...works, ...pending] : lineup; // 審核中的排最後
  document.getElementById('lede').hidden = false;
  document.getElementById('status-line').hidden = false;
  document.getElementById('lede').textContent = open
    ? `點開作品就能試玩，喜歡就用報名的 Email 投一票。每人 ${state.votes_per_voter} 票，${state.allow_repeat ? '同一件作品可以重複投' : '同一件作品只能投一次'}。`
    : `投稿成功的作品會先列在這裡。${state.wall_opens_at ? `${formatDeadline(state.wall_opens_at)}作品牆公開後` : '作品牆公開後'}，點開就能試玩和投票。`;
  filters.hidden = false;
  list.setAttribute('aria-label', open ? '作品列表' : '已投稿的作品');

  const filter = filters.querySelector('input:checked').value;
  const shown = all.filter((w) => !filter || w.category === filter);
  document.getElementById('count').textContent = filter
    ? `此分類 ${shown.length} 件／全部 ${all.length} 件`
    : `共 ${all.length} 件作品${pending.length ? `，${pending.length} 件審核中` : ''}`;

  if (!all.length) {
    list.replaceChildren(h('li', { class: 'empty' }, state.submission_open
      ? ['還沒有作品。第一個投稿的人會出現在這裡，', h('a', { href: 'submit.html' }, '來投稿吧'), '。']
      : '還沒有作品。'));
    return;
  }
  if (!shown.length) {
    list.replaceChildren(h('li', { class: 'empty' }, '這個類型還沒有作品。'));
    return;
  }

  const mine = currentVotes();
  const voted = new Set(mine.voted);
  const sending = new Set(mine.pending.map((p) => p.work_id));
  const badgeOf = (w) => {
    if (!open) return h('span', { class: 'work-badge is-closed' }, '尚未公開');
    if (!w.work_id) return h('span', { class: 'work-badge is-closed' }, '審核中');
    if (sending.has(w.work_id)) return h('span', { class: 'work-badge' }, '送出中');
    if (voted.has(w.work_id)) return h('span', { class: 'work-badge is-voted' }, '已投');
    if (w.demo_table) return h('span', { class: 'work-badge' }, `Demo 桌 ${w.demo_table}`);
    if (w.is_sample) return h('span', { class: 'work-badge' }, '範例');
    return h('span');
  };
  list.replaceChildren(...shown.map((w) => {
    const cat = categoryOf(w.category);
    return h('li', { class: 'work-row' },
      h(w.work_id ? 'a' : 'div', w.work_id ? { href: `work.html?id=${encodeURIComponent(w.work_id)}` } : {},
        h('span', { class: 'spark', style: `--spark: ${cat.color}`, 'aria-hidden': 'true' }),
        h('span', { class: 'work-title' }, w.title),
        badgeOf(w),
        h('span', { class: 'work-meta' }, `${w.author_name}・${cat.label}`)));
  }));
}

async function refresh() {
  try {
    const [wall, nextState] = await Promise.all(['wall', 'state'].map((action) => apiGet(action, {}, { timeout: READ_TIMEOUT })));
    works = wall.open ? wall.works : null;
    lineup = wall.lineup || [];
    pending = wall.pending || [];
    state = nextState;
    loader.hidden = true;
    renderStatus();
    renderWorks();
  } catch (err) {
    // 平常只看 Clawd 搬煙火；連不上時才補一行原因
    loading.textContent = `${err.message}（會自動重試）`;
    loading.hidden = false;
  }
}

filters.addEventListener('change', renderWorks);
refresh();
// 上次沒送完的票，打開作品牆時補送
votes.addEventListener('change', () => { if (state) { renderStatus(); renderWorks(); } });
votes.addEventListener('failed', ({ detail }) => {
  toast(`「${detail.item.title || '一件作品'}」的票沒有投出去：${detail.error.message}`, 'error');
});
syncFromServer().then(flushPending);
setInterval(() => { if (!document.hidden) refresh(); }, 30000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
addEventListener('online', refresh);
