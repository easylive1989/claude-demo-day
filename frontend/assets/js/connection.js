// 連線失敗或逾時就顯示「連線不穩」，下次成功連上後端才收起來。
// 由 api.js 發出的 api-connection 事件驅動；要顯示的頁面 import 這支就好。
import { h } from './ui.js';

const notice = h('div', { class: 'connection-notice', role: 'status' });
// 作品頁下方有投票列，放在頁首的標題和按鈕中間；其他頁固定在畫面底部
if (document.body.classList.contains('is-work')) document.querySelector('.site-header .brand').after(notice);
else document.body.append(notice);

function show(unstable) {
  notice.textContent = unstable ? '連線不穩' : '';
  notice.classList.toggle('is-visible', unstable);
}

addEventListener('api-connection', (e) => show(!e.detail.ok));
addEventListener('offline', () => show(true));
if (navigator.onLine === false) show(true);
