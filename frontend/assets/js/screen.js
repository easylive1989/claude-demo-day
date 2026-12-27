import { apiGet } from './api.js';
import { SITE_BASE, workUrl } from './config.js';
import { h, categoryOf, qrSvg, isArtifact, clawdScene, formatDeadline } from './ui.js';
import { mountDisplayPicker, enterFullscreen } from './displays.js';
import { FireworksStage, ClapDetector } from './fireworks.js';

const params = new URLSearchParams(location.search);
const WORK_SECONDS = Number(params.get('d')) || 15; // 每件作品顯示秒數（暫定 15 秒）
const INTERLUDE_SECONDS = Number(params.get('fw')) || 25; // 每輪之後的拍手煙火秒數
const POLL_MS = 4000;
const CACHE_KEY = 'demoday.screen.works';

const $ = (id) => document.getElementById(id);
const body = document.body;
const stage = new FireworksStage($('fireworks'));

let works = loadCachedWorks();
let idx = -1;
let paused = false;
let timer = null;
let state = null;
let offline = false;
let micReady = false;

// ---------- 資料 ----------

function loadCachedWorks() {
  try { return JSON.parse(localStorage.getItem(CACHE_KEY) || '[]'); } catch { return []; }
}

async function refreshWorks() {
  try {
    works = await apiGet('works');
    localStorage.setItem(CACHE_KEY, JSON.stringify(works));
    offline = false;
  } catch (err) {
    if (err.code === 'WALL_CLOSED') {
      works = []; // 作品牆未公開，主螢幕也不播作品
      localStorage.removeItem(CACHE_KEY);
      offline = false;
    } else {
      offline = true; // 斷線時沿用快取繼續輪播
    }
  }
  renderChip();
}

async function pollState() {
  try {
    state = await apiGet('state');
    offline = false;
  } catch {
    offline = true;
  }
  renderChip();
}

function renderChip() {
  let text = '';
  if (offline) text = '連線中斷，使用暫存作品繼續輪播';
  else if (paused && body.dataset.mode === 'rotation') text = '已暫停（按 P 繼續）';
  else if (state?.voting_open) text = `投票進行中，每人 ${state.votes_per_voter} 票`;
  else if (state?.submission_open) text = `投稿開放中，${formatDeadline(state.submission_deadline)}截止`;
  $('status-chip').textContent = text;
}

// ---------- 作品輪播 ----------

function setMode(mode) {
  body.dataset.mode = mode;
  renderChip();
}

function startRotation() {
  setMode('rotation');
  if (!works.length) {
    showEmpty();
    return;
  }
  showWork(idx < 0 || idx >= works.length ? 0 : idx);
}

function showEmpty() {
  clearTimeout(timer);
  $('frame-holder').replaceChildren(h('div', { class: 'empty-stage' }));
  const collecting = !state || state.submission_open;
  $('np-title').textContent = collecting ? '作品募集中' : '作品即將公開';
  $('np-author').textContent = collecting ? '掃描右邊的 QR Code 投稿你的作品' : '先掃描右邊的 QR Code，公開後就能試玩和投票';
  $('np-category-label').textContent = '';
  $('np-table').textContent = '';
  $('np-count').textContent = '';
  // 沒作品時每 20 秒放一次煙火
  timer = setTimeout(async () => {
    await refreshWorks();
    if (works.length) startRotation(); else startInterlude();
  }, 20000);
}

function showWork(i) {
  clearTimeout(timer);
  idx = i;
  const w = works[idx];
  const cat = categoryOf(w.category);
  document.querySelector('.stage').style.setProperty('--spark', cat.color);
  $('np-category').style.setProperty('--spark', cat.color);
  $('np-category-label').textContent = w.is_sample ? `${cat.label}・主辦方範例` : cat.label;
  $('np-table').textContent = w.demo_table ? `Demo 桌 ${w.demo_table}` : '';
  $('np-title').textContent = w.title;
  $('np-author').textContent = w.author_name;
  $('np-count').textContent = `${idx + 1} / ${works.length}`;

  // Claude Artifact 不能嵌入：改放這件作品的大 QR Code，讓大家用手機打開
  const artifact = isArtifact(w.link_url);
  document.querySelector('.stage').classList.toggle('is-artifact', artifact);
  const frame = artifact ? artifactStage(w) : h('iframe', {
    src: w.link_url,
    title: w.title,
    tabindex: '-1',
    sandbox: 'allow-scripts allow-same-origin',
    allow: 'autoplay',
    referrerpolicy: 'no-referrer',
  });
  $('frame-holder').replaceChildren(frame, h('div', { class: 'frame-shield' }));

  const bar = $('progress-bar');
  bar.style.transition = 'none';
  bar.style.width = '0';
  if (!paused) {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      bar.style.transition = `width ${WORK_SECONDS}s linear`;
      bar.style.width = '100%';
    }));
    timer = setTimeout(nextWork, WORK_SECONDS * 1000);
  }
}

function artifactStage(w) {
  const qr = h('div', { class: 'qr' });
  qr.innerHTML = qrSvg(workUrl(w.work_id));
  return h('div', { class: 'artifact-stage' }, clawdScene(),
    h('div', { class: 'artifact-scan' }, qr, h('p', {}, '用手機掃描，玩這件作品')));
}

function nextWork() {
  if (idx + 1 >= works.length) {
    startInterlude();
  } else {
    showWork(idx + 1);
  }
}

// ---------- 拍手煙火 ----------

function startInterlude() {
  clearTimeout(timer);
  $('frame-holder').replaceChildren(); // 停掉作品的聲音與動畫
  setMode('interlude');
  stage.start();
  $('interlude-hint').textContent = micReady ? '掌聲越大，煙火越多' : '麥克風沒有開啟，煙火自動施放';
  let ambient = 0;
  const auto = setInterval(() => {
    // 沒有掌聲時偶爾放一顆，讓畫面不會空
    if (!micReady || ambient++ % 4 === 0) stage.launch({ size: 0.8 });
  }, micReady ? 900 : 500);
  timer = setTimeout(async () => {
    clearInterval(auto);
    stage.stop();
    await refreshWorks();
    idx = 0;
    if (body.dataset.mode === 'interlude') startRotation();
  }, INTERLUDE_SECONDS * 1000);
  interludeCleanup = () => clearInterval(auto);
}
let interludeCleanup = () => {};

function onClap(strength) {
  if (body.dataset.mode !== 'interlude') return;
  const count = 1 + Math.round(strength * 5);
  for (let i = 0; i < count; i++) {
    setTimeout(() => stage.launch({ size: 0.7 + strength * 0.6 }), i * 90);
  }
}

// ---------- 操作 ----------

// 從後台直接全螢幕時，主螢幕是後台頁面裡的一個 iframe，全螢幕由外層控制
const embedded = window.parent !== window;

async function begin() {
  // 不等全螢幕完成：有些環境的 Promise 永遠不會結束
  if (!embedded && !document.fullscreenElement) enterFullscreen();
  // 麥克風在背景啟動，不讓權限視窗卡住輪播
  const detector = new ClapDetector({
    onClap,
    onLevel: (level) => { $('meter-bar').style.width = `${Math.round(level * 100)}%`; },
  });
  detector.start()
    .then(() => { micReady = true; })
    .catch(() => { micReady = false; });
  await Promise.all([refreshWorks(), pollState()]);
  startRotation();
}

$('start-btn').addEventListener('click', begin);
mountDisplayPicker($('display-picker'));
// 後台已經全螢幕了，不用再按「開始輪播」
if (embedded) { body.classList.add('is-auto'); begin(); }

document.addEventListener('keydown', (e) => {
  const mode = body.dataset.mode;
  const key = e.key.toLowerCase();
  if (embedded && key === 'escape') window.frameElement.dispatchEvent(new Event('leave-screen'));
  if (mode === 'start') return;
  if (key === 'f') {
    if (embedded) window.frameElement.dispatchEvent(new Event('leave-screen'));
    else if (document.fullscreenElement) document.exitFullscreen();
    else enterFullscreen();
  } else if (key === ' ' || key === 'arrowright') {
    e.preventDefault();
    if (mode === 'interlude') return;
    if (works.length) nextWork();
  } else if (key === 'arrowleft' && mode === 'rotation' && works.length) {
    showWork((idx - 1 + works.length) % works.length);
  } else if (key === 'p' && mode === 'rotation') {
    paused = !paused;
    if (works.length) showWork(idx);
    renderChip();
  } else if (key === 'k' && mode === 'rotation') {
    startInterlude();
  }
});

// 作品 iframe 不可搶走鍵盤焦點，否則空白鍵會失效
setInterval(() => {
  if (document.activeElement?.tagName === 'IFRAME') document.activeElement.blur();
}, 1000);

$('qr').innerHTML = qrSvg(SITE_BASE);
setInterval(() => { if (body.dataset.mode !== 'start') pollState(); }, POLL_MS);
setInterval(() => { if (body.dataset.mode === 'rotation') refreshWorks(); }, 60000);
