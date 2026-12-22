import { apiGet } from './api.js';
import { h, categoryOf, toast } from './ui.js';
import { currentVotes } from './voter.js';
import { votes, flushPending, syncFromServer } from './votesync.js';

const list = document.getElementById('works');
const loading = document.getElementById('loading');
const filters = document.getElementById('filters');

let works = []; // null 代表作品牆還沒公開
let state = null;

function votingText(s) {
  if (s.reveal_triggered) return ['結果已揭曉', 'is-off'];
  if (s.voting_open) return ['投票進行中', 'is-live'];
  return ['投票 20:00 開放', ''];
}

function renderStatus() {
  if (!state) return;
  const pill = document.getElementById('voting-pill');
  const [text, cls] = votingText(state);
  pill.textContent = text;
  pill.className = `pill ${cls}`;
  const { remaining } = currentVotes(state.votes_per_voter);
  document.getElementById('my-votes').textContent = state.voting_open ? `你還有 ${remaining} 票` : '';
  document.getElementById('submit-link').hidden = !state.submission_open;
}

function renderClosed() {
  document.getElementById('count').textContent = '';
  list.replaceChildren(h('li', { class: 'empty' },
    '作品牆還沒公開，公開後所有作品會列在這裡。',
    ...(state.submission_open ? ['想參加的話，', h('a', { href: 'submit.html' }, '現在就能投稿'), '。'] : [])));
}

function renderWorks() {
  document.getElementById('lede').hidden = !works;
  filters.hidden = !works;
  if (!works) { renderClosed(); return; }
  const filter = filters.querySelector('input:checked').value;
  const voted = new Set(currentVotes().voted);
  const shown = works.filter((w) => !filter || w.category === filter);
  document.getElementById('count').textContent = `共 ${works.length} 件作品`;

  if (!works.length) {
    list.replaceChildren(h('li', { class: 'empty' },
      '還沒有作品。第一個投稿的人會出現在這裡，',
      h('a', { href: 'submit.html' }, '來投稿吧'), '。'));
    return;
  }
  if (!shown.length) {
    list.replaceChildren(h('li', { class: 'empty' }, '這個類型還沒有作品。'));
    return;
  }
  list.replaceChildren(...shown.map((w) => {
    const cat = categoryOf(w.category);
    let badge = null;
    if (voted.has(w.work_id)) badge = h('span', { class: 'work-badge is-voted' }, '已投');
    else if (w.demo_table) badge = h('span', { class: 'work-badge' }, `Demo 桌 ${w.demo_table}`);
    else if (w.is_sample) badge = h('span', { class: 'work-badge' }, '範例');
    return h('li', { class: 'work-row' },
      h('a', { href: `work.html?id=${encodeURIComponent(w.work_id)}` },
        h('span', { class: 'spark', style: `--spark: ${cat.color}`, 'aria-hidden': 'true' }),
        h('span', { class: 'work-title' }, w.title),
        badge || h('span'),
        h('span', { class: 'work-meta' }, `${w.author_name}・${cat.label}`)));
  }));
}

async function fetchWorks() {
  try {
    return await apiGet('works');
  } catch (err) {
    if (err.code === 'WALL_CLOSED') return null;
    throw err;
  }
}

async function refresh() {
  try {
    const [nextWorks, nextState] = await Promise.all([fetchWorks(), apiGet('state')]);
    works = nextWorks;
    state = nextState;
    loading.hidden = true;
    renderStatus();
    renderWorks();
  } catch (err) {
    loading.textContent = `${err.message}（會自動重試）`;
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
