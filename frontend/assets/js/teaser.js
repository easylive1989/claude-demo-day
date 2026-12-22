// 作品牆未公開時的插圖：作品還在發射筒裡，偶爾試放一發，炸開是問號。
// 夜景與發射筒是 SVG，煙火畫在兩者之間的 canvas；每一幀都從時間重新算位置，不會留下殘影。
import { prefersReducedMotion } from './ui.js';

const TUBES = [
  { x: 392, h: 84, color: '#6a9bcc' },
  { x: 462, h: 104, color: '#788c5d' },
  { x: 532, h: 92, color: '#d97757' },
  { x: 602, h: 110, color: '#cbcadb' },
  { x: 672, h: 88, color: '#bcd1ca' },
];
const FIRE = ['#ff5f95', '#a6de62', '#ff8a4c', '#62b0ff', '#ffc857'];
const GROUND = 430;
const RISE = 1.15; // 升空秒數
const LIFE = 2.6; // 炸開後停留秒數

// ---------- 場景 ----------

function tower101(cx, base) {
  let y = base;
  let d = `M${cx - 30} ${y}L${cx - 24} ${y - 62}H${cx + 24}L${cx + 30} ${y}Z`;
  y -= 62;
  for (let i = 0; i < 8; i++) {
    d += `M${cx - 17} ${y}L${cx - 23} ${y - 19}H${cx + 23}L${cx + 17} ${y}Z`;
    y -= 19;
  }
  return `${d}M${cx - 13} ${y}V${y - 12}H${cx + 13}V${y}ZM${cx - 6} ${y - 12}V${y - 24}H${cx + 6}V${y - 12}ZM${cx - 1.5} ${y - 24}V${y - 58}H${cx + 1.5}V${y - 24}Z`;
}

function skyline() {
  // 固定的樓高，每次看到的都是同一座城市
  const heights = [46, 70, 38, 92, 58, 80, 44, 66, 100, 52, 74, 40, 62, 0, 0, 56, 84, 48, 72, 36, 94, 60, 42, 78, 54, 68];
  let blocks = '';
  let windows = '';
  heights.forEach((h, i) => {
    if (!h) return;
    const x = i * 42;
    const w = 36 + (i % 3) * 3;
    blocks += `<rect x="${x}" y="${GROUND - h}" width="${w}" height="${h}"/>`;
    for (let r = 0; r < Math.floor(h / 16); r++) {
      for (let c = 0; c < 3; c++) {
        if ((i * 7 + r * 5 + c * 3) % 4) continue;
        windows += `<rect x="${x + 7 + c * 10}" y="${GROUND - h + 9 + r * 15}" width="4" height="6" class="${(i + r) % 5 ? '' : 'blink'}"/>`;
      }
    }
  });
  return `<g fill="#30302e">${blocks}<path d="${tower101(588, GROUND)}"/></g><g fill="#f0c9a0" opacity=".75">${windows}</g>`;
}

function tube({ x, h, color }, i) {
  const top = GROUND + 22 - h;
  return `<g class="tube" data-tube="${i}">
    <path d="M${x + 20} ${top - 1}q10 -14 2 -24" fill="none" stroke="#c9c6ba" stroke-width="2" stroke-linecap="round"/>
    <circle class="ember" cx="${x + 22}" cy="${top - 25}" r="3.4" fill="#ffc857" style="animation-delay:${i * -0.7}s"/>
    <rect x="${x}" y="${top}" width="40" height="${h}" rx="4" fill="${color}"/>
    <rect x="${x - 3}" y="${top - 3}" width="46" height="11" rx="4" fill="#faf9f5"/>
    <rect x="${x + 7}" y="${top + 24}" width="26" height="30" rx="3" fill="#faf9f5"/>
    <text x="${x + 20}" y="${top + 47}" text-anchor="middle" font-size="22" font-weight="700" fill="#141413">?</text>
  </g>`;
}

const VIEW = 'viewBox="0 0 1080 480" preserveAspectRatio="xMidYMax slice"';
const SCENE = `
  <svg class="teaser-layer" ${VIEW} aria-hidden="true">
    <path d="M0 372Q140 300 290 352T560 330T830 346T1080 306V480H0Z" fill="#1f1e1d"/>
  </svg>
  <canvas class="teaser-layer"></canvas>
  <svg class="teaser-layer" ${VIEW} role="img" aria-label="台北夜景前排著五支還沒點燃的煙火筒，每支都貼著問號">
    ${skyline()}
    <rect y="${GROUND}" width="1080" height="50" fill="#141413"/>
    ${TUBES.map(tube).join('')}
    <rect x="366" y="${GROUND + 8}" width="372" height="18" rx="3" fill="#4a4945"/>
  </svg>`;

// ---------- 煙火形狀（以 1 為半徑的點） ----------

function questionMark() {
  const c = document.createElement('canvas');
  c.width = 80; c.height = 100;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.font = '700 96px Helvetica, Arial, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('?', 40, 54);
  const { data } = g.getImageData(0, 0, 80, 100);
  const points = [];
  for (let y = 2; y < 100; y += 5) {
    for (let x = 2; x < 80; x += 5) {
      if (data[(y * 80 + x) * 4 + 3] > 128) points.push([(x - 40) / 46, (y - 52) / 46]);
    }
  }
  return points;
}

function peony() {
  return Array.from({ length: 130 }, () => {
    const a = Math.random() * Math.PI * 2;
    const r = Math.sqrt(Math.random());
    return [Math.cos(a) * r, Math.sin(a) * r];
  });
}

// ---------- 動畫 ----------

export function mountTeaser(root) {
  root.innerHTML = SCENE;
  const canvas = root.querySelector('canvas');
  const ctx = canvas.getContext('2d');
  const tubes = [...root.querySelectorAll('.tube')];
  const mark = questionMark();
  const still = prefersReducedMotion();
  let shots = [];
  let count = 0;
  let w = 0;
  let h = 0;
  let raf = 0;
  let nextAuto = 0;
  let visible = true;

  function resize() {
    const dpr = Math.min(2, devicePixelRatio || 1);
    w = root.clientWidth; h = root.clientHeight;
    canvas.width = w * dpr; canvas.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (still) drawStill();
  }

  function mouth(i) {
    const box = root.getBoundingClientRect();
    const r = tubes[i].querySelector('rect').getBoundingClientRect();
    return [r.left + r.width / 2 - box.left, r.top - box.top];
  }

  function launch(tx, ty) {
    if (still || !w) return;
    const n = count++;
    let i = (n * 2 + 2) % tubes.length;
    if (tx === undefined) {
      tx = w * (0.22 + Math.random() * 0.56);
      ty = h * (0.27 + Math.random() * 0.1);
    } else {
      const d = tubes.map((_, k) => Math.abs(mouth(k)[0] - tx));
      i = d.indexOf(Math.min(...d));
    }
    const [x, y] = mouth(i);
    tubes[i].classList.remove('is-firing');
    tubes[i].getBoundingClientRect(); // 重新觸發動畫
    tubes[i].classList.add('is-firing');
    const isMark = n % 2 === 0;
    shots.push({
      x, y, tx, ty: Math.min(ty, h * 0.55),
      at: performance.now() / 1000,
      color: FIRE[i],
      points: isMark ? mark : peony(),
      size: Math.min(w, h) * (isMark ? 0.25 : 0.3),
      isMark,
    });
    if (shots.length > 10) shots.shift();
  }

  function drawBurst(s, t) {
    const open = (v) => 1 - Math.pow(1 - Math.min(1, Math.max(0, v) / 0.9), 4);
    const now = open(t);
    const before = open(t - 0.07);
    const fall = (v) => Math.max(0, v - 0.9) ** 2 * s.size * 0.22;
    const fade = Math.min(1, (LIFE - t) / 1.1);
    s.points.forEach(([px, py], i) => {
      const twinkle = t > 1.2 ? 0.55 + 0.45 * Math.sin(t * 16 + i * 2.4) : 1;
      ctx.globalAlpha = Math.max(0, fade * twinkle);
      ctx.strokeStyle = i % 6 === 0 ? '#fff3dc' : s.color;
      ctx.lineWidth = s.isMark ? 3.4 : 2.4;
      ctx.beginPath();
      ctx.moveTo(s.tx + px * s.size * before, s.ty + py * s.size * before + fall(t - 0.07));
      ctx.lineTo(s.tx + px * s.size * now + 0.1, s.ty + py * s.size * now + fall(t));
      ctx.stroke();
    });
    ctx.globalAlpha = 1;
  }

  function drawRocket(s, t) {
    const at = (v) => {
      const p = 1 - Math.pow(1 - Math.max(0, v) / RISE, 2);
      return [s.x + (s.tx - s.x) * p, s.y + (s.ty - s.y) * p];
    };
    for (let k = 0; k < 9; k++) {
      const [x, y] = at(t - k * 0.022);
      ctx.globalAlpha = 1 - k / 9;
      ctx.fillStyle = k ? '#ffc857' : '#fff3dc';
      const r = 2.4 - k * 0.2;
      ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function begin() {
    ctx.clearRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
  }

  function drawStill() {
    begin();
    drawBurst({ points: mark, tx: w * 0.5, ty: h * 0.27, size: Math.min(w, h) * 0.25, color: FIRE[2], isMark: true }, 1);
  }

  function frame(ms) {
    const now = ms / 1000;
    if (now > nextAuto) {
      if (nextAuto) launch();
      nextAuto = now + (nextAuto ? 2.8 : 0.4);
    }
    begin();
    shots = shots.filter((s) => now - s.at < RISE + LIFE);
    shots.forEach((s) => {
      const t = now - s.at;
      if (t < RISE) drawRocket(s, t); else drawBurst(s, t - RISE);
    });
    raf = requestAnimationFrame(frame);
  }

  function update() {
    cancelAnimationFrame(raf);
    if (!still && visible && !document.hidden) raf = requestAnimationFrame(frame);
  }

  const onTap = (e) => {
    const box = root.getBoundingClientRect();
    launch(e.clientX - box.left, e.clientY - box.top);
  };
  const sizes = new ResizeObserver(resize);
  const seen = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; update(); });
  sizes.observe(root);
  seen.observe(root);
  root.addEventListener('click', onTap);
  document.addEventListener('visibilitychange', update);
  resize();
  update();

  return {
    launch: () => launch(),
    canLaunch: !still,
    destroy() {
      cancelAnimationFrame(raf);
      sizes.disconnect();
      seen.disconnect();
      root.removeEventListener('click', onTap);
      document.removeEventListener('visibilitychange', update);
      root.replaceChildren();
    },
  };
}
