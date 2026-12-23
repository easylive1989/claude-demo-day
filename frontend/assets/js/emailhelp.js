// 「怎麼確認報名的 Email」說明視窗。投稿頁和投票視窗共用：頁面上放一個 [data-email-help] 按鈕就會接上。
import { h } from './ui.js';

const step = (text, src, alt, width, height) => h('li', {}, text,
  h('img', { src: `assets/img/${src}`, alt, width, height, loading: 'lazy' }));

const closeBtn = h('button', { class: 'btn', type: 'button' }, '知道了');
const dialog = h('dialog', { class: 'dialog email-help', 'aria-labelledby': 'email-help-h' },
  h('h2', { id: 'email-help-h' }, '怎麼確認報名的 Email？'),
  h('ol', {},
    step('打開 Luma App 的「設定」，點「帳號設定」。', 'luma-settings.png', '設定畫面，框起來的是「帳號設定」', 812, 644),
    step('「電子郵件」就是你報名用的 Email。', 'luma-email.png', '帳號設定畫面，框起來的是「電子郵件」', 818, 512)),
  h('p', {}, h('strong', {}, '用 Apple 登入的人要注意：'),
    '這裡可能是一串 @privaterelay.appleid.com 結尾的地址。請填這個完整的地址，不是你平常用的信箱。'),
  h('p', {}, '沒有裝 App，可以到 ',
    h('a', { href: 'https://luma.com/settings', target: '_blank', rel: 'noopener noreferrer' }, 'Luma 網站的設定'),
    ' 查看。'),
  closeBtn);
document.body.append(dialog);

closeBtn.addEventListener('click', () => dialog.close());
dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); }); // 點外面也能關
document.querySelectorAll('[data-email-help]').forEach((btn) => {
  btn.addEventListener('click', () => { dialog.showModal(); dialog.scrollTop = 0; });
});
