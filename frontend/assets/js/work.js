import './emailhelp.js';
import './connection.js';
import { apiGet } from './api.js';
import { h, categoryOf, toast, prefersReducedMotion, isArtifact, clawdScene, formatDeadline } from './ui.js';
import { addPending, currentVotes, getPending, getVoterEmail, newVoteId } from './voter.js';
import { votes, flushPending, signIn, syncFromServer } from './votesync.js';

const READ_TIMEOUT = 20000;
const SLOW_VOTE = 10000; // 送出超過這麼久，就說明票已存好、會自動重送
const workId = new URLSearchParams(location.search).get('id') || '';
const loading = document.getElementById('loading');
const voteBtn = document.getElementById('vote-btn');
const note = document.getElementById('vote-note');
const shells = document.getElementById('shells');

let work = null;
let state = null;

function renderWork() {
  const cat = categoryOf(work.category);
  document.title = `${work.title}｜年終 Demo Day`;
  document.getElementById('category').style.setProperty('--spark', cat.color);
  document.getElementById('category-label').textContent = cat.label;
  document.getElementById('title').textContent = work.title;
  document.getElementById('play-title').textContent = work.title;
  document.getElementById('author').textContent = work.author_name;
  if (isArtifact(work.link_url)) showArtifact();
  else document.getElementById('frame').src = work.link_url;
  document.getElementById('open-link').href = work.link_url;
  document.getElementById('work').hidden = false;
  loading.hidden = true;
}

/** Claude Artifact 不能嵌入，整塊換成一張可以點的卡片，在新分頁打開。 */
function showArtifact() {
  preview.classList.add('is-artifact');
  preview.querySelector('.frame-wrap').replaceChildren(
    h('a', { class: 'artifact-card', href: work.link_url, target: '_blank', rel: 'noopener noreferrer' },
      clawdScene(),
      h('strong', {}, '這件作品是 Claude Artifact'),
      h('span', { class: 'btn' }, '開新分頁試玩'),
      h('small', {}, '玩完回到這一頁投票')));
}

function renderDock() {
  if (!work || !state) return;
  const dock = document.getElementById('dock');
  dock.hidden = false;

  const total = state.votes_per_voter;
  const mine = currentVotes(total);
  const remaining = mine.remaining;
  const spent = Math.max(0, total - remaining);
  if (shells.children.length !== total) {
    shells.replaceChildren(...Array.from({ length: total }, () => h('span', { class: 'shell' })));
  }
  [...shells.children].forEach((el, i) => {
    const sending = i >= total - spent && i < total - spent + mine.pending.length;
    el.classList.toggle('is-sending', sending);
    el.classList.toggle('is-spent', i >= total - spent && !sending);
  });

  const votedHere = mine.voted.includes(work.work_id);
  const sendingHere = mine.pending.some((p) => p.work_id === work.work_id);
  let label = '投這件一票';
  let disabled = false;
  const email = getVoterEmail();
  let text = email ? `你還有 ${remaining} 票` : `每人 ${total} 票，限報名者`;

  if (work.is_sample) {
    label = '範例不參加投票'; disabled = true; text = '這是主辦方的範例作品';
  } else if (state.voting_ended) {
    label = '投票已結束'; disabled = true; text = '感謝參與';
  } else if (!state.voting_open) {
    label = '投票尚未開放'; disabled = true; text = state.voting_opens_at ? `${formatDeadline(state.voting_opens_at)}開放，先試玩吧` : '先試玩吧';
  } else if (votedHere && !state.allow_repeat) {
    label = sendingHere ? '送出中…' : '已投這件'; disabled = true;
  } else if (remaining <= 0) {
    label = '票已用完'; disabled = true; text = `${total} 票都投完了，謝謝你`;
  }
  // 送出中的票還沒寫進後端，關掉頁面可能就不算了
  if (mine.pending.length) {
    text = mine.pending.some((p) => Date.now() - p.at > SLOW_VOTE)
      ? '網路有點慢，票已存在手機，會自動重送' : `${mine.pending.length} 票送出中，請先不要關掉頁面`;
  }

  const canVote = state.voting_open && !work.is_sample;
  document.getElementById('voter').hidden = !(email && canVote);
  document.getElementById('voter-email').textContent = email;

  voteBtn.textContent = label;
  voteBtn.disabled = disabled;
  voteBtn.classList.toggle('is-busy', label === '送出中…');
  note.textContent = text;
}

function celebrate(color) {
  if (prefersReducedMotion()) return;
  const shell = shells.querySelector('.is-spent'); // 剛確認送達的那一顆
  if (shell) {
    const clone = h('span', { class: 'shell' });
    const rect = shell.getBoundingClientRect();
    Object.assign(clone.style, { position: 'fixed', left: `${rect.left}px`, top: `${rect.top}px`, margin: 0, zIndex: 25 });
    clone.classList.add('is-launching');
    document.body.append(clone);
    setTimeout(() => clone.remove(), 750);
  }
  const rect = shell ? shell.getBoundingClientRect() : { left: innerWidth / 2, top: innerHeight };
  const burst = h('div', { class: 'burst' });
  Object.assign(burst.style, { left: `${rect.left + 7}px`, top: `${Math.max(80, rect.top - innerHeight * 0.48)}px` });
  const colors = [color, 'var(--cactus)', 'var(--ink)'];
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

// 按下先存在手機並顯示「送出中」，背景送出與重送見 votesync.js；後端確認後才放煙火、說「投好了」
function castVote() {
  addPending({ vote_id: newVoteId(), email: getVoterEmail(), work_id: work.work_id, title: work.title, at: Date.now() });
  renderDock();
  setTimeout(renderDock, SLOW_VOTE + 100);
  flushPending();
}

voteBtn.addEventListener('click', () => {
  if (voteBtn.disabled || !work || !state) return;
  if (getVoterEmail()) castVote(); else askEmail(true);
});

// ---------- 投票用的 Email ----------

const emailDialog = document.getElementById('email-dialog');
const emailForm = document.getElementById('email-form');
const emailInput = document.getElementById('email');
const emailError = document.getElementById('email-error');
const emailOk = document.getElementById('email-ok');
let voteAfter = false; // 從投票按鈕來的，確認 Email 後直接投出這一票

function showEmailError(message) {
  emailError.textContent = message;
  emailInput.setAttribute('aria-invalid', String(Boolean(message)));
}

function askEmail(thenVote) {
  voteAfter = thenVote;
  emailOk.textContent = thenVote ? '確認並投票' : '確認';
  showEmailError('');
  // 投稿時填過的 Email 直接帶入
  let submitted = '';
  try { submitted = JSON.parse(localStorage.getItem('demoday.profile') || '{}').email || ''; } catch { /* ignore */ }
  emailInput.value = getVoterEmail() || submitted;
  emailDialog.showModal();
  emailInput.select();
}

emailInput.addEventListener('input', () => showEmailError(''));
document.getElementById('email-cancel').addEventListener('click', () => emailDialog.close());
document.getElementById('voter-change').addEventListener('click', () => askEmail(false));

emailForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (emailOk.disabled) return;
  const email = emailInput.value.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { showEmailError('Email 格式不正確'); return; }
  const label = emailOk.textContent;
  emailOk.disabled = true;
  emailInput.readOnly = true;
  emailOk.textContent = '確認中…';
  emailOk.classList.add('is-busy');
  try {
    await signIn(email);
  } catch (err) {
    showEmailError(err.message);
    return;
  } finally {
    emailOk.disabled = false;
    emailInput.readOnly = false;
    emailOk.textContent = label;
    emailOk.classList.remove('is-busy');
  }
  const cancelled = !emailDialog.open;
  emailDialog.close();
  renderDock();
  if (!voteAfter || cancelled) return;
  // 這個 Email 可能在別台裝置投過這件，或票已經用完
  if (voteBtn.disabled) toast(voteBtn.textContent === '已投這件' ? '這個 Email 已經投過這件作品了' : note.textContent);
  else castVote();
});

votes.addEventListener('change', () => renderDock());
votes.addEventListener('sent', ({ detail }) => {
  if (work && detail.item.work_id === work.work_id) celebrate(categoryOf(work.category).color);
  if (state && !getPending().length) toast(`投好了，還有 ${currentVotes(state.votes_per_voter).remaining} 票`);
});
votes.addEventListener('failed', async ({ detail }) => {
  const { item, error } = detail;
  renderDock();
  toast(`「${item.title || '這件作品'}」的票沒有投出去：${error.message}`, 'error');
  if (error.code === 'VOTING_CLOSED') await refreshState();
});

async function refreshState() {
  try {
    state = await apiGet('state', {}, { timeout: READ_TIMEOUT });
    renderDock();
  } catch { /* 下次再試 */ }
}

// ---------- 試玩（觸控裝置） ----------
// 只切換 class、不搬動 iframe，作品才不會重新載入；進入時多記一筆瀏覽紀錄，按返回鍵就能結束試玩。

const preview = document.getElementById('preview');
const playBtn = document.getElementById('play-btn');
const playExit = document.getElementById('play-exit');

function setPlaying(on) {
  if (preview.classList.contains('is-playing') === on) return;
  preview.classList.toggle('is-playing', on);
  document.body.classList.toggle('is-locked', on);
  (on ? playExit : playBtn).focus({ preventScroll: true });
}

playBtn.addEventListener('click', () => {
  history.pushState({ playing: true }, '');
  setPlaying(true);
});
playExit.addEventListener('click', () => {
  setPlaying(false);
  if (history.state?.playing) history.back();
});
window.addEventListener('popstate', () => setPlaying(Boolean(history.state?.playing)));
// 試玩中重新整理時，瀏覽紀錄還留著那一筆，先清掉
if (history.state?.playing) history.replaceState(null, '');

async function init() {
  if (!workId) {
    loading.replaceChildren('網址缺少作品編號，', h('a', { href: './' }, '回作品牆'), '看看所有作品。');
    return;
  }
  try {
    [work, state] = await Promise.all([apiGet('work', { id: workId }, { timeout: READ_TIMEOUT }), apiGet('state', {}, { timeout: READ_TIMEOUT })]);
  } catch (err) {
    loading.replaceChildren(
      err.code === 'NOT_FOUND' ? '找不到這件作品，可能已經下架。' : err.message,
      ' ', err.code === 'WORK_REJECTED' ? h('a', { href: 'submit.html' }, '重新投稿') : h('a', { href: './' }, '回作品牆'));
    return;
  }
  renderWork();
  renderDock();
  await syncFromServer();
  flushPending();
}

init();
// 等投票開放或結束時自動更新按鈕狀態
setInterval(() => { if (!document.hidden && work) refreshState(); }, 15000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && work) refreshState(); });
addEventListener('online', () => { if (work) refreshState(); });
