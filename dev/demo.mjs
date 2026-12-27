// `npm run demo` 用的範例資料：固定十件投稿，只在記憶體，每次啟動都從「投稿開放中」重新開始。

const DAY_MS = 24 * 60 * 60 * 1000;
const WORKS = [
  ['台北 101 倒數煙火', '小明', 'fireworks', 20],
  ['拍手接龍', 'Amy', 'game', 150],
  ['年度回顧產生器', 'Kevin', 'other', 260],
  ['像素風跨年貪吃蛇', '阿哲', 'game', 100],
  ['河岸花火大會', 'Mina', 'fireworks', 330],
  ['許願天燈', '小安', 'other', 45],
  ['煙火節奏大師', '阿凱', 'game', 290],
  ['貓咪放煙火', 'Yuki', 'fireworks', 180],
  ['新年新希望產生器', '小芳', 'other', 60],
  ['跨年倒數打地鼠', 'Leo', 'game', 230],
];
const REVIEWED = 7; // 前 7 件審核通過，後 3 件留著待審
// 每一列是一位來賓投的作品（WORKS 的索引），後台才有名次可看
const VOTES = [[0, 1, 4], [0, 4], [0, 1, 2], [0, 4, 5], [0, 3, 4], [0, 1], [2, 4, 6], [0, 1, 4], [0, 1]];

/** 名單上的 Email：guest1～guest20 沒投過票也沒投過稿，留給使用者試。 */
export function seedDemo(env, base) {
  const post = (body) => {
    const res = JSON.parse(env.context.doPost({ postData: { contents: JSON.stringify(body) } }).getContent());
    if (!res.ok) throw new Error(`範例資料建立失敗：${res.message}`);
    return res.data;
  };
  const admin = (op, extra) => post({ action: 'admin', password: 'admin', op, ...extra });
  const email = (kind, i) => `${kind}${i + 1}@example.com`;

  const people = (kind, n) => Array.from({ length: n }, (_, i) => ({ email: email(kind, i), name: '範例來賓' }));
  admin('importLuma', { entries: [...people('guest', 20), ...people('author', WORKS.length), ...people('voter', VOTES.length)] });
  admin('setConfig', {
    patch: {
      submission_deadline: new Date(Date.now() + 7 * DAY_MS).toISOString(),
      wall_opens_at: new Date(Date.now() + 8 * DAY_MS).toISOString(),
      voting_opens_at: new Date(Date.now() + 8 * DAY_MS + 20 * 60000).toISOString(),
      voting_closes_at: new Date(Date.now() + 8 * DAY_MS + 45 * 60000).toISOString(),
      max_works_per_submitter: 1,
      submission_open: true,
      voting_open: true,
    },
  });
  const ids = WORKS.map(([title, name, category, hue], i) => post({
    action: 'submit', title, name, category, email: email('author', i), link_url: `${base}/demo-works/${hue}`,
  }).work_id);
  ids.slice(0, REVIEWED).forEach((id) => admin('updateWork', { work_id: id, patch: { status: 'published' } }));
  VOTES.forEach((picks, i) => picks.forEach((w) => post({ action: 'vote', email: email('voter', i), work_id: ids[w] })));
  admin('setConfig', { patch: { voting_open: false } });
}

/** 範例作品：一頁會自動放煙火的 canvas，hue 決定顏色。 */
export function demoWorkHtml(hue) {
  return `<!DOCTYPE html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>範例煙火</title><style>body{margin:0;background:#0b1026;overflow:hidden}canvas{display:block}</style><canvas></canvas><script>
const c = document.querySelector('canvas'), x = c.getContext('2d');
let dots = [], frame = 0;
const fit = () => { c.width = innerWidth; c.height = innerHeight; };
const burst = (px, py) => {
  const h = ${Number(hue) || 0} + Math.random() * 60;
  for (let i = 0; i < 90; i++) {
    const a = Math.random() * 6.283, v = Math.random() * 4 + 1;
    dots.push({ x: px, y: py, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 1, h });
  }
};
const tick = () => {
  x.fillStyle = 'rgba(11,16,38,.2)'; x.fillRect(0, 0, c.width, c.height);
  if (frame++ % 50 === 0) burst(c.width * (.2 + Math.random() * .6), c.height * (.2 + Math.random() * .35));
  dots = dots.filter((d) => (d.life -= .013) > 0);
  for (const d of dots) {
    d.x += d.vx; d.y += d.vy; d.vx *= .98; d.vy = d.vy * .98 + .03;
    x.fillStyle = 'hsla(' + d.h + ',95%,70%,' + d.life + ')'; x.fillRect(d.x, d.y, 3, 3);
  }
  requestAnimationFrame(tick);
};
addEventListener('resize', fit); addEventListener('pointerdown', (e) => burst(e.clientX, e.clientY));
fit(); tick();
</script></html>`;
}
