// 部署 Apps Script 後，把 Web App 網址填在 PROD_API_URL。
const PROD_API_URL = 'https://script.google.com/macros/s/AKfycbzUWn29UIgZDWzAZh6Jp_3UBeobjO7gI7AsHsF2pucZaIqflVOHRO1VuWSa-Yw30QQCIA/exec';

/** Apps Script 的「執行項目」頁，寫入卡住時到這裡終止（要有專案權限的帳號）。 */
export const EXECUTIONS_URL = 'https://script.google.com/home/projects/1tVbVeVmTkyAPZj2uCRrAWVtAP5fEGM9t9RHbVRQwlP9OpYXDJ1UqiD1Q/executions';

/** 頒獎動畫，得獎名單用網址參數帶過去。 */
export const AWARD_URL = 'https://paul-learning.dev/award_ceremony/index.html';

const isLocal = ['localhost', '127.0.0.1'].includes(location.hostname);

export const API_URL = isLocal || !PROD_API_URL ? '/api' : PROD_API_URL;

/** 網站根目錄（所有頁面都放在同一層），給 QR Code 與分享連結用。 */
export const SITE_BASE = new URL('./', location.href).href;

export const workUrl = (id) => `${SITE_BASE}work.html?id=${encodeURIComponent(id)}`;
