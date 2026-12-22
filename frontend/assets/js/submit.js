import { apiGet, apiPost } from './api.js';
import { workUrl } from './config.js';
import { qrSvg, toast } from './ui.js';

const PROFILE_KEY = 'demoday.profile';
const form = document.getElementById('submit-form');
const btn = document.getElementById('submit-btn');
const formError = document.getElementById('form-error');

const fields = {
  title: { el: form.title, check: (v) => (!v ? '請填寫作品名稱' : '') },
  name: { el: form.name, check: (v) => (!v ? '請填寫姓名或暱稱' : '') },
  email: {
    el: form.email,
    check: (v) => (!v ? '請填寫 Email' : /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? '' : 'Email 格式不正確'),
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
  f.el.addEventListener('blur', () => {
    if (f.el.value.trim()) setError(key, f.check(f.el.value.trim()));
  });
}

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

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  formError.hidden = true;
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
  try {
    const result = await apiPost(payload);
    localStorage.setItem(PROFILE_KEY, JSON.stringify({ name: payload.name, email: payload.email }));
    showSuccess(result);
  } catch (err) {
    if (err.code === 'SUBMISSION_CLOSED') {
      showClosed('投稿已截止。');
    } else {
      formError.textContent = err.message;
      formError.hidden = false;
      formError.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  } finally {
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
  document.getElementById('success-section').hidden = true;
  document.getElementById('form-section').hidden = false;
  form.title.focus();
});
