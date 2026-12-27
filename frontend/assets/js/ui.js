/** 建立 DOM 節點；文字一律用 textContent，避免 XSS。 */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key === 'dataset') Object.assign(el.dataset, value);
    else if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (value === true) el.setAttribute(key, '');
    else el.setAttribute(key, value);
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

export const CATEGORIES = {
  fireworks: { label: '新年煙火', color: 'var(--clay)' },
  game: { label: '互動小遊戲', color: 'var(--cactus)' },
  other: { label: '其他創意', color: 'var(--plum)' },
};

export const categoryOf = (key) => CATEGORIES[key] || CATEGORIES.other;

let toastTimer;
export function toast(message, kind = 'info') {
  let el = document.querySelector('.toast');
  if (!el) {
    el = h('div', { class: 'toast', role: 'status', 'aria-live': 'polite' });
    document.body.append(el);
  }
  el.textContent = message;
  el.dataset.kind = kind;
  el.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('is-visible'), 3200);
}

/** 用 vendor/qrcode.js 產生 SVG 字串（只含網址，無使用者輸入的 HTML）。 */
export function qrSvg(text, { margin = 2 } = {}) {
  const qr = window.qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const count = qr.getModuleCount();
  const size = count + margin * 2;
  let path = '';
  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (qr.isDark(r, c)) path += `M${c + margin} ${r + margin}h1v1h-1z`;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" role="img" aria-label="QR Code"><rect width="${size}" height="${size}" fill="#fff"/><path d="${path}" fill="#141413"/></svg>`;
}

export function formatTime(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return '';
  return d.toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
}

/**
 * Claude Artifact 只准 claude.ai 自己嵌入，放進 iframe 會是空白，要改用新分頁開。
 * 例外：作者自己產生的嵌入連結（結尾是 /embed），可以照常嵌入。
 */
export function isArtifact(link) {
  try {
    const { hostname, pathname } = new URL(link);
    return /^(www\.)?claude\.(ai|site)$/.test(hostname) && !/\/embed\/?$/.test(pathname);
  } catch { return false; }
}

/** Clawd 舉手看煙火，給不能嵌入的作品當畫面。只有固定圖形，沒有使用者輸入。 */
export function clawdScene() {
  const rects = (color, list) => `<g fill="${color}">${list.map(([x, y, w, hh]) => `<rect x="${x}" y="${y}" width="${w}" height="${hh}"/>`).join('')}</g>`;
  // 三發煙火：中心、半徑、顏色；每發八道，近中心的點小、外圈的點大
  const bursts = [[30, 22, 15, '#d97757'], [92, 16, 12, '#827dbd'], [64, 9, 7, '#788c5d']].map(([cx, cy, r, color]) => rects(color,
    Array.from({ length: 8 }, (_, i) => i * Math.PI / 4).flatMap((a) => [[0.5, 2], [1, 3]].map(([k, s]) => [
      Math.round((cx + Math.cos(a) * r * k - s / 2) * 2) / 2, Math.round((cy + Math.sin(a) * r * k - s / 2) * 2) / 2, s, s]))));
  const body = rects('#d97757', [[48, 48, 27, 18], [45, 40, 3, 14], [75, 40, 3, 14], [48, 66, 3, 6], [54, 66, 3, 6], [66, 66, 3, 6], [72, 66, 3, 6]]);
  const eyes = rects('#141413', [[51, 54, 3, 3], [69, 54, 3, 3]]);
  const span = document.createElement('span');
  span.className = 'clawd-scene';
  span.innerHTML = `<svg viewBox="10 -2 102 74" shape-rendering="crispEdges" aria-hidden="true">${bursts.join('')}${body}${eyes}</svg>`;
  return span;
}

export const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** 截止時間，一律用台北時間。半夜 12 點容易看錯一天，所以補上前一天的說法。 */
export function formatDeadline(iso) {
  const d = new Date(iso);
  if (!iso || isNaN(d)) return '';
  const fmt = (date, opts) => new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', ...opts }).format(date);
  const day = (date) => fmt(date, { month: 'numeric', day: 'numeric' });
  const time = fmt(d, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const midnight = time === '00:00' ? `（${day(new Date(d - 60000))} 晚上 12 點）` : ' ';
  return `${day(d)} ${time}${midnight}`;
}
