import { apiPost } from './api.js';
import { EXECUTIONS_URL } from './config.js';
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
  renderStats();
  const editing = $('works').contains(document.activeElement);
  if (!editing) renderWorks();
  if (!rulesFilled) fillRules();
  $('luma-count').textContent = data.stats.luma;
  $('updated').textContent = `${formatTime(data.server_time)} 更新，每 10 秒自動更新`;
}

// 依目前狀態判斷下一步；key 是要變成黑色主按鈕的那一格。
// 投稿還開著時不標主按鈕，避免提早公開作品牆。
function nextStep() {
  const c = data.config;
  if (c.reveal_triggered) return { title: '結果已揭曉' };
  if (c.voting_open) {
    return c.wall_open ? { title: '投票中，時間到就關閉投票', key: 'vote' } : { title: '下一步：公開作品牆', key: 'wall' };
  }
  if (data.submission_open_effective) return { title: '投稿進行中' };
  if (data.stats.votes > 0) return { title: '下一步：揭曉結果', key: 'reveal' };
  if (!c.wall_open) return { title: '下一步：公開作品牆', key: 'wall' };
  return { title: '下一步：開放投票', key: 'vote' };
}

function renderFlow() {
  const c = data.config;
  const subOpen = data.submission_open_effective;
  const next = nextStep();
  $('flow-h').textContent = next.title;
  $('sub-when').textContent = `${formatTime(c.submission_deadline)} 截止`;

  setStep('sub', next, subOpen ? 'is-on' : 'is-done',
    subOpen ? '開放中' : '已關閉',
    subOpen ? '時間到會自動關閉' : (c.submission_open ? '已過截止時間，要延長請到「設定」改' : '目前不收新作品'),
    c.submission_open ? '關閉投稿' : '重新開放投稿');

  setStep('wall', next, c.wall_open ? 'is-on' : '',
    c.wall_open ? '公開中' : '未公開',
    c.wall_open ? '所有人都看得到作品清單' : '只有單件作品的連結能開',
    c.wall_open ? '關閉作品牆' : '公開作品牆');

  setStep('vote', next, c.voting_open ? 'is-on' : (c.reveal_triggered ? 'is-done' : ''),
    c.voting_open ? '開放中' : '未開放',
    c.wall_open ? `每人 ${c.votes_per_voter} 票` : '作品牆公開後，大家才找得到作品',
    c.voting_open ? '關閉投票' : '開放投票');

  setStep('reveal', next, c.reveal_triggered ? 'is-done' : '',
    c.reveal_triggered ? '已揭曉' : '還沒揭曉',
    c.reveal_triggered ? '主螢幕正在揭曉名次' : '揭曉時會同時關閉投票',
    c.reveal_triggered ? '取消揭曉' : '揭曉結果');
}

function setStep(prefix, next, cls, stateText, detail, buttonText) {
  const btn = $(prefix === 'reveal' ? 'reveal-btn' : `${prefix}-toggle`);
  btn.closest('.flow-step').className = `flow-step ${cls}`;
  btn.classList.toggle('is-quiet', next.key !== prefix);
  btn.textContent = buttonText;
  $(`${prefix}-state`).textContent = stateText;
  $(`${prefix}-detail`).textContent = detail;
}

function renderStats() {
  const s = data.stats;
  const ignored = s.votes_ignored ? `，另有 ${s.votes_ignored} 票不計入` : '';
  $('stats').textContent = s.works ? `${s.works} 件，上架 ${s.published} 件。${s.votes} 票，${s.voters} 人投過${ignored}` : '';
}

function renderWorks() {
  const works = [...data.works].sort((a, b) => (b.votes - a.votes) || a.submitted_at.localeCompare(b.submitted_at));
  $('works-table').hidden = !works.length;
  $('works-empty').hidden = works.length > 0;
  $('works').replaceChildren(...works.map((w) => {
    const update = (patch) => updateWork(w.work_id, patch, row);
    const status = h('select', { 'aria-label': `${w.title} 的狀態`, onchange: (e) => update({ status: e.target.value }) },
      ...[['published', '上架'], ['hidden', '下架'], ['pending', '待審']].map(([v, label]) =>
        h('option', { value: v, selected: w.status === v }, label)));
    const table = h('input', {
      type: 'text', value: w.demo_table, maxlength: 20, 'aria-label': `${w.title} 的 Demo 桌`,
      onchange: (e) => update({ demo_table: e.target.value }),
    });
    const sample = h('input', { type: 'checkbox', checked: w.is_sample, 'aria-label': `${w.title} 是範例`, onchange: (e) => update({ is_sample: e.target.checked }) });
    const bonus = h('input', { type: 'checkbox', checked: w.bonus, 'aria-label': `${w.title} 有加分`, onchange: (e) => update({ bonus: e.target.checked }) });
    const row = h('tr', { class: w.status === 'published' ? '' : 'is-hidden' },
      h('td', { class: 'num' }, w.votes, w.rank ? h('span', { class: 'sub' }, `第 ${w.rank} 名`) : ''),
      h('td', { class: 'title' },
        h('a', { href: w.link_url, target: '_blank', rel: 'noopener noreferrer' }, w.title),
        h('span', { class: 'sub' }, `${categoryOf(w.category).label}，${formatTime(w.submitted_at)}`)),
      h('td', { class: 'who' }, w.author_name, h('span', { class: 'sub' }, w.email)),
      h('td', { class: 'table-cell' }, table),
      h('td', { class: 'status-cell' }, status),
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

const FLOW_BUTTONS = ['sub-toggle', 'wall-toggle', 'vote-toggle', 'reveal-btn'].map($);
/** 流程按鈕一次只處理一個，其他三個先停用。 */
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
  if (open && data.config.reveal_triggered) {
    toast('已經揭曉了，要先取消揭曉才能再開放投票', 'error');
    return;
  }
  flowBusy('vote-toggle', open ? '開放中…' : '關閉中…',
    () => setConfig({ voting_open: open }, open ? '已開放投票' : '已關閉投票'));
});

$('reveal-btn').addEventListener('click', () => {
  const revealed = data.config.reveal_triggered;
  if (!revealed && !confirm('確定要揭曉結果嗎？投票會同時關閉，主螢幕會開始揭曉動畫。')) return;
  flowBusy('reveal-btn', revealed ? '取消中…' : '揭曉中…', async () => {
    try {
      data = await write(revealed ? 'resetReveal' : 'reveal');
      toast(revealed ? '已取消揭曉' : '開始揭曉');
      render();
    } catch (err) {
      toast(err.message, 'error');
    }
  });
});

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
  $('allow_repeat').checked = c.allow_repeat;
  $('luma_check').checked = c.luma_check;
  rulesFilled = true;
}

$('rules').addEventListener('submit', (e) => {
  e.preventDefault();
  const deadline = new Date($('submission_deadline').value);
  if (isNaN(deadline)) { toast('截止時間格式不正確', 'error'); return; }
  busy(submitButton(e.target), '儲存中…', async () => {
    const saved = await setConfig({
      votes_per_voter: Number($('votes_per_voter').value),
      max_works_per_submitter: Number($('max_works_per_submitter').value),
      bonus_votes: Number($('bonus_votes').value),
      submission_deadline: deadline.toISOString(),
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
