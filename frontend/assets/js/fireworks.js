// 煙火引擎（Canvas 2D）＋拍手偵測（Web Audio）。
// 範例煙火：掌聲越大，一次發射的煙火越多。

const PALETTE = ['#ff6f3c', '#8fd14f', '#4da3ff', '#ffb52e', '#ffe9d6', '#ff4f8b'];

export class FireworksStage {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.rockets = [];
    this.particles = [];
    this.running = false;
    this.last = 0;
    this.resize = this.resize.bind(this);
    this.frame = this.frame.bind(this);
    window.addEventListener('resize', this.resize);
    this.resize();
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    this.dpr = dpr;
    this.w = this.canvas.clientWidth;
    this.h = this.canvas.clientHeight;
    this.canvas.width = Math.round(this.w * dpr);
    this.canvas.height = Math.round(this.h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  start() {
    if (this.running) return;
    this.resize(); // 畫布可能剛從 display:none 變成可見
    this.running = true;
    this.last = performance.now();
    requestAnimationFrame(this.frame);
  }

  stop() {
    this.running = false;
    this.rockets = [];
    this.particles = [];
    this.ctx.clearRect(0, 0, this.w, this.h);
  }

  /**
   * 發射一顆煙火。
   * @param {object} [o]
   * @param {number} [o.x] 0–1，水平位置
   * @param {number} [o.height] 0–1，爆炸高度（離頂端的比例）
   * @param {string} [o.color]
   * @param {number} [o.size] 粒子數倍率
   */
  launch(o = {}) {
    const x = (o.x ?? 0.15 + Math.random() * 0.7) * this.w;
    const targetY = (o.height ?? 0.15 + Math.random() * 0.35) * this.h;
    const color = o.color || PALETTE[Math.floor(Math.random() * PALETTE.length)];
    const speed = Math.sqrt(2 * 900 * (this.h - targetY)) * 1.02;
    this.rockets.push({ x, y: this.h + 10, vx: (Math.random() - 0.5) * 60, vy: -speed, targetY, color, size: o.size || 1 });
  }

  /** 直接在某處爆開（揭曉時用）。 */
  burst(x, y, color, size = 1) {
    const n = Math.round((70 + Math.random() * 50) * size);
    const kind = Math.random();
    for (let i = 0; i < n; i++) {
      const angle = (Math.PI * 2 * i) / n + Math.random() * 0.1;
      const ring = kind < 0.35;
      const v = (ring ? 260 : 60 + Math.random() * 260) * (0.8 + size * 0.25);
      this.particles.push({
        x, y,
        vx: Math.cos(angle) * v,
        vy: Math.sin(angle) * v,
        life: 1.3 + Math.random() * 0.9,
        age: 0,
        color: Math.random() < 0.15 ? '#fff6d8' : color,
        glitter: Math.random() < 0.3,
      });
    }
    if (this.particles.length > 4000) this.particles.splice(0, this.particles.length - 4000);
  }

  frame(now) {
    if (!this.running) return;
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    const { ctx } = this;

    // 拖尾：用半透明清除，而不是整個清空
    ctx.globalCompositeOperation = 'destination-out';
    // 透明度是整數，剩 1、2 時乘 0.78 會四捨五入回原值、永遠擦不掉，所以每 12 幀擦重一次
    this.fadeTick = (this.fadeTick || 0) + 1;
    ctx.fillStyle = this.fadeTick % 12 ? 'rgba(0,0,0,0.22)' : 'rgba(0,0,0,0.6)';
    ctx.fillRect(0, 0, this.w, this.h);
    ctx.globalCompositeOperation = 'lighter';

    for (let i = this.rockets.length - 1; i >= 0; i--) {
      const r = this.rockets[i];
      r.vy += 900 * dt;
      r.x += r.vx * dt;
      r.y += r.vy * dt;
      ctx.fillStyle = '#ffe3a1';
      ctx.fillRect(r.x - 1.5, r.y - 1.5, 3, 6);
      if (r.vy >= -40 || r.y <= r.targetY) {
        this.burst(r.x, r.y, r.color, r.size);
        this.rockets.splice(i, 1);
      }
    }

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.age += dt;
      if (p.age >= p.life) { this.particles.splice(i, 1); continue; }
      p.vx *= 1 - 1.6 * dt;
      p.vy = p.vy * (1 - 1.6 * dt) + 140 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const fade = 1 - p.age / p.life;
      if (p.glitter && Math.random() < 0.4) continue;
      ctx.globalAlpha = fade;
      ctx.fillStyle = p.color;
      const s = 1.2 + fade * 1.8;
      ctx.fillRect(p.x - s / 2, p.y - s / 2, s, s);
    }
    ctx.globalAlpha = 1;
    requestAnimationFrame(this.frame);
  }
}

/**
 * 拍手偵測：監聽麥克風音量，音量突然升高就呼叫 onClap(strength 0–1)。
 * onLevel 每格回報目前音量（0–1），給音量條用。
 */
export class ClapDetector {
  constructor({ onClap, onLevel, threshold = 0.18 } = {}) {
    this.onClap = onClap || (() => {});
    this.onLevel = onLevel || (() => {});
    this.threshold = threshold;
    this.baseline = 0.02;
    this.cooldownUntil = 0;
    this.active = false;
  }

  async start() {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    this.audio = new (window.AudioContext || window.webkitAudioContext)();
    this.audio.resume().catch(() => {}); // 自動開始時可能是暫停狀態
    const source = this.audio.createMediaStreamSource(stream);
    this.analyser = this.audio.createAnalyser();
    this.analyser.fftSize = 1024;
    source.connect(this.analyser);
    this.buf = new Float32Array(this.analyser.fftSize);
    this.active = true;
    this.tick();
  }

  tick() {
    if (!this.active) return;
    this.analyser.getFloatTimeDomainData(this.buf);
    let sum = 0;
    let peak = 0;
    for (const v of this.buf) { sum += v * v; peak = Math.max(peak, Math.abs(v)); }
    const rms = Math.sqrt(sum / this.buf.length);
    // 環境噪音基準慢慢跟上，避免整晚的人聲被當成拍手
    this.baseline = this.baseline * 0.995 + rms * 0.005;
    const level = Math.min(1, rms * 4);
    this.onLevel(level);

    const now = performance.now();
    if (peak > this.threshold && rms > this.baseline * 2.5 && now > this.cooldownUntil) {
      this.cooldownUntil = now + 120;
      this.onClap(Math.min(1, peak));
    }
    requestAnimationFrame(() => this.tick());
  }

  stop() {
    this.active = false;
    this.audio?.close();
  }
}
