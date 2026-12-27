// 本機開發伺服器：提供 frontend/ 靜態檔，並把 /api 交給模擬的 Apps Script 後端。
// 資料存在 dev/data.json；本機後台密碼是 admin。
// DEMO=1（npm run demo）改用範例資料，只存在記憶體，不讀寫 dev/data.json。
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGasEnv } from '../test/gas-env.mjs';
import { seedDemo, demoWorkHtml } from './demo.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FRONTEND = path.join(ROOT, 'frontend');
const CONFIG_JS = path.join(FRONTEND, 'assets/js/config.js');
const PORT = Number(process.env.PORT || 8787);
const DEMO = process.env.DEMO === '1';
const LATENCY_MS = Number(process.env.LATENCY_MS || 300); // 模擬 Apps Script 的延遲

const env = createGasEnv({
  persistPath: DEMO ? undefined : path.join(ROOT, 'dev/data.json'),
  properties: { ADMIN_PASSWORD: 'admin' },
});
env.context.setup();
if (DEMO) seedDemo(env, `http://127.0.0.1:${PORT}`);

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname === '/api') {
    await sleep(LATENCY_MS);
    let out;
    if (req.method === 'POST') {
      let body = '';
      try {
        for await (const chunk of req) body += chunk;
      } catch { return; } // 瀏覽器換頁時中斷請求，不要讓伺服器跟著結束
      out = env.context.doPost({ postData: { contents: body } });
    } else {
      out = env.context.doGet({ parameter: Object.fromEntries(url.searchParams) });
    }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(out.getContent());
    return;
  }

  if (DEMO && url.pathname.startsWith('/demo-works/')) {
    res.writeHead(200, { 'Content-Type': TYPES['.html'] });
    res.end(demoWorkHtml(url.pathname.split('/').pop()));
    return;
  }

  // 範例作品的網址是 127.0.0.1，頁面也要用同一個主機：
  // 不同主機的 iframe 在 Chrome 的手機模擬模式會算錯寬度，畫面只剩一半
  if (DEMO && req.headers.host === `localhost:${PORT}`) {
    res.writeHead(302, { Location: `http://127.0.0.1:${PORT}${req.url}` });
    res.end();
    return;
  }

  let file = path.normalize(path.join(FRONTEND, decodeURIComponent(url.pathname)));
  if (!file.startsWith(FRONTEND)) { res.writeHead(403); res.end(); return; }
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (!fs.existsSync(file)) { res.writeHead(404); res.end('Not found'); return; }
  res.writeHead(200, {
    'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream',
    'Cache-Control': 'no-store',
  });
  if (file === CONFIG_JS) {
    // 不管用哪個網址打開本機伺服器（例如手機用區網 IP），都不能連到正式後端
    res.end(fs.readFileSync(file, 'utf8').replace(/^const PROD_API_URL = .*$/m, "const PROD_API_URL = '';"));
    return;
  }
  fs.createReadStream(file).pipe(res);
});

server.listen(PORT, () => {
  console.log(`Demo Day dev server: http://localhost:${PORT}  (後台密碼 admin)`);
  if (DEMO) {
    console.log(`
  作品牆    http://127.0.0.1:${PORT}/
  投稿頁    http://127.0.0.1:${PORT}/submit.html
  管理後台  http://127.0.0.1:${PORT}/admin.html   密碼 admin，在這裡切換階段
  主螢幕    http://127.0.0.1:${PORT}/screen.html

  投稿和投票用的 Email：guest1@example.com 到 guest20@example.com
  範例資料只在記憶體，按 Ctrl+C 結束後就清空，不會連到正式的 Google Sheet。
`);
  }
});
