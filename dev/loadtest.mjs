// 壓力測試：模擬多人同時投票與瀏覽。
// 用法：
//   node dev/loadtest.mjs --voters 75 --votes 5 --mode burst
//   node dev/loadtest.mjs --voters 75 --votes 5 --mode spread --seconds 60
// 需要投票已開放；若作品少於每人票數，請先在 Config 開 allow_repeat。
// 測試用的裝置識別一律以 loadtest- 開頭，方便事後刪除。
import { parseArgs } from 'node:util';

const { values: opt } = parseArgs({
  options: {
    api: { type: 'string', default: process.env.API || '' },
    voters: { type: 'string', default: '75' },
    votes: { type: 'string', default: '5' },
    mode: { type: 'string', default: 'burst' }, // burst：全部同時送；spread：在 seconds 秒內隨機分散
    seconds: { type: 'string', default: '60' },
    readers: { type: 'string', default: '0' }, // 同時有幾支手機在輪詢作品牆
    dup: { type: 'string', default: '0' }, // 0~1：每票有多少機率同時重送一次（模擬回應遺失後前端重送）
    run: { type: 'string', default: String(Date.now()).slice(-6) },
  },
});

const API = opt.api || (await import('../frontend/assets/js/config.js').catch(() => ({}))).API_URL;
if (!API || !API.startsWith('http')) {
  console.error('請用 --api 或 API 環境變數指定 Web App 網址');
  process.exit(1);
}
const VOTERS = Number(opt.voters);
const VOTES = Number(opt.votes);
const SPREAD_MS = Number(opt.seconds) * 1000;
const DUP = Number(opt.dup);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(method, params) {
  const t0 = performance.now();
  try {
    const res = method === 'GET'
      ? await fetch(`${API}?${new URLSearchParams(params)}`)
      : await fetch(API, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(params) });
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch { json = { ok: false, error: `HTTP_${res.status}_NON_JSON` }; }
    return { ms: performance.now() - t0, ...json };
  } catch (err) {
    return { ms: performance.now() - t0, ok: false, error: `NETWORK(${err.cause?.code || err.message})` };
  }
}

function stats(label, results) {
  const ms = results.map((r) => r.ms).sort((a, b) => a - b);
  const pct = (p) => (ms.length ? Math.round(ms[Math.min(ms.length - 1, Math.floor(ms.length * p))]) : 0);
  const byError = {};
  results.filter((r) => !r.ok).forEach((r) => { byError[r.error] = (byError[r.error] || 0) + 1; });
  console.log(`\n[${label}] ${results.length} 次請求，成功 ${results.filter((r) => r.ok).length}`);
  console.log(`  延遲 p50 ${pct(0.5)}ms  p90 ${pct(0.9)}ms  p99 ${pct(0.99)}ms  最慢 ${Math.round(ms.at(-1) || 0)}ms`);
  if (Object.keys(byError).length) console.log('  錯誤：', byError);
}

// ---------- 準備 ----------
const state = await call('GET', { action: 'state' });
const works = await call('GET', { action: 'works' });
if (!state.ok || !works.ok) { console.error('讀不到後端', state, works); process.exit(1); }
const candidates = works.data.filter((w) => !w.is_sample);
console.log(`API ${API}`);
console.log(`投票開放：${state.data.voting_open}，每人 ${state.data.votes_per_voter} 票，可重複：${state.data.allow_repeat}，作品 ${candidates.length} 件`);
if (!state.data.voting_open) { console.error('投票沒有開放，停止。'); process.exit(1); }
if (!candidates.length) { console.error('沒有可投的作品。'); process.exit(1); }
if (!state.data.allow_repeat && candidates.length < VOTES) {
  console.error(`作品只有 ${candidates.length} 件，不夠每人投 ${VOTES} 票，請開 allow_repeat。`);
  process.exit(1);
}

// ---------- 執行 ----------
const voterIds = Array.from({ length: VOTERS }, (_, i) => `loadtest-${opt.run}-${String(i).padStart(3, '0')}@example.com`);
const voteResults = [];
const readResults = [];
let done = false;
let dupSent = 0;

async function voter(id, index) {
  // 每人投 VOTES 次；allow_repeat 關閉時盡量投不同作品
  for (let v = 0; v < VOTES; v++) {
    if (opt.mode === 'spread') await sleep(Math.random() * (SPREAD_MS / VOTES));
    const work = candidates[(index + v) % candidates.length];
    const body = { action: 'vote', work_id: work.work_id, email: id, vote_id: `${id.split('@')[0]}-v${v}` };
    if (Math.random() < DUP) {
      // 同一票同時送兩次：兩個都該回成功，後端只算一票
      const [a, b] = await Promise.all([call('POST', body), call('POST', body)]);
      dupSent++;
      voteResults.push({ voter: id, vote_id: body.vote_id, ...a }, { voter: id, vote_id: body.vote_id, ...b, dup: true });
    } else {
      voteResults.push({ voter: id, vote_id: body.vote_id, ...(await call('POST', body)) });
    }
  }
}

async function reader() {
  while (!done) {
    readResults.push(await call('GET', { action: Math.random() < 0.5 ? 'works' : 'state' }));
    await sleep(3000 + Math.random() * 4000);
  }
}

console.log(`\n開始：${VOTERS} 人 × ${VOTES} 票，模式 ${opt.mode}${opt.mode === 'spread' ? `（${opt.seconds} 秒內）` : ''}，另有 ${opt.readers} 支手機輪詢${DUP ? `，約 ${Math.round(DUP * 100)}% 的票重送` : ''}`);
const t0 = performance.now();
const readers = Array.from({ length: Number(opt.readers) }, reader);
await Promise.all(voterIds.map(voter));
done = true;
await Promise.all(readers);
console.log(`總耗時 ${(performance.now() - t0) / 1000 | 0} 秒`);

stats('投票', voteResults);
if (readResults.length) stats('瀏覽', readResults);

// ---------- 核對 ----------
// 後端記到的票數應該等於成功回應的次數，且沒有人超過上限
await sleep(1000);
let recorded = 0;
let overLimit = 0;
for (let i = 0; i < voterIds.length; i += 15) {
  const batch = await Promise.all(voterIds.slice(i, i + 15).map((id) => call('POST', { action: 'myvotes', email: id })));
  batch.forEach((r) => {
    if (!r.ok) return;
    recorded += r.data.voted.length;
    if (r.data.voted.length > state.data.votes_per_voter) overLimit++;
  });
}
// 同一個 vote_id 不論送幾次都只算一票
const succeeded = new Set(voteResults.filter((r) => r.ok).map((r) => r.vote_id)).size;
if (dupSent) console.log(`\n[重送] ${dupSent} 票送了兩次`);
console.log(`\n[核對] 成功的票 ${succeeded} 張，後端記錄 ${recorded} 票，超過上限的人 ${overLimit}`);
console.log(recorded === succeeded && overLimit === 0 ? '  ✓ 票數一致' : '  ✗ 票數不一致，請檢查');
console.log(`\n測試票的 vote_id 前綴：loadtest-${opt.run}-`);
