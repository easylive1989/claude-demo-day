import './connection.js';
import { apiGet } from './api.js';
import { h, categoryOf, toast } from './ui.js';
import { currentVotes, getVoterEmail } from './voter.js';
import { mountTeaser } from './teaser.js';
import { votes, flushPending, syncFromServer } from './votesync.js';

const READ_TIMEOUT = 20000;
const list = document.getElementById('works');
const loader = document.getElementById('loader');
const loading = document.getElementById('loading');
const filters = document.getElementById('filters');

let works = []; // null 代表作品牆還沒公開
let lineup = []; // 未公開時的投稿名單，只有名稱、作者、類型
let state = null;
let teaser = null;

function votingText(s) {
  if (s.voting_open) return ['投票進行中', 'is-live'];
  if (s.voting_ended) return ['投票已結束', 'is-off'];
  return ['投票 20:00 開放', ''];
}

function renderStatus() {
  if (!state) return;
  const pill = document.getElementById('voting-pill');
  const [text, cls] = votingText(state);
  pill.textContent = text;
  pill.className = `pill ${cls}`;
  const { remaining } = currentVotes(state.votes_per_voter);
  document.getElementById('my-votes').textContent = !state.voting_open ? ''
    : getVoterEmail() ? `你還有 ${remaining} 票` : `每人 ${state.votes_per_voter} 票`;
  document.getElementById('submit-link').hidden = !state.submission_open;
}

/** 未公開時改放插圖；每 30 秒會重新整理，所以只掛載一次。 */
function renderTeaser(closed) {
  document.getElementById('teaser').hidden = !closed;
  document.getElementById('status-line').hidden = closed;
  if (closed) {
    document.getElementById('teaser-h').textContent = lineup.length ? `已收到 ${lineup.length} 件作品` : '作品牆還沒公開';
    document.getElementById('teaser-note').textContent = lineup.length
      ? '都在發射筒裡等著升空。作品牆公開後，就能在這一頁試玩和投票。'
      : '投稿成功的作品會先列在這裡，公開後就能試玩和投票。';
    if (!teaser) teaser = mountTeaser(document.getElementById('teaser-scene'));
  } else if (teaser) {
    teaser.destroy();
    teaser = null;
  }
}

/** 未公開時的投稿名單：不能點，公開後才打得開。 */
function renderLineup() {
  list.setAttribute('aria-label', '已投稿的作品');
  list.replaceChildren(...lineup.map((w) => {
    const cat = categoryOf(w.category);
    return h('li', { class: 'work-row' }, h('div', {},
      h('span', { class: 'spark', style: `--spark: ${cat.color}`, 'aria-hidden': 'true' }),
      h('span', { class: 'work-title' }, w.title),
      h('span', { class: 'work-meta' }, `${w.author_name}・${cat.label}`)));
  }));
}

function renderWorks() {
  document.getElementById('lede').hidden = !works;
  filters.hidden = !works;
  renderTeaser(!works);
  if (!works) { renderLineup(); return; }
  list.setAttribute('aria-label', '作品列表');
  const filter = filters.querySelector('input:checked').value;
  const mine = currentVotes();
  const voted = new Set(mine.voted);
  const sending = new Set(mine.pending.map((p) => p.work_id));
  const shown = works.filter((w) => !filter || w.category === filter);
  document.getElementById('count').textContent = filter
    ? `此分類 ${shown.length} 件／全部 ${works.length} 件`
    : `共 ${works.length} 件作品`;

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
    if (sending.has(w.work_id)) badge = h('span', { class: 'work-badge' }, '送出中');
    else if (voted.has(w.work_id)) badge = h('span', { class: 'work-badge is-voted' }, '已投');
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

async function refresh() {
  try {
    const [wall, nextState] = await Promise.all(['wall', 'state'].map((action) => apiGet(action, {}, { timeout: READ_TIMEOUT })));
    works = wall.open ? wall.works : null;
    lineup = wall.lineup || [];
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
