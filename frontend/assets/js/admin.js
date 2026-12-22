import { apiPost } from './api.js';
import { h, categoryOf, toast, formatTime } from './ui.js';
import { describe, displayKey } from './displays.js';

const PW_KEY = 'demoday.admin';
const $ = (id) => document.getElementById(id);

let password = sessionStorage.getItem(PW_KEY) || '';
let data = null;
let rulesFilled = false;

const call = (op, extra = {}) => apiPost({ action: 'admin', password, op, ...extra }, { retries: 1 });

// ---------- 登入 ----------

function showLogin(message) {
  $('panel').hidden = true;
  $('logout').hidden = true;
  $('login').hidden = false;
  $('login-error').hidden = !message;
  $('login-error').textContent = message || '';
  $('password').focus();
}

$('login').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = e.target.querySelector('button[type="submit"]');
  if (btn.disabled) return;
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = '登入中…';
  $('login-error').hidden = true;
  password = $('password').value;
  try {
    await load(true);
  } finally {
    btn.disabled = false;
    btn.textContent = label;
  }
});

$('logout').addEventListener('click', () => {
  sessionStorage.removeItem(PW_KEY);
  password = '';
  showLogin();
});

async function load(fromLogin = false) {
  try {
    data = await call('overview');
  } catch (err) {
    if (err.code === 'UNAUTHORIZED') {
      sessionStorage.removeItem(PW_KEY);
      showLogin(fromLogin ? err.message : '');
    } else {
      toast(err.message, 'error');
    }
    return;
  }
  sessionStorage.setItem(PW_KEY, password);
  $('login').hidden = true;
  $('panel').hidden = false;
  $('logout').hidden = false;
  render();
}

// ---------- 畫面 ----------

function render() {
  renderFlow();
  renderStats();
  const editing = $('works').contains(document.activeElement);
  if (!editing) renderWorks();
  if (!rulesFilled) fillRules();
  $('luma-count').textContent = data.stats.luma;
  $('updated').textContent = `更新於 ${formatTime(data.server_time)}，每 10 秒自動更新`;
}

function renderFlow() {
  const c = data.config;
  const subOpen = data.submission_open_effective;
  setStep('sub', subOpen ? 'is-on' : 'is-done',
    subOpen ? `開放中，${formatTime(c.submission_deadline)} 自動截止` : (c.submission_open ? '已過截止時間' : '已關閉'),
    c.submission_open ? '關閉投稿' : '重新開放投稿');

  setStep('wall', c.wall_open ? 'is-on' : '',
    c.wall_open ? '公開中，所有人都看得到作品清單' : '未公開，只有單件作品的連結能開',
    c.wall_open ? '關閉作品牆' : '公開作品牆');

  setStep('vote', c.voting_open ? 'is-on' : (c.reveal_triggered ? 'is-done' : ''),
    c.voting_open ? `開放中，每人 ${c.votes_per_voter} 票${c.wall_open ? '' : '。作品牆還沒公開，大家找不到作品'}` : '未開放',
    c.voting_open ? '關閉投票' : '開放投票');

  setStep('reveal', c.reveal_triggered ? 'is-done' : '',
    c.reveal_triggered ? '主螢幕正在揭曉名次' : '揭曉時會同時關閉投票',
    c.reveal_triggered ? '取消揭曉' : '揭曉結果');
}

function setStep(prefix, cls, stateText, buttonText) {
  const btnId = prefix === 'reveal' ? 'reveal-btn' : `${prefix}-toggle`;
  $(btnId).closest('.flow-step').className = `flow-step ${cls}`;
  $(`${prefix}-state`).textContent = stateText;
  $(btnId).textContent = buttonText;
}

function renderStats() {
  const s = data.stats;
  const items = [['作品', s.works], ['上架中', s.published], ['總票數', s.votes], ['投票裝置', s.voters]];
  if (s.votes_ignored) items.push(['不計入的票', s.votes_ignored]);
  $('stats').replaceChildren(...items.map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', {}, v))));
}

function renderWorks() {
  const works = [...data.works].sort((a, b) => (b.votes - a.votes) || a.submitted_at.localeCompare(b.submitted_at));
  if (!works.length) {
    $('works').replaceChildren(h('tr', {}, h('td', { colspan: 8, class: 'hint-line' }, '還沒有作品。')));
    return;
  }
  $('works').replaceChildren(...works.map((w) => {
    const update = (patch) => updateWork(w.work_id, patch);
    const status = h('select', { 'aria-label': `${w.title} 的狀態`, onchange: (e) => update({ status: e.target.value }) },
      ...[['published', '上架'], ['hidden', '下架'], ['pending', '待審']].map(([v, label]) =>
        h('option', { value: v, selected: w.status === v }, label)));
    const table = h('input', {
      type: 'text', value: w.demo_table, maxlength: 20, 'aria-label': `${w.title} 的 Demo 桌`,
      onchange: (e) => update({ demo_table: e.target.value }),
    });
    const sample = h('input', { type: 'checkbox', checked: w.is_sample, 'aria-label': `${w.title} 是範例`, onchange: (e) => update({ is_sample: e.target.checked }) });
    const bonus = h('input', { type: 'checkbox', checked: w.bonus, 'aria-label': `${w.title} 有加分`, onchange: (e) => update({ bonus: e.target.checked }) });
    return h('tr', { class: w.status === 'published' ? '' : 'is-hidden' },
      h('td', { class: 'num' }, w.rank ?? ''),
      h('td', { class: 'num' }, w.votes),
      h('td', { class: 'title' },
        h('a', { href: w.link_url, target: '_blank', rel: 'noopener noreferrer' }, w.title),
        h('span', { class: 'sub' }, `${categoryOf(w.category).label}・${formatTime(w.submitted_at)}`)),
      h('td', {}, w.author_name, h('span', { class: 'sub' }, w.email)),
      h('td', {}, table),
      h('td', {}, status),
      h('td', {}, sample),
      h('td', {}, bonus));
  }));
}

async function updateWork(workId, patch) {
  try {
    await call('updateWork', { work_id: workId, patch });
    toast('已更新');
    document.activeElement?.blur();
    await load();
  } catch (err) {
    toast(err.message, 'error');
    await load();
  }
}

// 主螢幕開成獨立視窗：投到外接螢幕時，後台還留在筆電上。
// 能偵測螢幕的瀏覽器（Chrome、Edge）先選螢幕再開；其他瀏覽器直接開。
let displays = null; // ScreenDetails，插拔螢幕時會自動更新

function openScreen(display) {
  const url = new URL($('open-screen').href);
  let box = { width: 1100, height: 720 };
  if (display) {
    url.searchParams.set('display', displayKey(display));
    box = { left: display.availLeft, top: display.availTop, width: display.availWidth, height: display.availHeight };
  }
  const features = Object.entries(box).map(([k, v]) => `${k}=${v}`).join(',');
  const win = window.open(url, 'demoday-screen', `popup,${features}`);
  if (win) {
    // 視窗已經開著時，上面的位置不會生效，要自己搬過去
    if (display) { win.moveTo(box.left, box.top); win.resizeTo(box.width, box.height); }
    win.focus();
    $('screen-dialog').close();
  } else if ($('screen-dialog').open) {
    toast('瀏覽器擋下了新視窗，請允許這個網站開啟彈出式視窗', 'error');
  }
  return win;
}

function renderScreenOptions() {
  const { screens } = displays;
  $('screen-hint').textContent = screens.length > 1
    ? '選好後，到那個螢幕按「開始輪播」就會全螢幕播放。'
    : '目前只偵測到一個螢幕。接上外接螢幕後，在系統的顯示器設定選「延伸」，不要用「鏡像」，這裡會自動更新。';
  $('screen-options').replaceChildren(...screens.map((s, i) => h('button', {
    class: `btn${s.isInternal ? ' is-quiet' : ''}`, type: 'button', onclick: () => openScreen(s),
  }, describe(s, i))));
}

$('open-screen').addEventListener('click', async (e) => {
  if (!window.getScreenDetails) {
    if (openScreen()) e.preventDefault();
    return;
  }
  e.preventDefault();
  $('screen-options').replaceChildren();
  $('screen-hint').textContent = '正在偵測螢幕…瀏覽器詢問「管理視窗」權限時，請按允許。';
  $('screen-dialog').showModal();
  try {
    if (!displays) {
      displays = await window.getScreenDetails();
      displays.addEventListener('screenschange', renderScreenOptions);
    }
    renderScreenOptions();
  } catch {
    $('screen-hint').textContent = '沒有取得「管理視窗」權限，不能指定螢幕。請點網址列左邊的圖示允許「視窗管理」後重新整理，或直接開啟，再把視窗拖到外接螢幕。';
    $('screen-options').replaceChildren(h('button', { class: 'btn', type: 'button', onclick: () => openScreen() }, '直接開啟'));
  }
});
$('screen-cancel').addEventListener('click', () => $('screen-dialog').close());

// ---------- 流程按鈕 ----------

async function setConfig(patch, message) {
  try {
    data = await call('setConfig', { patch });
    toast(message);
    render();
  } catch (err) {
    toast(err.message, 'error');
  }
}

$('sub-toggle').addEventListener('click', () => {
  const open = !data.config.submission_open;
  setConfig({ submission_open: open }, open ? '已開放投稿' : '已關閉投稿');
});

$('wall-toggle').addEventListener('click', () => {
  const open = !data.config.wall_open;
  setConfig({ wall_open: open }, open ? '作品牆已公開' : '作品牆已關閉');
});

$('vote-toggle').addEventListener('click', () => {
  const open = !data.config.voting_open;
  if (open && data.config.reveal_triggered) {
    toast('已經揭曉了，要先取消揭曉才能再開放投票', 'error');
    return;
  }
  setConfig({ voting_open: open }, open ? '已開放投票' : '已關閉投票');
});

$('reveal-btn').addEventListener('click', async () => {
  const revealed = data.config.reveal_triggered;
  if (!revealed && !confirm('確定要揭曉結果嗎？投票會同時關閉，主螢幕會開始揭曉動畫。')) return;
  try {
    data = await call(revealed ? 'resetReveal' : 'reveal');
    toast(revealed ? '已取消揭曉' : '開始揭曉');
    render();
  } catch (err) {
    toast(err.message, 'error');
  }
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

$('rules').addEventListener('submit', async (e) => {
  e.preventDefault();
  const deadline = new Date($('submission_deadline').value);
  if (isNaN(deadline)) { toast('截止時間格式不正確', 'error'); return; }
  await setConfig({
    votes_per_voter: Number($('votes_per_voter').value),
    max_works_per_submitter: Number($('max_works_per_submitter').value),
    bonus_votes: Number($('bonus_votes').value),
    submission_deadline: deadline.toISOString(),
    allow_repeat: $('allow_repeat').checked,
    luma_check: $('luma_check').checked,
  }, '規則已儲存');
  fillRules();
});

// ---------- Luma 名單 ----------

const EMAIL_RE = /[^\s,;"'<>()]+@[^\s,;"'<>()]+\.[^\s,;"'<>()]+/g;
const parseEmails = (text) => [...new Set((text.match(EMAIL_RE) || []).map((e) => e.toLowerCase()))];

$('luma-text').addEventListener('input', () => {
  const n = parseEmails($('luma-text').value).length;
  $('luma-preview').textContent = n ? `找到 ${n} 個 Email` : '';
});

$('luma').addEventListener('submit', async (e) => {
  e.preventDefault();
  const emails = parseEmails($('luma-text').value);
  if (!emails.length) { toast('沒有找到任何 Email', 'error'); return; }
  if (!confirm(`要用這 ${emails.length} 個 Email 取代目前的名單嗎？`)) return;
  try {
    const res = await call('importLuma', { entries: emails.map((email) => ({ email })) });
    toast(`已匯入 ${res.count} 筆`);
    $('luma-text').value = '';
    $('luma-preview').textContent = '';
    await load();
  } catch (err) {
    toast(err.message, 'error');
  }
});

// ---------- 新增作品 ----------

$('add').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await call('addWork', {
      title: $('add-title').value.trim(),
      author_name: $('add-author').value.trim(),
      link_url: $('add-url').value.trim(),
      category: $('add-category').value,
      is_sample: $('add-sample').checked,
    });
    toast('已新增作品');
    $('add-title').value = '';
    $('add-url').value = '';
    await load();
  } catch (err) {
    toast(err.message, 'error');
  }
});

// ---------- 啟動 ----------

if (password) load(); else showLogin();
setInterval(() => { if (password && !document.hidden && !$('panel').hidden) load(); }, 10000);
