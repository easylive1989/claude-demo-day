import { apiPost } from './api.js';
import { AWARD_URL, EXECUTIONS_URL } from './config.js';
import { h, categoryOf, toast, formatTime } from './ui.js';
import { describe, displayKey } from './displays.js';

const PW_KEY = 'demoday.admin';
const $ = (id) => document.getElementById(id);

let password = sessionStorage.getItem(PW_KEY) || '';
let data = null;
let rulesFilled = false;

const call = (op, extra = {}) => apiPost({ action: 'admin', password, op, ...extra }, { retries: 1 });

// 寫入期間讀到的 overview 可能是舊的，用 epoch 辨認並丟掉，避免畫面跳回舊狀態。
let epoch = 0;
let writing = 0;

async function write(op, extra) {
  epoch++;
  writing++;
  try {
    return await call(op, extra);
  } finally {
    epoch++;
    writing--;
  }
}

/** 執行期間停用按鈕並顯示進行中的文字；alsoDisable 是要一起停用的其他按鈕。 */
async function busy(btn, text, task, alsoDisable = []) {
  if (btn.disabled) return;
  const label = btn.textContent;
  const hadFocus = document.activeElement === btn;
  const buttons = [btn, ...alsoDisable];
  btn.style.minWidth = `${btn.offsetWidth}px`; // 文字變短時按鈕不縮小
  btn.textContent = text;
  btn.classList.add('is-busy');
  btn.setAttribute('aria-busy', 'true');
  for (const b of buttons) b.disabled = true;
  try {
    await task();
  } finally {
    if (btn.textContent === text) btn.textContent = label; // render() 可能已經換成新的文字
    btn.classList.remove('is-busy');
    btn.removeAttribute('aria-busy');
    btn.style.minWidth = '';
    for (const b of buttons) b.disabled = false;
    if (hadFocus && document.activeElement === document.body) btn.focus({ preventScroll: true });
  }
}

const submitButton = (form) => form.querySelector('button[type="submit"]');

// ---------- 登入 ----------

function showLogin(message) {
  $('loader').hidden = true;
  $('panel').hidden = true;
  $('logout').hidden = true;
  $('tabs').hidden = true;
  if ($('add-dialog').open) $('add-dialog').close();
  $('login').hidden = false;
  $('login-error').hidden = !message;
  $('login-error').textContent = message || '';
  $('password').focus();
}

$('login').addEventListener('submit', (e) => {
  e.preventDefault();
  busy(submitButton(e.target), '登入中…', async () => {
    $('login-error').hidden = true;
    password = $('password').value;
    await load(true);
  });
});

$('logout').addEventListener('click', () => {
  sessionStorage.removeItem(PW_KEY);
  password = '';
  epoch++; // 還在路上的更新不要再把後台打開
  showLogin();
});

async function load(fromLogin = false) {
  const startedAt = epoch;
  const outdated = () => startedAt !== epoch || writing > 0;
  try {
    const fresh = await call('overview');
    if (outdated()) return;
    data = fresh;
  } catch (err) {
    if (outdated()) return;
    if (err.code === 'UNAUTHORIZED') {
      sessionStorage.removeItem(PW_KEY);
      showLogin(fromLogin ? err.message : '');
    } else if (!$('loader').hidden) {
      showLoadError(err.message);
    } else {
      toast(err.message, 'error');
    }
    return;
  }
  $('loader').hidden = true;
  sessionStorage.setItem(PW_KEY, password);
  $('login').hidden = true;
  $('panel').hidden = false;
  $('logout').hidden = false;
  $('tabs').hidden = false;
  render();
}

function showLoadError(message) {
  $('loading').textContent = message;
  $('loading').classList.remove('visually-hidden');
  $('reload').hidden = false;
}
$('reload').addEventListener('click', () => busy($('reload'), '載入中…', () => load()));

// ---------- 現場／設定 切換 ----------

function showView() {
  const view = location.hash === '#settings' ? 'settings' : 'live';
  for (const name of ['live', 'settings']) {
    $(`view-${name}`).hidden = name !== view;
    if (name === view) $(`tab-${name}`).setAttribute('aria-current', 'page');
    else $(`tab-${name}`).removeAttribute('aria-current');
  }
}
window.addEventListener('hashchange', () => { showView(); window.scrollTo(0, 0); });
showView();

// ---------- 畫面 ----------

function render() {
  renderFlow();
  renderRanking();
  renderReview();
  renderStats();
  const editing = $('works').contains(document.activeElement) && document.activeElement.matches('input');
  if (!editing) renderWorks();
  if (!rulesFilled) fillRules();
  $('luma-count').textContent = data.stats.luma;
  $('updated').textContent = `${formatTime(data.server_time)} 更新，每 10 秒自動更新`;
}

/** 和開放時間同一天就只寫時分。 */
function closeTime(c) {
  const [day, time] = formatTime(c.voting_closes_at).split(' ');
  return formatTime(c.voting_opens_at).startsWith(`${day} `) ? time : `${day} ${time}`;
}

// 依目前狀態判斷下一步；key 是要變成黑色主按鈕的那一格。
// 投稿還開著時不標主按鈕，避免提早公開作品牆。
function nextStep() {
  const c = data.config;
  if (c.voting_open) {
    if (!c.wall_open) return { title: '下一步：公開作品牆', key: 'wall' };
    return c.voting_auto_close ? { title: `投票中，${closeTime(c)} 自動關閉` } : { title: '投票中，時間到就關閉投票', key: 'vote' };
  }
  if (c.voting_ended) return winners().length ? { title: '下一步：頒獎', key: 'award' } : { title: '投票已結束' };
  const waiting = pendingWorks().length;
  if (data.submission_open_effective) return { title: waiting ? `投稿進行中，${waiting} 件待審` : '投稿進行中' };
  if (waiting) return { title: `下一步：審核 ${waiting} 件作品` };
  if (!c.wall_open && c.wall_auto_open) return { title: `作品牆 ${formatTime(c.wall_opens_at)} 自動公開` };
  if (!c.wall_open) return { title: '下一步：公開作品牆', key: 'wall' };
  if (c.voting_auto_open) return { title: `投票 ${formatTime(c.voting_opens_at)} 自動開放` };
  return { title: '下一步：開放投票', key: 'vote' };
}

function renderFlow() {
  const c = data.config;
  const subOpen = data.submission_open_effective;
  const next = nextStep();
  const waiting = pendingWorks().length;
  const shown = `${c.wall_open ? '顯示' : '公開後顯示'} ${data.stats.published} 件${waiting ? '，待審的不會出現' : ''}`;
  $('flow-h').textContent = next.title;
  $('sub-when').textContent = `${formatTime(c.submission_deadline)} 截止`;
  $('wall-when').textContent = c.wall_auto_open ? `${formatTime(c.wall_opens_at)} 自動公開` : '不會自動公開';
  $('vote-when').textContent = !c.voting_auto_open ? '不會自動開放'
    : c.voting_auto_close ? `${formatTime(c.voting_opens_at)} 到 ${closeTime(c)}` : `${formatTime(c.voting_opens_at)} 開放`;

  setStep('sub', next, subOpen ? 'is-on' : 'is-done',
    subOpen ? '開放中' : '已關閉',
    subOpen ? '時間到會自動關閉，新投稿先進待審' : (c.submission_open ? '已過截止時間，要延長請到「設定」改' : '目前不收新作品'),
    c.submission_open ? '關閉投稿' : '重新開放投稿');

  setStep('wall', next, c.wall_open ? 'is-on' : '',
    c.wall_open ? '公開中' : '未公開',
    shown,
    c.wall_open ? '關閉作品牆' : '公開作品牆');

  setStep('vote', next, c.voting_open ? 'is-on' : (c.voting_ended ? 'is-done' : ''),
    c.voting_open ? '開放中' : (c.voting_ended ? '已結束' : '未開放'),
    c.voting_ended ? '名次看下面的「即時票數」' : c.wall_open ? `每人 ${c.votes_per_voter} 票，${c.voting_auto_close ? '時間到會自動開關' : '關閉要自己按'}` : '作品牆公開後，大家才找得到作品',
    c.voting_open ? '關閉投票' : (c.voting_ended ? '重新開放投票' : '開放投票'));

  const won = winners();
  const ready = !c.voting_open && won.length > 0; // 排程時間前試開再關閉，也可以拿那些票預演
  setStep('award', next, '',
    !ready ? '還不能頒獎' : c.voting_ended ? '可以頒獎' : '可以預演',
    !ready ? (c.voting_ended ? '沒有作品得票' : '投票結束後才能開啟')
      : !c.voting_ended ? '投票還沒正式開始，會帶入目前的前 3 名'
      : won.length > 3 ? `前 3 名有同票，共 ${won.length} 件` : '用新分頁開啟，帶入前 3 名',
    '開啟頒獎動畫');
  $('award-toggle').disabled = !ready;
}

/** 前 3 名，同票的都算；沒有人投的不列。 */
function winners() {
  return data.works.filter((w) => w.votes && w.rank && w.rank <= 3)
    .sort((a, b) => (a.rank - b.rank) || (b.votes - a.votes) || a.submitted_at.localeCompare(b.submitted_at));
}

/** hideTeams：動畫的設定頁先遮住名字，投影時才不會提早看到得獎者。 */
function awardUrl() {
  const params = new URLSearchParams();
  winners().forEach((w, i) => {
    params.set(`category${i + 1}`, `第 ${w.rank} 名`);
    params.set(`team${i + 1}`, `${w.title}（${w.author_name}）`);
    params.set(`theme${i + 1}`, 'fireworks');
    params.set(`music${i + 1}`, 'night-sky-fireworks');
  });
  params.set('hideTeams', '1');
  return `${AWARD_URL}?${params}`;
}

function setStep(prefix, next, cls, stateText, detail, buttonText) {
  const btn = $(`${prefix}-toggle`);
  btn.closest('.flow-step').className = `flow-step ${cls}`;
  btn.classList.toggle('is-quiet', next.key !== prefix);
  btn.textContent = buttonText;
  $(`${prefix}-state`).textContent = stateText;
  $(`${prefix}-detail`).textContent = detail;
}

// ---------- 即時票數 ----------

const RANK_TOP = 10; // 作品多時先列前 10 名
const rankRows = new Map(); // work_id → <li>，沿用同一列，長條才會平滑變長
let rankAll = false;

function renderRanking() {
  const c = data.config;
  const s = data.stats;
  $('ranking').hidden = !(c.voting_open || c.voting_ended || s.votes);
  if ($('ranking').hidden) return;
  const ignored = s.votes_ignored ? `，另有 ${s.votes_ignored} 票不計入` : '';
  $('ranking-note').textContent = `${s.votes} 票，${s.voters} 人投過${ignored}`;

  // 後端的名次已經算進煙火主題加分，長條也用同樣的分數
  const ranked = data.works.filter((w) => w.rank)
    .map((w) => ({ ...w, extra: w.bonus ? c.bonus_votes : 0 }))
    .sort((a, b) => (a.rank - b.rank) || (b.votes - a.votes) || a.submitted_at.localeCompare(b.submitted_at));
  const max = Math.max(1, ...ranked.map((w) => w.votes + w.extra));
  const shown = rankAll ? ranked : ranked.slice(0, RANK_TOP);

  const rows = shown.map((w) => {
    const row = rankRows.get(w.work_id) || h('li', {}, h('span', { class: 'rank-no' }), h('div', { class: 'rank-work' }),
      h('div', { class: 'rank-bar', 'aria-hidden': 'true' }, h('span', { style: 'width: 0' })), h('span', { class: 'rank-votes' }));
    const [no, work, bar, votes] = row.children;
    row.className = w.votes && w.rank <= 3 ? 'is-top' : '';
    no.replaceChildren(h('span', { class: 'visually-hidden' }, '第 '), String(w.rank), h('span', { class: 'visually-hidden' }, ' 名'));
    work.replaceChildren(h('strong', {}, w.title), h('span', {}, w.author_name));
    bar.firstChild.style.width = `${((w.votes + w.extra) / max) * 100}%`;
    votes.replaceChildren(String(w.votes), h('small', {}, w.extra ? ` 票，加 ${w.extra}` : ' 票'));
    return [w.work_id, row];
  });
  rankRows.clear();
  rows.forEach(([id, row]) => rankRows.set(id, row));
  // 順序沒變就不搬動，長條的動畫才不會中斷
  rows.forEach(([, row], i) => {
    const at = $('ranking-list').children[i];
    if (at !== row) $('ranking-list').insertBefore(row, at || null);
  });
  while ($('ranking-list').children.length > rows.length) $('ranking-list').lastChild.remove();

  $('ranking-more').hidden = ranked.length <= RANK_TOP;
  $('ranking-more').textContent = rankAll ? `只看前 ${RANK_TOP} 名` : `顯示全部 ${ranked.length} 件`;
}
$('ranking-more').addEventListener('click', () => { rankAll = !rankAll; renderRanking(); });

// ---------- 審核 ----------

const VERDICT = { published: '已通過', hidden: '不通過', pending: '已改回待審' };
const reviewing = new Map(); // work_id → 正在寫入的狀態
let lastReview = null; // { id, title, from, to }，用來復原上一次的決定
let reviewDrawn = '';

const pendingWorks = () => data.works.filter((w) => w.status === 'pending')
  .sort((a, b) => a.submitted_at.localeCompare(b.submitted_at));

async function review(work, status, { undo = false } = {}) {
  if (reviewing.has(work.work_id)) return;
  reviewing.set(work.work_id, status);
  render();
  try {
    await write('updateWork', { work_id: work.work_id, patch: { status } });
    lastReview = undo ? null : { id: work.work_id, title: work.title, from: work.status, to: status };
    // 先更新畫面，不等整份資料重讀
    data.works = data.works.map((w) => (w.work_id === work.work_id ? { ...w, status } : w));
    data.stats.published = data.works.filter((w) => w.status === 'published').length;
    if (undo) toast(`已復原「${work.title}」`);
  } catch (err) {
    toast(err.message, 'error');
  }
  reviewing.delete(work.work_id);
  render();
  if (document.activeElement === document.body) $('review-h').focus({ preventScroll: true });
  load();
}

function renderReview() {
  const waiting = pendingWorks();
  // 每 10 秒會更新一次，沒有變化就不重畫，鍵盤焦點才不會跳掉
  const next = JSON.stringify([waiting, [...reviewing], lastReview, data.stats.works > 0]);
  if (next === reviewDrawn) return;
  reviewDrawn = next;

  $('review-note').textContent = waiting.length ? `${waiting.length} 件，審核通過才會出現在作品牆`
    : data.stats.works ? '都審完了，有新投稿會出現在這裡' : '有人投稿後會出現在這裡';

  const last = lastReview && data.works.find((w) => w.work_id === lastReview.id && w.status === lastReview.to);
  $('review-last').replaceChildren(...(last ? [
    h('span', {}, `${VERDICT[lastReview.to]}「${last.title}」`),
    h('button', {
      type: 'button', disabled: reviewing.has(last.work_id), onclick: () => review(last, lastReview.from, { undo: true }),
    }, reviewing.has(last.work_id) ? '復原中…' : '復原'),
  ] : []));

  $('review-list').replaceChildren(...waiting.map((w) => {
    const to = reviewing.get(w.work_id);
    const button = (status, label, cls) => h('button', {
      class: `btn is-small ${cls}${to === status ? ' is-busy' : ''}`, type: 'button', disabled: Boolean(to),
      'aria-label': `${label}「${w.title}」`, onclick: () => review(w, status),
    }, to === status ? '處理中…' : label);
    return h('li', {},
      h('div', { class: 'review-work' }, h('strong', {}, w.title),
        h('span', { class: 'sub' }, `${categoryOf(w.category).label}，${formatTime(w.submitted_at)} 投稿`)),
      h('div', { class: 'review-who' }, w.author_name, h('span', { class: 'sub' }, w.email)),
      h('div', { class: 'review-actions' },
        h('a', { class: 'btn is-small is-quiet', href: w.link_url, target: '_blank', rel: 'noopener noreferrer', 'aria-label': `試玩「${w.title}」` }, '試玩'),
        button('hidden', '不通過', 'is-quiet'),
        button('published', '通過', '')));
  }));
}

function renderStats() {
  const s = data.stats;
  $('stats').textContent = s.works ? `通過 ${s.published} 件，不通過 ${data.works.filter((w) => w.status === 'hidden').length} 件` : '';
}

function renderWorks() {
  const works = data.works.filter((w) => w.status !== 'pending').sort((a, b) => ((a.rank ?? Infinity) - (b.rank ?? Infinity) || 0) || a.submitted_at.localeCompare(b.submitted_at));
  $('works-table').hidden = !works.length;
  $('works-empty').hidden = works.length > 0;
  $('works').replaceChildren(...works.map((w) => {
    const update = (patch) => updateWork(w.work_id, patch, row);
    const moving = reviewing.has(w.work_id);
    const back = h('button', {
      class: 'review-back', type: 'button', disabled: moving, 'aria-label': `把「${w.title}」改回待審`, onclick: () => review(w, 'pending'),
    }, moving ? '處理中…' : '改回待審');
    const sample = h('input', { type: 'checkbox', checked: w.is_sample, 'aria-label': `${w.title} 是範例`, onchange: (e) => update({ is_sample: e.target.checked }) });
    const bonus = h('input', { type: 'checkbox', checked: w.bonus, 'aria-label': `${w.title} 有加分`, onchange: (e) => update({ bonus: e.target.checked }) });
    const row = h('tr', { class: w.status === 'published' ? '' : 'is-hidden' },
      h('td', { class: 'num' }, w.votes, w.rank ? h('span', { class: 'sub' }, `第 ${w.rank} 名`) : ''),
      h('td', { class: 'title' },
        h('a', { href: w.link_url, target: '_blank', rel: 'noopener noreferrer' }, w.title),
        h('span', { class: 'sub' }, `${categoryOf(w.category).label}，${formatTime(w.submitted_at)}`)),
      h('td', { class: 'who' }, w.author_name, h('span', { class: 'sub' }, w.email)),
      h('td', { class: 'status-cell' }, h('span', { class: 'review-state' }, w.status === 'published' ? '通過' : '不通過'), back),
      h('td', { class: 'marks' },
        h('label', {}, bonus, '加分'),
        h('label', {}, sample, '範例')));
    return row;
  }));
}

async function updateWork(workId, patch, row) {
  const controls = row.querySelectorAll('input, select');
  row.setAttribute('aria-busy', 'true');
  for (const el of controls) el.disabled = true;
  try {
    await write('updateWork', { work_id: workId, patch });
    toast('已更新');
  } catch (err) {
    toast(err.message, 'error');
  }
  await load(); // 成功或失敗都以後端的資料重畫
  row.removeAttribute('aria-busy');
  for (const el of controls) el.disabled = false;
}

// 主螢幕：只有一個螢幕時，直接在這一頁全螢幕播放，按 Esc 回到後台。
// 有外接螢幕時先選螢幕；選外接的會另開視窗，後台才能留在筆電上操作。
let displays = null; // ScreenDetails，插拔螢幕時會自動更新
let screenWin = null;

async function playHere() {
  const frame = h('iframe', { class: 'screen-frame', src: $('open-screen').href, title: '主螢幕', allow: 'autoplay; microphone; fullscreen' });
  frame.addEventListener('load', () => frame.contentWindow.focus()); // 讓空白鍵等按鍵直接有作用
  const leave = () => {
    if (document.fullscreenElement === frame) return;
    document.removeEventListener('fullscreenchange', leave);
    frame.remove();
  };
  // 主螢幕裡按 F 或 Esc 時會送來這個事件
  frame.addEventListener('leave-screen', () => {
    if (document.fullscreenElement) document.exitFullscreen(); else leave();
  });
  $('screen-dialog').close();
  document.body.append(frame);
  document.addEventListener('fullscreenchange', leave);
  try {
    await frame.requestFullscreen();
  } catch {
    leave();
    toast('瀏覽器沒有允許全螢幕，請再按一次「開主螢幕」', 'error');
  }
}

function openWindow(display) {
  // 瀏覽器不准新視窗自己全螢幕，所以先鋪滿那個螢幕，在上面按一次「開始輪播」才全螢幕
  const url = new URL($('open-screen').href);
  url.searchParams.set('display', displayKey(display));
  const features = `popup,left=${display.availLeft},top=${display.availTop},width=${display.availWidth},height=${display.availHeight}`;
  screenWin?.close();
  screenWin = window.open(url, '_blank', features);
  if (screenWin) $('screen-dialog').close();
  else toast('瀏覽器擋下了新視窗，請允許這個網站開啟彈出式視窗', 'error');
}

function renderScreenOptions() {
  const { screens, currentScreen } = displays;
  $('screen-hint').textContent = screens.length > 1
    ? '選其他螢幕：到那個螢幕按一次「開始輪播」就會全螢幕，後台留在這裡。選目前的螢幕：直接全螢幕，按 Esc 回到後台。'
    : '目前只偵測到一個螢幕。按 Esc 可以回到後台。';
  $('screen-options').replaceChildren(...screens.map((s, i) => {
    const here = s === currentScreen;
    return h('button', {
      class: `btn${here && screens.length > 1 ? ' is-quiet' : ''}`,
      type: 'button',
      onclick: () => (here ? playHere() : openWindow(s)),
    }, `${describe(s, i)}${here ? '・目前這個' : ''}`);
  }));
}

$('open-screen').addEventListener('click', async (e) => {
  if (!document.documentElement.requestFullscreen) return; // 不支援全螢幕就照一般連結開新分頁
  e.preventDefault();
  if (!window.screen.isExtended || !window.getScreenDetails) { playHere(); return; }
  $('screen-options').replaceChildren();
  $('screen-hint').textContent = '正在偵測螢幕…瀏覽器詢問「管理視窗」權限時，請按允許。';
  $('screen-dialog').showModal();
  try {
    if (!displays) {
      displays = await window.getScreenDetails();
      displays.addEventListener('screenschange', renderScreenOptions);
      displays.addEventListener('currentscreenchange', renderScreenOptions);
    }
    renderScreenOptions();
  } catch {
    $('screen-hint').textContent = '沒有取得「管理視窗」權限，不能指定螢幕。請點網址列左邊的圖示允許「視窗管理」後重新整理；或把這個視窗拖到外接螢幕，再按下面的按鈕。';
    $('screen-options').replaceChildren(h('button', { class: 'btn', type: 'button', onclick: playHere }, '在目前的螢幕全螢幕播放'));
  }
});
$('screen-cancel').addEventListener('click', () => $('screen-dialog').close());

// ---------- 流程按鈕 ----------

async function setConfig(patch, message) {
  try {
    data = await write('setConfig', { patch });
    toast(message);
    render();
    return true;
  } catch (err) {
    toast(err.message, 'error');
    return false;
  }
}

const FLOW_BUTTONS = ['sub-toggle', 'wall-toggle', 'vote-toggle'].map($);
/** 流程按鈕一次只處理一個，其他的先停用。 */
const flowBusy = (id, text, task) => busy($(id), text, task, FLOW_BUTTONS.filter((b) => b.id !== id));

$('sub-toggle').addEventListener('click', () => {
  const open = !data.config.submission_open;
  flowBusy('sub-toggle', open ? '開放中…' : '關閉中…',
    () => setConfig({ submission_open: open }, open ? '已開放投稿' : '已關閉投稿'));
});

$('wall-toggle').addEventListener('click', () => {
  const open = !data.config.wall_open;
  flowBusy('wall-toggle', open ? '公開中…' : '關閉中…',
    () => setConfig({ wall_open: open }, open ? '作品牆已公開' : '作品牆已關閉'));
});

$('vote-toggle').addEventListener('click', () => {
  const open = !data.config.voting_open;
  flowBusy('vote-toggle', open ? '開放中…' : '關閉中…',
    () => setConfig({ voting_open: open }, open ? '已開放投票' : '已關閉投票'));
});

$('award-toggle').addEventListener('click', () => window.open(awardUrl(), '_blank', 'noopener'));

// ---------- 規則 ----------

function toLocalInput(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fillRules() {
  const c = data.config;
  $('votes_per_voter').value = c.votes_per_voter;
  $('max_works_per_submitter').value = c.max_works_per_submitter;
  $('bonus_votes').value = c.bonus_votes;
  $('submission_deadline').value = toLocalInput(c.submission_deadline);
  $('wall_opens_at').value = toLocalInput(c.wall_opens_at);
  $('voting_opens_at').value = toLocalInput(c.voting_opens_at);
  $('voting_closes_at').value = toLocalInput(c.voting_closes_at);
  $('allow_repeat').checked = c.allow_repeat;
  $('luma_check').checked = c.luma_check;
  rulesFilled = true;
}

$('rules').addEventListener('submit', (e) => {
  e.preventDefault();
  const deadline = new Date($('submission_deadline').value);
  if (isNaN(deadline)) { toast('截止時間格式不正確', 'error'); return; }
  const wallOpensAt = new Date($('wall_opens_at').value);
  if (isNaN(wallOpensAt)) { toast('作品牆公開時間格式不正確', 'error'); return; }
  const votingOpensAt = new Date($('voting_opens_at').value);
  if (isNaN(votingOpensAt)) { toast('投票開放時間格式不正確', 'error'); return; }
  const votingClosesAt = new Date($('voting_closes_at').value);
  if (isNaN(votingClosesAt)) { toast('投票關閉時間格式不正確', 'error'); return; }
  busy(submitButton(e.target), '儲存中…', async () => {
    const saved = await setConfig({
      votes_per_voter: Number($('votes_per_voter').value),
      max_works_per_submitter: Number($('max_works_per_submitter').value),
      bonus_votes: Number($('bonus_votes').value),
      submission_deadline: deadline.toISOString(),
      wall_opens_at: wallOpensAt.toISOString(),
      voting_opens_at: votingOpensAt.toISOString(),
      voting_closes_at: votingClosesAt.toISOString(),
      allow_repeat: $('allow_repeat').checked,
      luma_check: $('luma_check').checked,
    }, '規則已儲存');
    if (saved) fillRules(); // 沒存成功就保留剛才填的內容
  });
});

// ---------- Luma 名單 ----------

const EMAIL_RE = /[^\s,;"'<>()]+@[^\s,;"'<>()]+\.[^\s,;"'<>()]+/g;
const parseEmails = (text) => [...new Set((text.match(EMAIL_RE) || []).map((e) => e.toLowerCase()))];

$('luma-text').addEventListener('input', () => {
  const n = parseEmails($('luma-text').value).length;
  $('luma-preview').textContent = n ? `找到 ${n} 個 Email` : '';
});

$('luma').addEventListener('submit', (e) => {
  e.preventDefault();
  const emails = parseEmails($('luma-text').value);
  if (!emails.length) { toast('沒有找到任何 Email', 'error'); return; }
  if (!confirm(`要用這 ${emails.length} 個 Email 取代目前的名單嗎？`)) return;
  busy(submitButton(e.target), '匯入中…', async () => {
    try {
      const res = await write('importLuma', { entries: emails.map((email) => ({ email })) });
      toast(`已匯入 ${res.count} 筆`);
      $('luma-text').value = '';
      $('luma-preview').textContent = '';
      await load();
    } catch (err) {
      toast(err.message, 'error');
    }
  });
});

// ---------- 新增作品 ----------

$('add-open').addEventListener('click', () => {
  $('add-error').hidden = true;
  $('add-dialog').showModal();
});
$('add-cancel').addEventListener('click', () => $('add-dialog').close());

$('add').addEventListener('submit', (e) => {
  e.preventDefault();
  busy(submitButton(e.target), '新增中…', async () => {
    $('add-error').hidden = true;
    try {
      await write('addWork', {
        title: $('add-title').value.trim(),
        author_name: $('add-author').value.trim(),
        link_url: $('add-url').value.trim(),
        category: $('add-category').value,
        is_sample: $('add-sample').checked,
      });
      await load();
      $('add-dialog').close();
      toast('已新增作品');
      $('add-title').value = '';
      $('add-url').value = '';
    } catch (err) {
      $('add-error').textContent = err.message;
      $('add-error').hidden = false;
    }
  });
});

// ---------- 寫入卡住警告 ----------
// 和 load() 分開查：試算表沒回應時 load() 也會卡住，這支不碰試算表。

let stuckSince = 0; // 用本機時間推算，兩次查詢之間秒數也會跳

function renderLockAlert() {
  $('lock-alert').hidden = !stuckSince;
  if (stuckSince) $('lock-title').textContent = `寫入卡住 ${Math.round((Date.now() - stuckSince) / 1000)} 秒了`;
}

async function checkLock() {
  let lock;
  try {
    lock = await apiPost({ action: 'admin', password, op: 'lockStatus' }, { timeout: 15000 });
  } catch { return; } // 查不到就維持原狀，下次再查
  const wasStuck = stuckSince > 0;
  if (lock.stuck) {
    stuckSince = Date.now() - lock.seconds * 1000;
    const at = new Date(lock.since).toLocaleTimeString('zh-TW', { hour12: false });
    $('lock-detail').textContent = `一筆「${lock.what}」從 ${at} 左右開始佔住寫入。其他投稿和投票正在排隊，會自動重送，不會重複。等它自己結束最久約 6 分鐘，急的話可以手動終止：`;
  } else {
    stuckSince = 0;
    if (wasStuck) toast('寫入恢復正常了');
  }
  renderLockAlert();
}

$('lock-link').href = EXECUTIONS_URL;
setInterval(() => { if (stuckSince) renderLockAlert(); }, 1000);
setInterval(() => { if (password && !document.hidden && !$('panel').hidden) checkLock(); }, 10000);

// ---------- 啟動 ----------

if (password) load(); else showLogin();
setInterval(() => { if (password && !document.hidden && !$('panel').hidden) load(); }, 10000);
