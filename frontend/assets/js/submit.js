import './emailhelp.js';
import { apiGet, apiPost } from './api.js';
import { workUrl } from './config.js';
import { qrSvg, toast, isArtifact } from './ui.js';

const PROFILE_KEY = 'demoday.profile';
const ATTEMPT_KEY = 'demoday.submitting';
const REPLY_TIMEOUT = 20000; // 一次最多等多久，超過就重送
const GIVE_UP_AFTER = 5 * 60000; // Apps Script 卡住的執行最長 6 分鐘，多半在這之前會恢復
const form = document.getElementById('submit-form');
const btn = document.getElementById('submit-btn');
const formError = document.getElementById('form-error');
const queueNote = document.getElementById('queue-note');

let rejectedEmail = ''; // 後端說不在 Luma 名單的 Email；改掉之前錯誤要一直留著
let rejectedMessage = '';

const fields = {
  title: { el: form.title, check: (v) => (!v ? '請填寫作品名稱' : '') },
  name: { el: form.name, check: (v) => (!v ? '請填寫姓名或暱稱' : '') },
  email: {
    el: form.email,
    check: (v) => (!v ? '請填寫 Email' : /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? (v.toLowerCase() === rejectedEmail ? rejectedMessage : '')
      : 'Email 格式不正確'),
  },
  link_url: {
    el: form.link_url,
    check: (v) => (!v ? '請貼上作品網址'
      : /^https?:\/\/[^\s/?#]+\.[^\s/?#]+\S*$/i.test(v) ? '' : '網址要以 http:// 或 https:// 開頭'),
  },
};

function setError(key, message) {
  const { el } = fields[key];
  el.setAttribute('aria-invalid', message ? 'true' : 'false');
  document.getElementById(`${key}-error`).textContent = message;
}

function validate() {
  let first = null;
  for (const [key, f] of Object.entries(fields)) {
    const msg = f.check(f.el.value.trim());
    setError(key, msg);
    if (msg && !first) first = f.el;
  }
  if (first) first.focus();
  return !first;
}

for (const [key, f] of Object.entries(fields)) {
  const described = f.el.getAttribute('aria-describedby');
  f.el.setAttribute('aria-describedby', [described, `${key}-error`].filter(Boolean).join(' '));
  f.el.addEventListener('blur', () => {
    if (f.el.value.trim()) setError(key, f.check(f.el.value.trim()));
  });
  // 已經標錯的欄位邊打邊檢查，改對了立刻清掉；還沒標錯的不打擾
  f.el.addEventListener('input', () => {
    if (f.el.getAttribute('aria-invalid') === 'true') setError(key, f.check(f.el.value.trim()));
  });
}

// 貼上 Artifact 連結時提醒先開分享，不然別人打不開
const artifactNote = document.getElementById('artifact-note');
const updateArtifactNote = () => { artifactNote.hidden = !isArtifact(form.link_url.value.trim()); };
form.link_url.addEventListener('input', updateArtifactNote);
updateArtifactNote();

// 記住上次填的姓名與 Email，投第二件比較快
try {
  const profile = JSON.parse(localStorage.getItem(PROFILE_KEY) || '{}');
  if (profile.name) form.name.value = profile.name;
  if (profile.email) form.email.value = profile.email;
} catch { /* ignore */ }

function showClosed(message) {
  const closed = document.getElementById('closed');
  closed.textContent = message;
  closed.hidden = false;
  form.hidden = true;
}

apiGet('state').then((state) => {
  if (!state.submission_open) showClosed(`投稿已截止。${state.wall_open ? '你還是可以到作品牆試玩和投票。' : ''}`);
}).catch(() => { /* 讀不到狀態時仍允許送出，由後端把關 */ });

/**
 * 同樣的內容重送時沿用同一個編號，後端才知道是同一件，不會寫兩次。
 * 存在瀏覽器裡，重新整理後再送也算同一件；投稿成功就清掉。
 */
function submitIdFor(payload) {
  const content = JSON.stringify(payload);
  try {
    const saved = JSON.parse(localStorage.getItem(ATTEMPT_KEY) || 'null');
    if (saved && saved.content === content) return saved.id;
  } catch { /* ignore */ }
  const id = Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, '0')).join('');
  try { localStorage.setItem(ATTEMPT_KEY, JSON.stringify({ id, content })); } catch { /* ignore */ }
  return id;
}

/** 後端忙碌或沒有回應時自動重送，直到成功、被拒絕或等太久。 */
async function sendUntilDone(payload) {
  const body = { ...payload, submit_id: submitIdFor(payload) };
  const deadline = Date.now() + GIVE_UP_AFTER;
  for (;;) {
    try {
      return await apiPost(body, { timeout: REPLY_TIMEOUT });
    } catch (err) {
      if (err.code !== 'BUSY' && err.code !== 'NETWORK') throw err;
      if (!navigator.onLine) throw err;
      if (Date.now() > deadline) {
        err.message = '等了 5 分鐘還是送不出去。你填的內容都還在，請稍後再按一次「送出作品」，不會重複投稿。';
        throw err;
      }
      queueNote.hidden = false;
      await new Promise((r) => setTimeout(r, 2000 + Math.random() * 2000));
    }
  }
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  formError.hidden = true;
  rejectedEmail = ''; // 名單可能剛補上，同一個 Email 允許再送
  if (!validate()) return;

  const payload = {
    action: 'submit',
    title: form.title.value.trim(),
    name: form.name.value.trim(),
    email: form.email.value.trim(),
    link_url: form.link_url.value.trim(),
    category: form.category.value,
  };
  btn.disabled = true;
  btn.textContent = '送出中…';
  // 送出期間鎖住欄位，避免等待時改了內容、送出的卻是舊的
  const controls = [...form.elements].filter((el) => el !== btn && !el.disabled);
  for (const el of controls) el.disabled = true;
  try {
    const result = await sendUntilDone(payload);
    try {
      localStorage.removeItem(ATTEMPT_KEY);
      localStorage.setItem(PROFILE_KEY, JSON.stringify({ name: payload.name, email: payload.email }));
    } catch { /* ignore */ }
    showSuccess(result);
  } catch (err) {
    for (const el of controls) el.disabled = false; // 先解鎖才能把焦點移到出錯的欄位
    if (err.code === 'SUBMISSION_CLOSED') {
      showClosed('投稿已截止。');
    } else if (err.code === 'NOT_REGISTERED') {
      rejectedEmail = payload.email.toLowerCase();
      rejectedMessage = err.message;
      setError('email', fields.email.check(form.email.value.trim()));
      form.email.focus();
    } else {
      formError.textContent = err.message;
      formError.hidden = false;
      formError.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  } finally {
    for (const el of controls) el.disabled = false;
    queueNote.hidden = true;
    btn.disabled = false;
    btn.textContent = '送出作品';
  }
});

function showSuccess(result) {
  const url = workUrl(result.work_id);
  document.getElementById('success-qr').innerHTML = qrSvg(url);
  const link = document.getElementById('success-link');
  link.href = url;
  link.textContent = url;
  document.getElementById('success-open').href = url;
  document.getElementById('form-section').hidden = true;
  document.getElementById('success-section').hidden = false;
  window.scrollTo({ top: 0 });
  toast('投稿成功');
}

document.getElementById('again-btn').addEventListener('click', () => {
  form.title.value = '';
  form.link_url.value = '';
  updateArtifactNote();
  document.getElementById('success-section').hidden = true;
  document.getElementById('form-section').hidden = false;
  form.title.focus();
});
