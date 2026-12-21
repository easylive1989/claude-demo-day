import { apiGet, apiPost } from './api.js';
import { h, categoryOf, toast, prefersReducedMotion } from './ui.js';
import { getVoterId, getLocalVotes, setLocalVotes } from './voter.js';

const workId = new URLSearchParams(location.search).get('id') || '';
const voterId = getVoterId();
const loading = document.getElementById('loading');
const voteBtn = document.getElementById('vote-btn');
const note = document.getElementById('vote-note');
const shells = document.getElementById('shells');

let work = null;
let state = null;
let mine = getLocalVotes() || { voted: [], remaining: null };
let busy = false;

function renderWork() {
  const cat = categoryOf(work.category);
  document.title = `${work.title}｜年終 Demo Day`;
  document.getElementById('category').style.setProperty('--spark', cat.color);
  document.getElementById('category-label').textContent = cat.label;
  document.getElementById('title').textContent = work.title;
  document.getElementById('author').textContent = work.author_name;
  if (work.demo_table) {
    document.getElementById('table').textContent = work.demo_table;
    document.getElementById('table-wrap').hidden = false;
  }
  document.getElementById('frame').src = work.link_url;
  document.getElementById('open-link').href = work.link_url;
  document.getElementById('work').hidden = false;
  loading.hidden = true;
}

function renderDock() {
  if (!work || !state) return;
  const dock = document.getElementById('dock');
  dock.hidden = false;

  const total = state.votes_per_voter;
  const remaining = mine.remaining ?? total;
  const spent = Math.max(0, total - remaining);
  if (shells.children.length !== total) {
    shells.replaceChildren(...Array.from({ length: total }, () => h('span', { class: 'shell' })));
  }
  [...shells.children].forEach((el, i) => el.classList.toggle('is-spent', i >= total - spent));

  const votedHere = mine.voted.includes(work.work_id);
  let label = '投這件一票';
  let disabled = false;
  let text = `你還有 ${remaining} 票`;

  if (work.is_sample) {
    label = '範例不參加投票'; disabled = true; text = '這是主辦方的範例作品';
  } else if (state.reveal_triggered) {
    label = '結果已揭曉'; disabled = true; text = '感謝參與，請看主螢幕';
  } else if (!state.voting_open) {
    label = '投票尚未開放'; disabled = true; text = '20:00 開放投票，先試玩吧';
  } else if (votedHere && !state.allow_repeat) {
    label = '已投這件'; disabled = true;
  } else if (remaining <= 0) {
    label = '票已用完'; disabled = true; text = `${total} 票都投完了，謝謝你`;
  }
  if (busy) { label = '投票中…'; disabled = true; }

  voteBtn.textContent = label;
  voteBtn.disabled = disabled;
  note.textContent = text;
}

async function syncMyVotes() {
  try {
    mine = await apiGet('myvotes', { voter_id: voterId });
    setLocalVotes(mine);
  } catch { /* 沿用本機紀錄 */ }
}

function celebrate(color) {
  if (prefersReducedMotion()) return;
  const live = [...shells.children].filter((el) => !el.classList.contains('is-spent'));
  const shell = live[live.length - 1];
  if (shell) {
    const clone = shell.cloneNode();
    const rect = shell.getBoundingClientRect();
    Object.assign(clone.style, { position: 'fixed', left: `${rect.left}px`, top: `${rect.top}px`, margin: 0, zIndex: 25 });
    clone.classList.add('is-launching');
    document.body.append(clone);
    setTimeout(() => clone.remove(), 750);
  }
  const rect = shell ? shell.getBoundingClientRect() : { left: innerWidth / 2, top: innerHeight };
  const burst = h('div', { class: 'burst' });
  Object.assign(burst.style, { left: `${rect.left + 7}px`, top: `${Math.max(80, rect.top - innerHeight * 0.48)}px` });
  const colors = [color, 'var(--sodium)', 'var(--ink)'];
  for (let i = 0; i < 28; i++) {
    const angle = (Math.PI * 2 * i) / 28;
    const dist = 60 + Math.random() * 50;
    const dot = h('i');
    dot.style.setProperty('--dx', `${Math.cos(angle) * dist}px`);
    dot.style.setProperty('--dy', `${Math.sin(angle) * dist}px`);
    dot.style.setProperty('--c', colors[i % 3]);
    dot.style.animationDelay = '0.62s';
    dot.style.opacity = '0';
    burst.append(dot);
  }
  document.body.append(burst);
  setTimeout(() => burst.remove(), 1700);
}

voteBtn.addEventListener('click', async () => {
  if (busy) return;
  busy = true;
  renderDock();
  try {
    const result = await apiPost({ action: 'vote', work_id: work.work_id, voter_id: voterId }, { retries: 1 });
    celebrate(categoryOf(work.category).color);
    mine = result;
    setLocalVotes(mine);
    toast(`投好了，還有 ${result.remaining} 票`);
  } catch (err) {
    if (['VOTING_CLOSED', 'NOT_FOUND'].includes(err.code)) state = await apiGet('state').catch(() => state);
    await syncMyVotes();
    toast(err.message, 'error');
  } finally {
    busy = false;
    renderDock();
  }
});

async function refreshState() {
  try {
    state = await apiGet('state');
    renderDock();
  } catch { /* 下次再試 */ }
}

async function init() {
  if (!workId) {
    loading.replaceChildren('網址缺少作品編號，', h('a', { href: './' }, '回作品牆'), '看看所有作品。');
    return;
  }
  try {
    [work, state] = await Promise.all([apiGet('work', { id: workId }), apiGet('state')]);
  } catch (err) {
    loading.replaceChildren(
      err.code === 'NOT_FOUND' ? '找不到這件作品，可能已經下架。' : err.message,
      ' ', h('a', { href: './' }, '回作品牆'));
    return;
  }
  renderWork();
  renderDock();
  await syncMyVotes();
  renderDock();
}

init();
// 等投票開放或揭曉時自動更新按鈕狀態
setInterval(() => { if (!document.hidden && work) refreshState(); }, 15000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && work) refreshState(); });
