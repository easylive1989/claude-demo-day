// 本機開發伺服器：提供 frontend/ 靜態檔，並把 /api 交給模擬的 Apps Script 後端。
// 資料存在 dev/data.json；本機後台密碼是 admin。
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGasEnv } from '../test/gas-env.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FRONTEND = path.join(ROOT, 'frontend');
const PORT = Number(process.env.PORT || 8787);
const LATENCY_MS = Number(process.env.LATENCY_MS || 300); // 模擬 Apps Script 的延遲

const env = createGasEnv({
  persistPath: path.join(ROOT, 'dev/data.json'),
  properties: { ADMIN_PASSWORD: 'admin' },
});
env.context.setup();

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

  let file = path.normalize(path.join(FRONTEND, decodeURIComponent(url.pathname)));
  if (!file.startsWith(FRONTEND)) { res.writeHead(403); res.end(); return; }
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (!fs.existsSync(file)) { res.writeHead(404); res.end('Not found'); return; }
  res.writeHead(200, {
    'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream',
    'Cache-Control': 'no-store',
  });
  fs.createReadStream(file).pipe(res);
});

server.listen(PORT, () => {
  console.log(`Demo Day dev server: http://localhost:${PORT}  (後台密碼 admin)`);
});
