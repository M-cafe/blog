/**
 * 《借风》Canvas 2D 渲染器：侧视长卷、手绘线、纸色、风场流线、种子与四季生长。
 * 只使用原生 Canvas 2D 与程序化图形；无外部图片/字体/网络资源。
 */

import { CEILING_Y } from './constants.js';
import { clamp, lerp, smooth01, hash2, createRng, rngRange } from './rng.js';
import { heightAt, surfaceAt, materialAt, sampleWind, daylightAt, skyPhase, inThermal, inCloud, inShelf } from './maps.js';

const TAU = Math.PI * 2;
// 风丝相邻两段方向变化超过此角度（弧度）就截断尾迹，避免急转弯处出现尖角
const MAX_WIND_TURN = 0.7;

/* ------------------------------ 颜色 ------------------------------ */

function rgb(hex) {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
function mixColor(a, b, t) {
  const k = clamp(t, 0, 1);
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
}
function css(c, alpha = 1) {
  return `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${alpha})`;
}

/** 天色关键帧：0 午后 → 0.36 金色 → 0.64 暮色 → 0.88/1 星夜。 */
const SKY_KEYS = [
  {
    p: 0,
    top: rgb('#7fa0a5'), mid: rgb('#a6bfbd'), low: rgb('#cbd8d2'),
    ink: rgb('#1d2b30'), inkSoft: rgb('#4c5f65'),
    sun: rgb('#f5e8bd'), cloud: rgb('#f7f4ea'), cloudShade: rgb('#d2d6c9'),
    far: rgb('#9db5b4'), midHill: rgb('#86a29f'), nearHill: rgb('#6f8f86'),
    loam: rgb('#c5d2aa'), wet: rgb('#90a893'), rock: rgb('#c0c6c1'), rockDark: rgb('#99a39f'),
    water: rgb('#9cbfc4'), waterDeep: rgb('#5f8c96'), waterLight: rgb('#e6f0eb'),
    tree: rgb('#4b6d5a'), treeDark: rgb('#2f5042'), trunk: rgb('#4b4738'),
    house: rgb('#efe4cd'), roof: rgb('#77594a'), window: rgb('#e9b95a'),
    grass: rgb('#4b6d5a'), flower: rgb('#e3ac1b'), seed: rgb('#2c3d42'),
    earth: rgb('#d3ccb8'), earthDeep: rgb('#b3a992'), seedGlow: rgb('#fff6df'),
    fluff: rgb('#f8f5ec'), fluffShade: rgb('#d8ded4'), windLight: rgb('#fafcf8'),
  },
  {
    p: 0.36,
    top: rgb('#6b8fa0'), mid: rgb('#d6bb98'), low: rgb('#f4c987'),
    ink: rgb('#2b3036'), inkSoft: rgb('#5d5657'),
    sun: rgb('#f29b4f'), cloud: rgb('#f8e6c8'), cloudShade: rgb('#d5ae93'),
    far: rgb('#a3b4b8'), midHill: rgb('#859ba3'), nearHill: rgb('#687f86'),
    loam: rgb('#c7c39c'), wet: rgb('#8f9e92'), rock: rgb('#c0b9ae'), rockDark: rgb('#99928a'),
    water: rgb('#a4b8b9'), waterDeep: rgb('#63808f'), waterLight: rgb('#f5dcb8'),
    tree: rgb('#55725d'), treeDark: rgb('#385646'), trunk: rgb('#57493f'),
    house: rgb('#f1d8b8'), roof: rgb('#7c5547'), window: rgb('#f1b25e'),
    grass: rgb('#6f8964'), flower: rgb('#e3ac1b'), seed: rgb('#3a3b39'),
    earth: rgb('#cdbfa6'), earthDeep: rgb('#ab9a82'), seedGlow: rgb('#ffefd2'),
    fluff: rgb('#fbf2df'), fluffShade: rgb('#e0cdb4'), windLight: rgb('#faf6ea'),
  },
  {
    p: 0.64,
    top: rgb('#3b4f6d'), mid: rgb('#846f88'), low: rgb('#de947c'),
    ink: rgb('#1f2a3c'), inkSoft: rgb('#5d657c'),
    sun: rgb('#e37a62'), cloud: rgb('#d9a49b'), cloudShade: rgb('#8a7188'),
    far: rgb('#6b718d'), midHill: rgb('#565c7c'), nearHill: rgb('#444b68'),
    loam: rgb('#8f9494'), wet: rgb('#667b84'), rock: rgb('#7c8792'), rockDark: rgb('#5e6a77'),
    water: rgb('#667e9a'), waterDeep: rgb('#3f587a'), waterLight: rgb('#e6b49d'),
    tree: rgb('#3d545a'), treeDark: rgb('#293c44'), trunk: rgb('#3f3938'),
    house: rgb('#c9b2a4'), roof: rgb('#5d4347'), window: rgb('#f0b25c'),
    grass: rgb('#465a5a'), flower: rgb('#d9a05f'), seed: rgb('#26303e'),
    earth: rgb('#5a545e'), earthDeep: rgb('#3d3742'), seedGlow: rgb('#ffe3cc'),
    fluff: rgb('#ecdcd6'), fluffShade: rgb('#bfaeb0'), windLight: rgb('#f0e8e2'),
  },
  {
    p: 0.88,
    top: rgb('#0a1420'), mid: rgb('#172c37'), low: rgb('#2a4450'),
    ink: rgb('#dde8ea'), inkSoft: rgb('#9db4bc'),
    sun: rgb('#e8e2ce'), cloud: rgb('#2e4557'), cloudShade: rgb('#1b2d3e'),
    far: rgb('#223b47'), midHill: rgb('#1a3340'), nearHill: rgb('#142b36'),
    loam: rgb('#23363c'), wet: rgb('#173243'), rock: rgb('#2c3c4c'), rockDark: rgb('#1f2e3b'),
    water: rgb('#22405c'), waterDeep: rgb('#11273f'), waterLight: rgb('#7e9cb0'),
    tree: rgb('#152c34'), treeDark: rgb('#0e2029'), trunk: rgb('#1b252d'),
    house: rgb('#4e5d6b'), roof: rgb('#2a3845'), window: rgb('#f0c56b'),
    grass: rgb('#2b4748'), flower: rgb('#d9c690'), seed: rgb('#d8e2e2'),
    earth: rgb('#13232d'), earthDeep: rgb('#0b161e'), seedGlow: rgb('#b9d6ea'),
    fluff: rgb('#d8e3e8'), fluffShade: rgb('#9fb6c2'), windLight: rgb('#d6e3e8'),
  },
  {
    p: 1,
    top: rgb('#0c1722'), mid: rgb('#1f3640'), low: rgb('#33505a'),
    ink: rgb('#e6efee'), inkSoft: rgb('#a9bfc2'),
    sun: rgb('#e8e2ce'), cloud: rgb('#243a4b'), cloudShade: rgb('#152636'),
    far: rgb('#2a4550'), midHill: rgb('#213a45'), nearHill: rgb('#1a303a'),
    loam: rgb('#1e3a3d'), wet: rgb('#163640'), rock: rgb('#2a3f4b'), rockDark: rgb('#1d303b'),
    water: rgb('#1d3852'), waterDeep: rgb('#0e2237'), waterLight: rgb('#6f8ea4'),
    tree: rgb('#11262e'), treeDark: rgb('#0b1b23'), trunk: rgb('#141f27'),
    house: rgb('#42525f'), roof: rgb('#23313e'), window: rgb('#efc56b'),
    grass: rgb('#25484a'), flower: rgb('#d8c790'), seed: rgb('#d5e0e1'),
    earth: rgb('#10222b'), earthDeep: rgb('#0a181f'), seedGlow: rgb('#b9d6ea'),
    fluff: rgb('#dfeaf0'), fluffShade: rgb('#a5bcc8'), windLight: rgb('#d6e3e8'),
  },
];

const PALETTE_KEYS = Object.keys(SKY_KEYS[0]).filter((k) => k !== 'p');

function paletteAt(phase) {
  const p = clamp(phase, 0, 1);
  let a = SKY_KEYS[0];
  let b = SKY_KEYS[SKY_KEYS.length - 1];
  for (let i = 0; i < SKY_KEYS.length - 1; i += 1) {
    if (p >= SKY_KEYS[i].p && p <= SKY_KEYS[i + 1].p) {
      a = SKY_KEYS[i];
      b = SKY_KEYS[i + 1];
      break;
    }
  }
  const span = b.p - a.p || 1;
  const t = smooth01((p - a.p) / span);
  const out = {};
  for (const key of PALETTE_KEYS) out[key] = mixColor(a[key], b[key], t);
  return out;
}

/** 落地/结果镜头的构图：地表应落在屏幕高度约 62%–70% 处（竖屏手机取下限，给结果面板留出上方花株）。 */
export function landingGroundFraction(width, height) {
  return width / height >= 1.05 ? 0.66 : 0.38;
}

/* --------------------------- 渲染器 --------------------------- */

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.w = 1;
    this.h = 1;
    this.dpr = 1;
    this.scale = 14;
    this.baseScale = 14;
    this.ax = 0.36;
    this.ay = 0.44;
    this.cam = { x: 0, y: 0 };
    this.initialized = false;
    this.map = null;
    this.quality = 1;
    this.tracers = [];
    this.tracerRng = createRng(0x51f15e);
    this._windBooted = false;
    this.grainTile = null;
    this.mountainCache = null;
    this.puffCache = new Map();
    this._tmpWind = { x: 0, y: 0 };
    this._lastPhase = -1;
    this._palette = paletteAt(0);
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const cssW = Math.max(240, Math.round(rect.width || window.innerWidth || 960));
    const cssH = Math.max(240, Math.round(rect.height || window.innerHeight || 600));
    const dprCap = this.quality < 0.8 ? 1.35 : 2;
    const dpr = Math.min(window.devicePixelRatio || 1, dprCap);
    this.w = cssW;
    this.h = cssH;
    this.dpr = dpr;
    const pw = Math.round(cssW * dpr);
    const ph = Math.round(cssH * dpr);
    if (this.canvas.width !== pw || this.canvas.height !== ph) {
      this.canvas.width = pw;
      this.canvas.height = ph;
    }
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this._computeLayout();
  }

  _computeLayout() {
    const aspect = this.w / this.h;
    if (aspect >= 1.05) {
      this.baseScale = clamp(Math.min(this.w / 74, this.h / 50), 7, 26);
      this.ax = 0.36;
      this.ay = 0.44;
    } else {
      this.baseScale = clamp(Math.min(this.w / 30, this.h / 56), 7, 24);
      this.ax = 0.42;
      this.ay = 0.32;
    }
    this.scale = this.baseScale;
  }

  get viewW() { return this.w / this.scale; }
  get viewH() { return this.h / this.scale; }
  get left() { return this.cam.x - this.ax * this.viewW; }
  get right() { return this.cam.x + (1 - this.ax) * this.viewW; }
  get top() { return this.cam.y + this.ay * this.viewH; }
  get bottom() { return this.cam.y - (1 - this.ay) * this.viewH; }

  sx(wx) { return this.ax * this.w + (wx - this.cam.x) * this.scale; }
  sy(wy) { return this.ay * this.h - (wy - this.cam.y) * this.scale; }
  bgX(wx, px) { return this.ax * this.w + (wx - this.cam.x * px) * this.scale; }
  bgY(wy, py) { return this.ay * this.h - (wy - this.cam.y * py) * this.scale; }
  meters(px) { return px / this.scale; }

  setMap(map) {
    this.map = map;
    this.initialized = false;
    this.tracers = [];
    this.tracerRng = createRng(0x51f15e);
    this._windBooted = false;
    this.mountainCache = null;
    this.grainTile = null;
    this.puffCache.clear();
    this._computeLayout();
  }

  setQuality(q) {
    this.quality = clamp(q, 0.4, 1);
  }

  _cameraTarget(frame) {
    const { map, sim, phase, result } = frame;
    const viewW = this.viewW;
    const viewH = this.viewH;
    const wide = this.w / this.h >= 1.05;
    let tx;
    let ty;
    if (phase === 'ready') {
      const ground = surfaceAt(map, map.start.x);
      const frac = wide ? 0.88 : 0.8;
      tx = map.start.x + (wide ? 8.5 : 3.2);
      ty = ground + (frac - this.ay) * viewH;
      // 花头与标题之间留出呼吸的位置
      const headMinY = wide ? (this.h < 520 ? 62 : 96) : 88;
      const minTy = map.start.y + (headMinY - this.ay * this.h) / this.scale;
      if (ty < minTy) ty = minTy;
    } else if ((phase === 'ending' || phase === 'result') && result) {
      const baseY = surfaceAt(map, result.x);
      // 横屏让地表落在屏幕 66%，左侧留给落点画面；竖屏地表抬到 42%，上方留出落点画面，下方纸色承接
      tx = result.x + (wide ? 4.5 : 1.4);
      ty = baseY + (landingGroundFraction(this.w, this.h) - this.ay) * viewH;
    } else {
      const w = sampleWind(map, sim.x, sim.y, sim.time, this._tmpWind);
      const lead = clamp(sim.vx - w.x * 0.2, -2.6, 3.4) * 1.7;
      tx = sim.x + 2.5 + lead;
      ty = sim.y - 2.2 + clamp(sim.vy, -3, 2) * 0.35;
    }
    // 限制镜头不越出世界太多
    const leftMargin = this.ax * viewW - 7;
    const rightMargin = (1 - this.ax) * viewW + 9;
    tx = clamp(tx, -leftMargin + 2, map.width + rightMargin - 2);
    const topMargin = this.ay * viewH;
    ty = Math.min(ty, CEILING_Y + 10 + topMargin - 4);
    if (phase === 'ready') {
      ty = Math.max(ty, 2);
    } else if (phase === 'flying') {
      // 镜头下方最多留两成土层；贴地飞行时把镜头抬起来，不把土画满屏
      const maxSoil = wide ? 0.22 : 0.2;
      const half = Math.max(viewW * 0.5, 4);
      let floor = surfaceAt(map, clamp(tx, 0, map.width));
      for (let i = 1; i <= 8; i += 1) {
        const sxw = clamp(tx + (i / 8 - 0.5) * 2 * half, 0, map.width);
        const g = surfaceAt(map, sxw);
        if (g < floor) floor = g;
      }
      const minTy = floor + ((1 - this.ay) - maxSoil) * viewH;
      if (ty < minTy) ty = minTy;
      ty = clamp(ty, 2, CEILING_Y + 10 + topMargin - 4);
    }
    return { tx, ty };
  }

  snapCamera(frame) {
    const { tx, ty } = this._cameraTarget(frame);
    this.cam.x = tx;
    this.cam.y = ty;
    this.initialized = true;
    this.tracers = [];
  }

  updateCamera(dt, frame) {
    if (!this.initialized) this.snapCamera(frame);
    const { tx, ty } = this._cameraTarget(frame);
    const rate = frame.phase === 'flying' ? 2.8 : 3.6;
    const k = 1 - Math.exp(-Math.min(0.06, dt) * rate);
    this.cam.x += (tx - this.cam.x) * k;
    this.cam.y += (ty - this.cam.y) * k;
  }

  /* --------------------------- 主渲染 --------------------------- */

  render(frame) {
    const ctx = this.ctx;
    const map = frame.map;
    if (!map) return;
    // 落地后的季节快进同时把天色推向星夜
    const seasonShift = (frame.phase === 'ending' || frame.phase === 'result')
      ? 46 * clamp(frame.endingProgress ?? 1, 0, 1)
      : 0;
    const phase = skyPhase(frame.sim.time + seasonShift);
    const basePal = paletteAt(phase);
    // 暗色主题只把绘制的颜色向夜间色混合 85%，不改 phase 本身，物理里的昼夜照旧
    const darkMix = clamp(frame.darkMix ?? 0, 0, 1);
    const mixK = 0.85 * darkMix;
    let pal = basePal;
    if (mixK > 0.001) {
      const nightPal = paletteAt(1);
      pal = {};
      for (const key of PALETTE_KEYS) pal[key] = mixColor(basePal[key], nightPal[key], mixK);
    }
    this._palette = pal;
    this._lastPhase = phase;
    const dt = frame.paused ? 0 : frame.dt;
    const clock = frame.clock;
    const reduced = Boolean(frame.reduced);

    ctx.save();
    ctx.globalAlpha = 1;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    this._drawSky(pal, phase, frame, clock);
    this._drawMountains(pal, phase);
    this._drawClouds(pal, phase, map, frame, clock, reduced);
    this._drawWind(pal, phase, map, frame, dt, clock, reduced);
    this._drawTerrain(pal, phase, map, frame, clock, reduced);
    this._drawLake(pal, phase, map, frame, clock, reduced);
    this._drawGarden(pal, map, frame, clock);
    this._drawTrees(pal, phase, map, frame, clock, reduced);
    this._drawHouses(pal, phase, map, frame, clock, reduced);
    this._drawWires(pal, phase, map, frame, clock);
    this._drawTrace(pal, frame);
    this._drawStartStalk(pal, phase, map, frame, clock, reduced);
    this._drawFlightOrPlant(pal, phase, map, frame, clock, reduced);
    this._drawGrain(pal, frame);
    ctx.restore();
  }

  /* ----------------------------- 天空 ----------------------------- */

  _drawSky(pal, phase, frame, clock) {
    const ctx = this.ctx;
    const w = this.w;
    const h = this.h;
    const darkMix = clamp(frame.darkMix ?? 0, 0, 1);
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, css(pal.top));
    grad.addColorStop(0.52, css(pal.mid));
    grad.addColorStop(1, css(pal.low));
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // 太阳（午后 → 暮色沉入地平线）
    const sunT = clamp(phase / 0.64, 0, 1);
    const sunAlpha = (1 - smooth01((phase - 0.46) / 0.2)) * (1 - darkMix * 0.94);
    if (sunAlpha > 0.01) {
      const sx = w * (0.74 - 0.36 * sunT);
      const sy = h * (0.17 + 0.32 * sunT * sunT);
      const r = Math.max(26, Math.min(w, h) * 0.062);
      const glow = ctx.createRadialGradient(sx, sy, r * 0.2, sx, sy, r * 5.5);
      glow.addColorStop(0, css(pal.sun, 0.55 * sunAlpha));
      glow.addColorStop(0.45, css(pal.sun, 0.16 * sunAlpha));
      glow.addColorStop(1, css(pal.sun, 0));
      ctx.fillStyle = glow;
      ctx.fillRect(sx - r * 5.5, sy - r * 5.5, r * 11, r * 11);
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, TAU);
      ctx.fillStyle = css(pal.sun, 0.95 * sunAlpha);
      ctx.fill();
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = css(pal.ink, 0.28 * sunAlpha);
      ctx.stroke();
    }

    // 星星
    const starAlpha = Math.max(smooth01((phase - 0.52) / 0.3), darkMix * 0.94);
    if (starAlpha > 0.02) {
      const count = Math.round((this.quality < 0.8 ? 70 : 130));
      const rng = createRng(0x57a25);
      for (let i = 0; i < count; i += 1) {
        const nx = rng();
        const ny = rng() * 0.72;
        const mag = rng();
        const tw = frame.reduced ? 1 : 0.72 + 0.28 * Math.sin(clock * (1.2 + mag * 2.2) + i);
        const alpha = starAlpha * (0.35 + mag * 0.6) * tw;
        const radius = mag > 0.92 ? 1.55 : mag > 0.7 ? 1.05 : 0.7;
        ctx.beginPath();
        ctx.arc(nx * w, ny * h, radius, 0, TAU);
        ctx.fillStyle = css(pal.ink, alpha);
        ctx.fill();
      }
    }

    // 月亮
    const moonAlpha = Math.max(smooth01((phase - 0.56) / 0.22), darkMix * 0.82);
    if (moonAlpha > 0.01) {
      const mt = clamp((phase - 0.56) / 0.44, 0, 1);
      const mx = w * (0.8 - 0.2 * mt);
      const my = h * (0.18 + 0.08 * mt);
      const r = Math.max(18, Math.min(w, h) * 0.045);
      const glow = ctx.createRadialGradient(mx, my, r * 0.4, mx, my, r * 5);
      glow.addColorStop(0, css(pal.sun, 0.24 * moonAlpha));
      glow.addColorStop(1, css(pal.sun, 0));
      ctx.fillStyle = glow;
      ctx.fillRect(mx - r * 5, my - r * 5, r * 10, r * 10);
      ctx.beginPath();
      ctx.arc(mx, my, r, 0, TAU);
      ctx.fillStyle = css(pal.sun, 0.95 * moonAlpha);
      ctx.fill();
      // 月牙缺口
      ctx.beginPath();
      ctx.arc(mx + r * 0.36, my - r * 0.16, r * 0.9, 0, TAU);
      ctx.fillStyle = css(pal.top, 0.94 * moonAlpha);
      ctx.fill();
      ctx.lineWidth = 1.1;
      ctx.strokeStyle = css(pal.ink, 0.25 * moonAlpha);
      ctx.beginPath();
      ctx.arc(mx, my, r, 0.6, 4.6);
      ctx.stroke();
    }
  }

  _drawMountains(pal, phase) {
    const ctx = this.ctx;
    const layers = [
      { base: 25.5, amp: 13.5, f1: 0.012, f2: 0.031, f3: 0.073, px: 0.16, py: 0.18, color: pal.far, seed: 11, stroke: 0.24 },
      { base: 21.5, amp: 9.0, f1: 0.018, f2: 0.047, f3: 0.11, px: 0.3, py: 0.3, color: pal.midHill, seed: 23, stroke: 0.28 },
      { base: 16.5, amp: 5.5, f1: 0.026, f2: 0.071, f3: 0.17, px: 0.5, py: 0.46, color: pal.nearHill, seed: 37, stroke: 0.3 },
    ];
    const step = 3.2;
    const ridgeY = (x, L) => L.base
      + L.amp * (0.56 * Math.sin(x * L.f1 + L.seed) + 0.3 * Math.sin(x * L.f2 + L.seed * 1.7) + 0.14 * Math.sin(x * L.f3 + L.seed * 2.3));
    const yBottom = this.h + 30;
    for (let li = 0; li < layers.length; li += 1) {
      const L = layers[li];
      // 该层按自己的视差 px 映射到屏幕：反算覆盖 [-40, w+40] 所需的世界 x 范围；
      // 起点向下对齐到世界步长网格，镜头连续移动时山脊采样点保持固定，不会抖动。
      const x0 = this.cam.x * L.px + (-40 - this.ax * this.w) / this.scale;
      const x1 = this.cam.x * L.px + (this.w + 40 - this.ax * this.w) / this.scale;
      const xStart = Math.floor(x0 / step) * step;
      const steps = Math.max(1, Math.ceil((x1 - xStart) / step));
      const xEnd = xStart + steps * step;
      ctx.beginPath();
      for (let i = 0; i <= steps; i += 1) {
        const x = xStart + i * step;
        const y = ridgeY(x, L);
        const sx = this.bgX(x, L.px);
        const sy = this.bgY(y, L.py);
        if (i === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
      }
      ctx.lineTo(this.bgX(xEnd, L.px), yBottom);
      ctx.lineTo(this.bgX(xStart, L.px), yBottom);
      ctx.closePath();
      // 山体不透明，远近只靠颜色区分（避免太阳/后层透出色块）
      ctx.fillStyle = css(L.color);
      ctx.fill();
      // 墨线山脊
      ctx.beginPath();
      for (let i = 0; i <= steps; i += 1) {
        const x = xStart + i * step;
        const y = ridgeY(x, L);
        const sx = this.bgX(x, L.px);
        const sy = this.bgY(y, L.py);
        if (i === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
      }
      ctx.lineWidth = 1.25;
      ctx.strokeStyle = css(pal.ink, L.stroke);
      ctx.stroke();
      // 远处细节：很淡的草坡笔触、小树丛与电线杆，不抢风丝
      if (li >= 1) {
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        if (li === 2) {
          const offsets = [1.2, 4.0, 8.0, 14.0, 22.0];
          const offAlpha = [0.2, 0.17, 0.14, 0.11, 0.08];
          for (let oi = 0; oi < offsets.length; oi += 1) {
            const off = offsets[oi];
            ctx.beginPath();
            for (let i = 0; i <= steps; i += 2) {
              const x = xStart + i * step;
              const yy = ridgeY(x, L) - off + Math.sin(x * 0.09 + off) * 0.32;
              const sx = this.bgX(x, L.px);
              const sy = this.bgY(yy, L.py);
              if (i === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
            }
            ctx.strokeStyle = css(mixColor(L.color, pal.low, 0.5), offAlpha[oi]);
            ctx.lineWidth = 1.1;
            ctx.stroke();
          }
        }
        const spotStep = li === 2 ? 5.4 : 8.6;
        const firstSpot = Math.ceil(x0 / spotStep) * spotStep;
        ctx.strokeStyle = css(mixColor(L.color, li === 2 ? pal.treeDark : pal.ink, 0.36), li === 2 ? 0.26 : 0.16);
        ctx.lineWidth = 1.05;
        ctx.beginPath();
        for (let x = firstSpot; x <= x1; x += spotStep) {
          const h = hash2(Math.round(x * 10), li * 7 + 3, 47);
          if (h < 0.12) continue;
          const dHash = hash2(Math.round(x * 10), li * 5 + 1, 59);
          const depth = (li === 2 && h > 0.91) ? 0.8 + dHash * 2.2 : (li === 2 ? 1.2 + Math.pow(dHash, 1.4) * 20 : 0.9 + dHash * 8);
          const yy = ridgeY(x, L) - depth;
          const sx = this.bgX(x, L.px);
          const sy = this.bgY(yy, L.py);
          if (sy < -20 || sy > this.h + 20 || sx < -40 || sx > this.w + 40) continue;
          if (h < 0.54) {
            const s = 4 + h * 8;
            for (let b = -1; b <= 1; b += 1) {
              ctx.moveTo(sx + b * s * 0.35, sy);
              ctx.quadraticCurveTo(sx + b * s * 0.5, sy - s * 0.55, sx + b * s * 0.55 + 1.5, sy - s);
            }
          } else if (h < 0.76) {
            const s = 3.2 + (h - 0.54) * 12;
            ctx.moveTo(sx, sy);
            ctx.quadraticCurveTo(sx - s * 0.8, sy - s * 0.9, sx - s * 0.25, sy - s * 1.5);
            ctx.moveTo(sx + s * 0.1, sy);
            ctx.quadraticCurveTo(sx + s * 0.9, sy - s * 0.8, sx + s * 0.35, sy - s * 1.4);
            ctx.moveTo(sx - s * 0.1, sy - s * 0.9);
            ctx.quadraticCurveTo(sx, sy - s * 1.7, sx + s * 0.25, sy - s * 1.95);
          } else if (li === 2 && h > 0.91) {
            const ph = 12 + (h - 0.91) * 70;
            ctx.moveTo(sx, sy);
            ctx.lineTo(sx, sy - ph);
            ctx.moveTo(sx - 4, sy - ph * 0.84);
            ctx.lineTo(sx + 4, sy - ph * 0.84);
          }
        }
        ctx.stroke();
        ctx.restore();
      }
    }
    // 地平线薄雾：上端淡入、下端也淡到 0，并铺到屏幕底部，不出现水平硬截断
    const haze = ctx.createLinearGradient(0, this.h * 0.34, 0, this.h);
    haze.addColorStop(0, css(pal.low, 0));
    haze.addColorStop(0.42, css(pal.low, 0.2));
    haze.addColorStop(1, css(pal.low, 0));
    ctx.fillStyle = haze;
    ctx.fillRect(0, this.h * 0.34, this.w, this.h * 0.66);
  }

  _drawClouds(pal, phase, map, frame, clock, reduced) {
    const ctx = this.ctx;
    for (const c of map.clouds) {
      const cx = this.sx(c.x);
      const cy = this.sy(c.y);
      if (cx < -this.w * 0.35 || cx > this.w * 1.35) continue;
      const rxp = c.rx * this.scale;
      const ryp = c.ry * this.scale;
      ctx.save();
      ctx.translate(cx, cy);
      const blobs = [
        [0, 0.05, 1.0, 0.9, 0.5],
        [-0.55, 0.12, 0.62, 0.7, 0.42],
        [0.58, 0.1, 0.66, 0.72, 0.42],
        [-0.2, -0.16, 0.7, 0.7, 0.34],
        [0.24, -0.12, 0.62, 0.66, 0.32],
      ];
      for (const [ox, oy, rx, ry, alpha] of blobs) {
        const bx = ox * rxp;
        const by = oy * ryp;
        ctx.save();
        ctx.translate(bx, by);
        ctx.scale(rx * rxp, ry * ryp * 1.25);
        const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
        g.addColorStop(0, css(pal.cloud, alpha));
        g.addColorStop(0.62, css(pal.cloud, alpha * 0.7));
        g.addColorStop(1, css(pal.cloudShade, 0));
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(0, 0, 1, 0, TAU);
        ctx.fill();
        ctx.restore();
      }
      // 云底稍暗的线
      ctx.beginPath();
      ctx.ellipse(0, ryp * 0.18, rxp * 0.58, ryp * 0.22, 0, 0.15, Math.PI - 0.15);
      ctx.strokeStyle = css(pal.ink, 0.16);
      ctx.lineWidth = 1.1;
      ctx.stroke();
      ctx.restore();
    }
  }

  /* ----------------------------- 风 ----------------------------- */

  _drawWind(pal, phase, map, frame, dt, clock, reduced) {
    const ctx = this.ctx;
    const windObj = this._tmpWind;
    // 减少动态效果：不流动，只在少数位置留很小的方向标记
    if (reduced) {
      this.tracers = [];
      this._windBooted = false;
      this._drawWindMarks(pal, phase, map, frame);
      return;
    }
    // 会流动的风丝：可见区域 8x5 格均衡补齐，强风更长更密，热气流与逆风檐处额外加密加浓
    const windTime = frame.sim.time;
    const areaFactor = clamp((this.w * this.h) / (1440 * 900), 0.38, 1.15);
    const targetCount = Math.max(18, Math.round(96 * this.quality * areaFactor));
    const rng = this.tracerRng;
    while (this.tracers.length < targetCount) this.tracers.push({ dead: true });
    if (this.tracers.length > targetCount) this.tracers.length = targetCount;
    if (!this._windBooted) {
      for (let i = 0; i < this.tracers.length; i += 1) {
        if (!this.tracers[i]) this.tracers[i] = { dead: true };
      }
    }

    const viewW = this.viewW;
    const viewH = this.viewH;
    const vLeft = this.left - viewW * 0.12;
    const vRight = this.right + viewW * 0.12;
    const vBottom = Math.max(this.bottom - 1, 1.5);
    const vTop = Math.min(this.top + viewH * 0.12, CEILING_Y);
    const gx = 8;
    const gy = 5;
    const counts = new Int16Array(gx * gy);
    for (let i = 0; i < this.tracers.length; i += 1) {
      const p = this.tracers[i];
      if (!p || p.dead) continue;
      if (p.x < vLeft || p.x > vRight || p.y < vBottom || p.y > vTop) continue;
      const cx = clamp(Math.floor(((p.x - vLeft) / Math.max(1, vRight - vLeft)) * gx), 0, gx - 1);
      const cy = clamp(Math.floor(((p.y - vBottom) / Math.max(1, vTop - vBottom)) * gy), 0, gy - 1);
      counts[cy * gx + cx] += 1;
    }
    const view = { vLeft, vRight, vBottom, vTop, gx, gy, counts, firstFill: !this._windBooted };
    const white = pal.windLight || [250, 252, 248];
    const nightness = Math.max(clamp(frame.darkMix ?? 0, 0, 1), smooth01((phase - 0.5) / 0.35));
    const windBase = lerp(0.8, 0.45, nightness);

    for (let i = 0; i < this.tracers.length; i += 1) {
      let p = this.tracers[i];
      if (dt > 0 && !p.dead) {
        sampleWind(map, p.x, p.y, windTime, windObj);
        p.x += windObj.x * 0.9 * dt;
        p.y += windObj.y * 0.9 * dt;
        p.age += dt;
      }
      const outside = p.dead || p.x < vLeft || p.x > vRight || p.y < vBottom || p.y > vTop;
      const invalid = !p.dead && (p.x < 0.4 || p.x > map.width - 0.4 || p.y < surfaceAt(map, p.x) + 0.4);
      if (outside || invalid || p.age > p.life) {
        p = this._respawnWindFilament(frame, p || {}, view, windTime);
        this.tracers[i] = p;
        if (p.dead) continue;
      }
      if (p.dead || p.x < 0.4 || p.x > map.width - 0.4 || p.y > CEILING_Y) continue;
      if (p.y < surfaceAt(map, p.x) + 0.3) continue;
      sampleWind(map, p.x, p.y, windTime, windObj);
      const wvx = windObj.x;
      const wvy = windObj.y;
      const speed = Math.hypot(wvx, wvy);
      if (speed < 0.14) continue;
      const strength = clamp(speed / 3.4, 0, 1);
      const thermal = inThermal(map, p.x, p.y) >= 0;
      const shelf = inShelf(map, p.x, p.y) < 0;
      // 弱风稀、强风密，热气流与逆风檐处更密更浓
      const visThresh = clamp(0.4 + strength * 0.56 + (thermal || shelf ? 0.2 : 0), 0.4, 1);
      if (p.rank > visThresh) continue;
      const fadeIn = smooth01(clamp(p.age / 0.3, 0, 1));
      const fadeOut = 1 - smooth01(clamp((p.age - (p.life - 0.45)) / 0.45, 0, 1));
      const fade = fadeIn * fadeOut;
      if (fade <= 0.02) continue;

      // 长度 60–160px，沿风场多点采样，逆向积分出弯曲中心线（尾在前，头在后）
      const lenFull = clamp((68 + strength * 80 + (thermal || shelf ? 18 : 0)) * (0.84 + 0.32 * p.vary), 60, 160);
      const segs = 12;
      const stepWorld = lenFull / (segs * this.scale);
      const back = [[p.x, p.y]];
      let bx = p.x;
      let by = p.y;
      let prevAng = null;
      for (let k = 0; k < segs; k += 1) {
        sampleWind(map, bx, by, windTime, windObj);
        const s2 = Math.hypot(windObj.x, windObj.y);
        if (s2 < 0.08) break;
        const ang = Math.atan2(windObj.y, windObj.x) + p.curve * ((k + 1) / segs);
        if (prevAng !== null) {
          const turn = Math.abs(Math.atan2(Math.sin(ang - prevAng), Math.cos(ang - prevAng)));
          // 急转弯处截断尾迹，只保留靠近头部的平滑部分，不画尖角
          if (turn > MAX_WIND_TURN) break;
        }
        const nx = bx - Math.cos(ang) * stepWorld;
        const ny = by - Math.sin(ang) * stepWorld;
        if (nx < 0.1 || nx > map.width - 0.1 || ny > CEILING_Y || ny < surfaceAt(map, nx) + 0.2) break;
        bx = nx;
        by = ny;
        prevAng = ang;
        back.push([bx, by]);
      }
      if (back.length < 6) continue;
      const line = back.reverse();
      // 主色为偏白浅线，逆风段叠一层墨色；白天约 .8，夜晚约 .45
      const reverse = wvx < -0.75 && !thermal;
      let alphaBase = clamp(windBase * (0.9 + strength * 0.24 + (thermal ? 0.08 : 0) + (shelf ? 0.08 : 0)) + (p.vary - 0.5) * 0.12, 0.25, 0.9);
      alphaBase = clamp(alphaBase * fade, 0.03, 0.92);
      const maxW = Math.min(1.6, 1.22 + strength * 0.34 + (reverse ? 0.08 : 0));
      const n = line.length;
      const leftPts = new Array(n);
      const rightPts = new Array(n);
      for (let k = 0; k < n; k += 1) {
        const prev = line[Math.max(0, k - 1)];
        const next = line[Math.min(n - 1, k + 1)];
        let tx = next[0] - prev[0];
        let ty = next[1] - prev[1];
        const tl = Math.hypot(tx, ty) || 1;
        tx /= tl;
        ty /= tl;
        const halfWorld = (maxW * 0.5 * Math.pow(Math.max(0, Math.sin(Math.PI * (k / (n - 1)))), 0.62)) / this.scale;
        const cxw = line[k][0];
        const cyw = line[k][1];
        leftPts[k] = [this.sx(cxw - ty * halfWorld), this.sy(cyw + tx * halfWorld)];
        rightPts[k] = [this.sx(cxw + ty * halfWorld), this.sy(cyw - tx * halfWorld)];
      }
      const tail = line[0];
      const head = line[n - 1];
      const tx0 = this.sx(tail[0]);
      const ty0 = this.sy(tail[1]);
      const tx1 = this.sx(head[0]);
      const ty1 = this.sy(head[1]);
      ctx.beginPath();
      ctx.moveTo(leftPts[0][0], leftPts[0][1]);
      for (let k = 1; k < n; k += 1) ctx.lineTo(leftPts[k][0], leftPts[k][1]);
      for (let k = n - 1; k >= 0; k -= 1) ctx.lineTo(rightPts[k][0], rightPts[k][1]);
      ctx.closePath();
      const grad = ctx.createLinearGradient(tx0, ty0, tx1, ty1);
      grad.addColorStop(0, css(white, 0));
      grad.addColorStop(0.16, css(white, alphaBase * 0.18));
      grad.addColorStop(0.5, css(white, alphaBase * 0.56));
      grad.addColorStop(0.82, css(white, alphaBase * 0.94));
      grad.addColorStop(1, css(white, alphaBase * 0.78));
      ctx.fillStyle = grad;
      ctx.fill();
      if (reverse) {
        const inkAlpha = clamp((0.26 + strength * 0.3 + (shelf ? 0.14 : 0)) * fade, 0.04, 0.78);
        const inkGrad = ctx.createLinearGradient(tx0, ty0, tx1, ty1);
        inkGrad.addColorStop(0, css(pal.ink, 0));
        inkGrad.addColorStop(0.2, css(pal.ink, inkAlpha * 0.25));
        inkGrad.addColorStop(0.6, css(pal.ink, inkAlpha * 0.72));
        inkGrad.addColorStop(1, css(pal.ink, inkAlpha));
        ctx.fillStyle = inkGrad;
        ctx.fill();
      }
    }
    this._windBooted = true;
  }

  _respawnWindFilament(frame, p, view, windTime) {
    const rng = this.tracerRng;
    const map = frame.map;
    const windObj = this._tmpWind;
    const { vLeft, vRight, vBottom, vTop, gx, gy, counts } = view;
    const xLo = Math.max(0.9, vLeft);
    const xHi = Math.min(map.width - 0.9, vRight);
    const yLo = Math.max(1.8, vBottom);
    const yHi = Math.min(CEILING_Y - 1, Math.max(yLo + 1, vTop));
    const blocked = [];
    for (let attempt = 0; attempt < 10; attempt += 1) {
      // 优先补风丝最少的格子（热气流/逆风檐所在格略加权）
      let bestScore = Infinity;
      const candidates = [];
      for (let cy = 0; cy < gy; cy += 1) {
        for (let cx = 0; cx < gx; cx += 1) {
          const idx = cy * gx + cx;
          if (blocked.indexOf(idx) >= 0) continue;
          const cw0 = vLeft + (cx / gx) * (vRight - vLeft);
          const cw1 = vLeft + ((cx + 1) / gx) * (vRight - vLeft);
          if (cw1 < xLo || cw0 > xHi) continue;
          const ch0 = vBottom + (cy / gy) * (vTop - vBottom);
          const ch1 = vBottom + ((cy + 1) / gy) * (vTop - vBottom);
          if (ch1 < yLo || ch0 > yHi) continue;
          const ccx = clamp((cw0 + cw1) * 0.5, 0.9, map.width - 0.9);
          const ccy = Math.max((ch0 + ch1) * 0.5, surfaceAt(map, ccx) + 2);
          const zone = ccy < CEILING_Y && (inThermal(map, ccx, ccy) >= 0 || inShelf(map, ccx, ccy) < 0);
          const score = counts[idx] - (zone ? 0.65 : 0) + rng() * 0.001;
          if (score < bestScore - 0.0005) {
            bestScore = score;
            candidates.length = 0;
            candidates.push(idx);
          } else if (Math.abs(score - bestScore) <= 0.0005) {
            candidates.push(idx);
          }
        }
      }
      if (!candidates.length) break;
      const idx = candidates[Math.floor(rng() * candidates.length)];
      const cx = idx % gx;
      const cy = Math.floor(idx / gx);
      const cw0 = Math.max(xLo, vLeft + (cx / gx) * (vRight - vLeft));
      const cw1 = Math.min(xHi, vLeft + ((cx + 1) / gx) * (vRight - vLeft));
      const ch0 = Math.max(yLo, vBottom + (cy / gy) * (vTop - vBottom));
      const ch1 = Math.min(yHi, vBottom + ((cy + 1) / gy) * (vTop - vBottom));
      let placed = false;
      for (let k = 0; k < 6; k += 1) {
        const x = lerp(cw0, Math.max(cw0 + 0.05, cw1), rng());
        const y = lerp(ch0, Math.max(ch0 + 0.05, ch1), rng());
        if (y < surfaceAt(map, x) + 0.8) continue;
        sampleWind(map, x, y, windTime, windObj);
        if (Math.hypot(windObj.x, windObj.y) < 0.12) continue;
        p.dead = false;
        p.x = x;
        p.y = y;
        p.life = 2.1 + rng() * 3.1;
        p.age = view.firstFill ? rng() * p.life * 0.75 : 0;
        p.rank = rng();
        p.curve = (rng() - 0.5) * 0.75;
        p.vary = rng();
        counts[idx] += 1;
        placed = true;
        break;
      }
      if (placed) return p;
      blocked.push(idx);
    }
    p.dead = true;
    p.x = 0;
    p.y = 0;
    return p;
  }

  _drawWindMarks(pal, phase, map, frame) {
    const ctx = this.ctx;
    const windObj = this._tmpWind;
    const windTime = frame.sim.time;
    const white = pal.windLight || [250, 252, 248];
    const nightness = Math.max(clamp(frame.darkMix ?? 0, 0, 1), smooth01((phase - 0.5) / 0.35));
    const windBase = lerp(0.66, 0.4, nightness);
    const cellX = 8.2;
    const cellY = 5.6;
    const left = this.left - 2;
    const right = this.right + 2;
    const bottom = Math.max(this.bottom, 2);
    const top = Math.min(this.top + 2, CEILING_Y);
    const i0 = Math.floor(left / cellX);
    const i1 = Math.ceil(right / cellX);
    const j0 = Math.floor(bottom / cellY);
    const j1 = Math.ceil(top / cellY);
    const density = this.quality < 0.8 ? 0.8 : 1;
    for (let iy = j0; iy <= j1; iy += 1) {
      for (let ix = i0; ix <= i1; ix += 1) {
        const wx = (ix + 0.15 + 0.7 * hash2(ix * 3 + 1, iy * 5 + 2, 31)) * cellX;
        const wy = (iy + 0.15 + 0.7 * hash2(ix * 7 + 2, iy * 3 + 1, 53)) * cellY;
        if (wx < 0.6 || wx > map.width - 0.6 || wy > CEILING_Y || wy < 2) continue;
        if (wy < surfaceAt(map, wx) + 1.0) continue;
        sampleWind(map, wx, wy, windTime, windObj);
        const speed = Math.hypot(windObj.x, windObj.y);
        if (speed < 0.28) continue;
        const strength = clamp(speed / 3.8, 0, 1);
        const pDraw = clamp((0.18 + strength * 0.72) * density, 0.16, 0.95);
        if (hash2(ix * 5 + 3, iy * 11 + 7, 97) > pDraw) continue;
        const ux = windObj.x / speed;
        const uy = windObj.y / speed;
        const len = clamp(0.5 + speed * 0.34, 0.55, 2.1);
        const tx = wx + ux * len;
        const ty = wy + uy * len;
        const nx = -uy;
        const ny = ux;
        const bend = (hash2(ix + 3, iy + 7, 41) - 0.5) * len * 0.25;
        const mx = wx + ux * len * 0.5 + nx * bend;
        const my = wy + uy * len * 0.5 + ny * bend;
        const reverse = windObj.x < -0.75;
        const col = reverse ? pal.ink : white;
        const alpha = clamp(windBase + strength * 0.22, 0.22, 0.8);
        ctx.strokeStyle = css(col, alpha);
        ctx.lineWidth = 1.0 + strength * 0.35;
        ctx.beginPath();
        ctx.moveTo(this.sx(wx), this.sy(wy));
        ctx.quadraticCurveTo(this.sx(mx), this.sy(my), this.sx(tx), this.sy(ty));
        ctx.stroke();
        const hx = this.sx(tx);
        const hy = this.sy(ty);
        const dxs = ux * this.scale;
        const dys = -uy * this.scale;
        const dl = Math.hypot(dxs, dys) || 1;
        const ex = dxs / dl;
        const ey = dys / dl;
        const tick = clamp(2.0 + strength * 1.6, 2.2, 3.8);
        ctx.beginPath();
        ctx.moveTo(hx - ex * tick - ey * tick * 0.6, hy - ey * tick + ex * tick * 0.6);
        ctx.lineTo(hx, hy);
        ctx.lineTo(hx - ex * tick + ey * tick * 0.6, hy - ey * tick - ex * tick * 0.6);
        ctx.stroke();
      }
    }
  }
  /* ----------------------------- 地形 ----------------------------- */

  _zoneColor(type, pal) {
    if (type === 'loam') return pal.loam;
    if (type === 'wet') return pal.wet;
    if (type === 'rock') return pal.rock;
    if (type === 'water') return pal.rockDark;
    return pal.loam;
  }

  _drawTerrain(pal, phase, map, frame, clock, reduced) {
    const ctx = this.ctx;
    const left = this.left - 2;
    const right = this.right + 2;
    const bottomScreen = this.h + 12;
    const step = 1.0;

    // 1) 地下统一土色 + 地表约 2 米厚的材质层；交界 2 米内平滑过渡，物理分区不变
    // 地图两端的地形向外延伸，宽屏上不露断口
    const wX0 = left;
    const wX1 = right;
    const lastZone = map.zones.length - 1;
    const bandDepth = 2.1;
    if (wX1 > wX0) {
      // 1a) 整块地下：一种土色，不再按材质贯穿到底
      ctx.beginPath();
      ctx.moveTo(this.sx(wX0), bottomScreen);
      // 略低于地表，让表层材质完全盖住土色
      for (let x = wX0; x < wX1; x += 0.5) ctx.lineTo(this.sx(x), this.sy(heightAt(map, x) - 0.3));
      ctx.lineTo(this.sx(wX1), this.sy(heightAt(map, wX1) - 0.3));
      ctx.lineTo(this.sx(wX1), bottomScreen);
      ctx.closePath();
      const earthGrad = ctx.createLinearGradient(0, this.sy(this.top), 0, bottomScreen);
      earthGrad.addColorStop(0, css(mixColor(pal.earth, pal.loam, 0.18)));
      earthGrad.addColorStop(1, css(pal.earthDeep));
      ctx.fillStyle = earthGrad;
      ctx.fill();

      // 1b) 地表材质带（顶面沿地形，底面在地表下 bandDepth 米）
      const traceBand = (x0, x1) => {
        const steps = Math.max(1, Math.ceil((x1 - x0) / 0.8));
        ctx.beginPath();
        for (let i = 0; i <= steps; i += 1) {
          const x = x0 + (i / steps) * (x1 - x0);
          const yy = heightAt(map, x);
          if (i === 0) ctx.moveTo(this.sx(x), this.sy(yy)); else ctx.lineTo(this.sx(x), this.sy(yy));
        }
        for (let i = steps; i >= 0; i -= 1) {
          const x = x0 + (i / steps) * (x1 - x0);
          ctx.lineTo(this.sx(x), this.sy(heightAt(map, x) - bandDepth));
        }
        ctx.closePath();
      };
      const bandYRange = (x0, x1) => {
        let minY = Infinity;
        let maxY = -Infinity;
        const probes = Math.max(1, Math.ceil((x1 - x0) / 2));
        for (let i = 0; i <= probes; i += 1) {
          const x = x0 + (i / probes) * (x1 - x0);
          const hgt = heightAt(map, x);
          const yTop = this.sy(hgt);
          const yBottom = this.sy(hgt - bandDepth);
          if (yTop < minY) minY = yTop;
          if (yBottom > maxY) maxY = yBottom;
        }
        return { minY, maxY };
      };
      for (let zi = 0; zi <= lastZone; zi += 1) {
        const zone = map.zones[zi];
        const x0 = zi === 0 ? wX0 : Math.max(zone.x0, wX0);
        const x1 = zi === lastZone ? wX1 : Math.min(zone.x1, wX1);
        if (x1 <= x0) continue;
        const color = this._zoneColor(zone.type, pal);
        traceBand(x0, x1);
        const { minY, maxY } = bandYRange(x0, x1);
        const g = ctx.createLinearGradient(0, minY, 0, Math.max(minY + 1, maxY));
        g.addColorStop(0, css(color));
        g.addColorStop(1, css(mixColor(color, pal.earth, 0.42)));
        ctx.fillStyle = g;
        ctx.fill();
      }
      // 1c) 材质交界：2 米宽的水平混色带，保持物理分界位置不变
      for (let zi = 0; zi < map.zones.length - 1; zi += 1) {
        const a = map.zones[zi];
        const b = map.zones[zi + 1];
        const boundary = b.x0;
        if (a.type === b.type || boundary < wX0 - 1 || boundary > wX1 + 1) continue;
        const half = 1.0;
        const tx0 = Math.max(wX0, boundary - half);
        const tx1 = Math.min(wX1, boundary + half);
        if (tx1 <= tx0) continue;
        const ca = this._zoneColor(a.type, pal);
        const cb = this._zoneColor(b.type, pal);
        traceBand(tx0, tx1);
        const hg = ctx.createLinearGradient(this.sx(tx0), 0, this.sx(tx1), 0);
        hg.addColorStop(0, css(ca));
        hg.addColorStop(1, css(cb));
        ctx.fillStyle = hg;
        ctx.fill();
        // 底部与土色的衔接
        const { minY, maxY } = bandYRange(tx0, tx1);
        traceBand(tx0, tx1);
        const fade = ctx.createLinearGradient(0, minY, 0, Math.max(minY + 1, maxY));
        fade.addColorStop(0, css(pal.earth, 0));
        fade.addColorStop(1, css(pal.earth, 0.42));
        ctx.fillStyle = fade;
        ctx.fill();
      }
    }

    // 2) 墨线地表轮廓（手绘轻微抖动）
    ctx.beginPath();
    let first = true;
    for (let x = Math.floor(left / step) * step; x <= right + step; x += step) {
      const jitter = (hash2(Math.round(x * 2), 5, 19) - 0.5) * 0.22;
      const yy = heightAt(map, x) + jitter;
      const sxp = this.sx(x);
      const syp = this.sy(yy);
      if (first) { ctx.moveTo(sxp, syp); first = false; } else ctx.lineTo(sxp, syp);
    }
    ctx.lineWidth = 2.0;
    ctx.strokeStyle = css(pal.ink, 0.86);
    ctx.stroke();
    // 地表下的一层浅线，增加手绘厚度
    ctx.beginPath();
    first = true;
    for (let x = Math.floor(left / 2) * 2; x <= right + 2; x += 2) {
      const yy = heightAt(map, x) - 0.55;
      const sxp = this.sx(x);
      const syp = this.sy(yy);
      if (first) { ctx.moveTo(sxp, syp); first = false; } else ctx.lineTo(sxp, syp);
    }
    ctx.lineWidth = 1.1;
    ctx.strokeStyle = css(pal.ink, 0.22);
    ctx.stroke();

    // 3) 材质纹理：草、花、石、湿土亮痕
    const tuftStep = 1.15 / Math.max(0.55, this.quality);
    ctx.lineWidth = 1.25;
    const grassBase = css(mixColor(pal.grass, pal.ink, 0.2), 0.86);
    ctx.strokeStyle = grassBase;
    ctx.beginPath();
    const flowers = [];
    const windObj = this._tmpWind;
    // 序号取整，保证同一株草在每一帧的位置都相同
    for (let gi = Math.floor((left - 1) / tuftStep); gi * tuftStep <= right + 1; gi += 1) {
      const gx = gi * tuftStep;
      const x = gx + (hash2(Math.round(gx * 10), 3, 31) - 0.5) * 0.8;
      if (x < 0 || x > map.width) continue;
      const m = materialAt(map, x);
      if (m === 'water') continue;
      const base = heightAt(map, x);
      const seed = hash2(Math.round(x * 7), 11, 53);
      if (m === 'loam') {
        if (seed < 0.18) {
          if (seed < 0.07) {
            flowers.push({ x, base, y: base + 0.55 + seed * 6, color: seed < 0.035 ? pal.flower : pal.cloud, r: 0.17 + seed });
          }
          continue;
        }
        sampleWind(map, x, base + 1.2, frame.sim.time, windObj);
        const bend = clamp(windObj.x * 0.16, -0.9, 0.9) + (reduced ? 0 : Math.sin(clock * 1.8 + x * 0.7) * 0.12);
        const hgt = 0.65 + hash2(Math.round(x * 13), 2, 7) * 0.95;
        for (let b = -2; b <= 2; b += 1) {
          const bSeed = hash2(Math.round(x * 17) + b * 3, 6, 23);
          const bx = this.sx(x + b * 0.095);
          const by = this.sy(base);
          const tipX = bx + (b * 3.6 + bend * 8.5) * (0.75 + hgt * 0.2 + bSeed * 0.16);
          const tipY = by - hgt * this.scale * (0.68 + bSeed * 0.46) * (b === 0 ? 1.08 : 0.94);
          ctx.moveTo(bx, by);
          ctx.quadraticCurveTo(bx + b * 2.2 + bend * 3, by - hgt * this.scale * 0.55, tipX, tipY);
        }
      } else if (m === 'wet') {
        if (seed > 0.55) continue;
        sampleWind(map, x, base + 0.8, frame.sim.time, windObj);
        const bend = clamp(windObj.x * 0.12, -0.7, 0.7) + (reduced ? 0 : Math.sin(clock * 1.6 + x) * 0.08);
        const hgt = 0.4 + seed * 0.9;
        const bx = this.sx(x);
        const by = this.sy(base);
        ctx.moveTo(bx, by);
        ctx.quadraticCurveTo(bx + bend * 4, by - hgt * this.scale * 0.5, bx + bend * 8, by - hgt * this.scale);
      }
    }
    ctx.stroke();
    // 浅色草叶与草穗：让草地更接近手绘植物，而不是一条绿线
    ctx.strokeStyle = css(mixColor(pal.grass, pal.cloud, 0.42), 0.78);
    ctx.lineWidth = 1.0;
    ctx.beginPath();
    const lightStep = tuftStep * 1.9;
    for (let gi = Math.floor((left - 1) / lightStep); gi * lightStep <= right + 1; gi += 1) {
      const gx = gi * lightStep;
      const x = gx + (hash2(Math.round(gx * 11), 5, 37) - 0.5) * 1.0;
      if (x < 0 || x > map.width) continue;
      const m = materialAt(map, x);
      if (m === 'water' || m === 'rock') continue;
      const base = heightAt(map, x);
      const seed = hash2(Math.round(x * 9), 15, 61);
      if (m === 'loam' && seed < 0.22) {
        // 草穗：细茎顶着两三粒浅色小穗
        sampleWind(map, x, base + 1.4, frame.sim.time, windObj);
        const bend = clamp(windObj.x * 0.14, -0.8, 0.8) + (reduced ? 0 : Math.sin(clock * 1.5 + x * 0.6) * 0.09);
        const hgt = 1.05 + seed * 1.1;
        const bx = this.sx(x);
        const by = this.sy(base);
        const tipX = bx + bend * 10;
        const tipY = by - hgt * this.scale;
        ctx.moveTo(bx, by);
        ctx.quadraticCurveTo(bx + bend * 3, by - hgt * this.scale * 0.55, tipX, tipY);
        ctx.moveTo(tipX + 1.5, tipY + 1);
        ctx.quadraticCurveTo(tipX + 4.5, tipY - 2.5, tipX + 5.5, tipY - 5.5);
        ctx.moveTo(tipX, tipY);
        ctx.quadraticCurveTo(tipX + 1.2, tipY - 4, tipX + 1.8, tipY - 7);
      } else {
        sampleWind(map, x, base + 1.1, frame.sim.time, windObj);
        const bend = clamp(windObj.x * 0.13, -0.8, 0.8) + (reduced ? 0 : Math.sin(clock * 1.7 + x * 0.8) * 0.1);
        const hgt = 0.5 + seed * 1.0;
        const b1 = this.sx(x - 0.08);
        const b2 = this.sx(x + 0.07);
        const by = this.sy(base);
        ctx.moveTo(b1, by);
        ctx.quadraticCurveTo(b1 - 2, by - hgt * this.scale * 0.5, b1 - 4 + bend * 6, by - hgt * this.scale);
        ctx.moveTo(b2, by);
        ctx.quadraticCurveTo(b2 + 2, by - hgt * this.scale * 0.45, b2 + 4.5 + bend * 5, by - hgt * this.scale * 0.86);
      }
    }
    ctx.stroke();
    if (flowers.length) {
      for (const f of flowers) {
        const fx = this.sx(f.x);
        const fy = this.sy(f.y);
        ctx.beginPath();
        ctx.moveTo(fx, this.sy(f.base));
        ctx.lineTo(fx, fy);
        ctx.lineWidth = 1.3;
        ctx.strokeStyle = css(pal.ink, 0.6);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(fx, fy, Math.max(1.4, f.r * this.scale), 0, TAU);
        ctx.fillStyle = css(f.color, 0.9);
        ctx.fill();
        ctx.lineWidth = 0.8;
        ctx.strokeStyle = css(pal.ink, 0.4);
        ctx.stroke();
      }
    }

    // 岩石纹理（短线影 + 小石块）
    ctx.lineWidth = 1.05;
    for (const zone of map.zones) {
      if (zone.type !== 'rock' || zone.x1 < left || zone.x0 > right) continue;
      const x0 = Math.max(zone.x0, left);
      const x1 = Math.min(zone.x1, right);
      ctx.strokeStyle = css(pal.ink, phase > 0.75 ? 0.3 : 0.36);
      ctx.beginPath();
      for (let x = zone.x0 + 0.6 + 1.35 * Math.ceil((x0 - zone.x0) / 1.35); x < x1; x += 1.35) {
        const hgt = heightAt(map, x);
        const seed = hash2(Math.round(x * 9), 17, 41);
        const len = 0.5 + seed * 0.9;
        const sy0 = this.sy(hgt - 0.25 - seed * 0.5);
        const sx0 = this.sx(x);
        const slope = (heightAt(map, x + 0.4) - heightAt(map, x - 0.4)) / 0.8;
        const dir = clamp(slope, -1.1, 1.1) * 0.6 + (seed - 0.5) * 0.6;
        ctx.moveTo(sx0 - len * 0.5 * this.scale * 0.35, sy0 + len * this.scale * 0.25);
        ctx.lineTo(sx0 + dir * len * this.scale * 0.35, sy0 - len * this.scale * 0.3);
        if (seed > 0.62) {
          const px = sx0 + (seed - 0.5) * 18;
          const py = this.sy(hgt + 0.05) - 1.5;
          ctx.moveTo(px - 4, py);
          ctx.quadraticCurveTo(px, py - 3.5, px + 4.5, py - 0.5);
        }
      }
      ctx.stroke();
    }

    // 湿土亮痕 / 细点
    for (const zone of map.zones) {
      if (zone.type !== 'wet' || zone.x1 < left || zone.x0 > right) continue;
      const x0 = Math.max(zone.x0, left);
      const x1 = Math.min(zone.x1, right);
      ctx.strokeStyle = css(pal.waterLight, 0.38);
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      for (let x = zone.x0 + 0.5 + 1.5 * Math.ceil((x0 - zone.x0) / 1.5); x < x1; x += 1.5) {
        if (hash2(Math.round(x * 10), 4, 12) < 0.5) continue;
        const yy = heightAt(map, x) - 0.55;
        const w = 0.45 + hash2(Math.round(x * 10), 6, 13) * 0.6;
        ctx.moveTo(this.sx(x - w), this.sy(yy));
        ctx.lineTo(this.sx(x + w), this.sy(yy));
        if (hash2(Math.round(x * 10), 8, 21) > 0.45) {
          const yy2 = yy - 0.85;
          ctx.moveTo(this.sx(x - w * 0.6), this.sy(yy2));
          ctx.lineTo(this.sx(x + w * 0.6), this.sy(yy2));
        }
      }
      ctx.stroke();
    }

    // 4) 土层不是大片死褐色：稀疏的铅笔地层线与小石子笔触
    const soilTop = Math.min(this.bottom + 1, -1.8);
    const rowStep = 1.7;
    ctx.strokeStyle = css(pal.ink, 0.14);
    ctx.lineWidth = 1.0;
    ctx.beginPath();
    for (let y = -2.6; y > soilTop - 1; y -= rowStep) {
      const rowSeed = Math.round(-y * 10);
      for (let x = Math.ceil(left / 1.7) * 1.7; x < right + 1.7; x += 1.7) {
        if (hash2(Math.round(x * 10), rowSeed, 71) < 0.42) continue;
        const surf = heightAt(map, x);
        if (y > surf - 2.3) continue;
        const jitter = (hash2(Math.round(x * 10), rowSeed + 3, 19) - 0.5) * 0.45;
        const len = 0.35 + hash2(Math.round(x * 10), rowSeed + 5, 27) * 1.0;
        const yy = y + jitter;
        ctx.moveTo(this.sx(x - len * 0.5), this.sy(yy));
        ctx.lineTo(this.sx(x + len * 0.5), this.sy(yy + jitter * 0.25));
      }
    }
    ctx.stroke();
    // 小石子：不规则小椭圆，墨线勾边，偶尔带一道短斜线
    ctx.strokeStyle = css(pal.ink, 0.22);
    ctx.lineWidth = 1.0;
    ctx.beginPath();
    for (let y = -3.4; y > soilTop - 1; y -= 2.3) {
      const rowSeed = Math.round(-y * 10) + 9;
      for (let x = Math.ceil(left / 2.3) * 2.3; x < right + 2.3; x += 2.3) {
        if (hash2(Math.round(x * 10), rowSeed, 83) < 0.55) continue;
        const surf = heightAt(map, x);
        if (y > surf - 2.9) continue;
        const px = this.sx(x + (hash2(Math.round(x * 10), rowSeed + 2, 43) - 0.5) * 1.1);
        const py = this.sy(y + (hash2(Math.round(x * 10), rowSeed + 4, 47) - 0.5) * 0.7);
        const rx = (2.2 + hash2(Math.round(x * 10), rowSeed + 6, 51) * 4.2) * Math.max(0.6, this.quality);
        const ry = rx * (0.45 + hash2(Math.round(x * 10), rowSeed + 8, 57) * 0.22);
        ctx.moveTo(px + rx, py);
        ctx.quadraticCurveTo(px, py - ry * 1.5, px - rx, py);
        ctx.quadraticCurveTo(px, py + ry * 1.15, px + rx, py);
      }
    }
    ctx.stroke();
  }

  _drawLake(pal, phase, map, frame, clock, reduced) {
    const ctx = this.ctx;
    const lake = map.lake;
    if (lake.x1 < this.left || lake.x0 > this.right) return;
    const left = Math.max(lake.x0, this.left - 1);
    const right = Math.min(lake.x1, this.right + 1);
    if (right <= left) return;
    const yTop = this.sy(lake.level);
    const yBottom = this.sy(1.8);
    const grad = ctx.createLinearGradient(0, yTop, 0, Math.max(yTop + 10, yBottom));
    grad.addColorStop(0, css(pal.water, 0.95));
    grad.addColorStop(0.55, css(mixColor(pal.water, pal.waterDeep, 0.55), 0.96));
    grad.addColorStop(1, css(pal.waterDeep, 0.98));
    ctx.fillStyle = grad;
    // 水只填到湖床，不再是一堵直立的水墙
    ctx.beginPath();
    ctx.moveTo(this.sx(left), yTop);
    ctx.lineTo(this.sx(right), yTop);
    for (let x = right; x > left; x -= 0.5) ctx.lineTo(this.sx(x), this.sy(Math.min(lake.level, heightAt(map, x))));
    ctx.lineTo(this.sx(left), this.sy(Math.min(lake.level, heightAt(map, left))));
    ctx.closePath();
    ctx.fill();

    // 水面线
    ctx.beginPath();
    ctx.moveTo(this.sx(left), yTop);
    ctx.lineTo(this.sx(right), yTop);
    ctx.strokeStyle = css(pal.ink, 0.68);
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // 星光/天光倒影：竖向柔和亮带
    const reflectX = this.sx(lake.x0 + (lake.x1 - lake.x0) * 0.62);
    const refl = ctx.createLinearGradient(0, yTop, 0, yTop + 2.4 * this.scale);
    refl.addColorStop(0, css(pal.waterLight, 0.42));
    refl.addColorStop(1, css(pal.waterLight, 0));
    ctx.fillStyle = refl;
    ctx.beginPath();
    ctx.ellipse(reflectX, yTop + 1.2 * this.scale, Math.max(12, (lake.x1 - lake.x0) * 0.16 * this.scale), 1.15 * this.scale, 0, 0, TAU);
    ctx.fill();

    // 涟漪短线（随风/湖陆风）
    const windObj = this._tmpWind;
    sampleWind(map, (lake.x0 + lake.x1) / 2, lake.level + 2, frame.sim.time, windObj);
    const rippleDrift = reduced ? 0 : clock * (0.18 + Math.min(0.5, Math.abs(windObj.x) * 0.14));
    ctx.lineWidth = 1.15;
    for (let i = 0; i < 12; i += 1) {
      const t = (i + 0.5) / 12;
      const wx = lake.x0 + (lake.x1 - lake.x0) * ((t + rippleDrift * (0.12 + (i % 3) * 0.04)) % 1);
      if (wx < left || wx > right) continue;
      const wy = lake.level - 0.28 - (i % 4) * 0.42;
      if (wy < heightAt(map, wx) + 0.2) continue;
      const wlen = 0.5 + (i % 3) * 0.35;
      const wob = reduced ? 0 : Math.sin(clock * 1.4 + i * 1.9) * 2.2;
      const px = this.sx(wx);
      const py = this.sy(wy);
      ctx.strokeStyle = css(pal.waterLight, 0.42 - (i % 4) * 0.05);
      ctx.beginPath();
      ctx.moveTo(px - wlen * this.scale * 0.5, py);
      ctx.quadraticCurveTo(px + wob, py - 2.2, px + wlen * this.scale * 0.5, py);
      ctx.stroke();
    }

    // 湖畔芦苇（湖两端）
    for (const bx of [lake.x0, lake.x1]) {
      if (bx < this.left - 3 || bx > this.right + 3) continue;
      const side = bx === lake.x0 ? 1 : -1;
      ctx.lineWidth = 1.25;
      ctx.strokeStyle = css(mixColor(pal.grass, pal.ink, 0.3), 0.85);
      ctx.beginPath();
      for (let k = 0; k < 9; k += 1) {
        const rx = bx + side * (0.3 + hash2(k, 7, 29) * 2.6);
        const base = heightAt(map, clamp(rx, 0, map.width));
        const hgt = 1.2 + hash2(k, 9, 31) * 2.0;
        const sway = reduced ? 0 : Math.sin(clock * 1.3 + k) * 0.25;
        const px = this.sx(rx);
        const py = this.sy(Math.max(base, lake.level - 0.2));
        ctx.moveTo(px, py);
        ctx.quadraticCurveTo(px + (sway + windObj.x * 0.2) * 6, py - hgt * this.scale * 0.55, px + (sway + windObj.x * 0.3) * 11, py - hgt * this.scale);
      }
      ctx.stroke();
    }
  }

  /* --------------------------- 装饰与建筑 --------------------------- */

  _drawGarden(pal, map, frame, clock) {
    const gardens = frame.gardens || [];
    if (!gardens.length) return;
    const ctx = this.ctx;
    for (const g of gardens) {
      if (g.x < this.left - 3 || g.x > this.right + 3) continue;
      const m = materialAt(map, g.x);
      if (m === 'water') continue;
      const base = heightAt(map, g.x);
      const px = this.sx(g.x);
      const py = this.sy(base);
      const scale = this.scale;
      const seed = hash2(Math.round(g.x * 10), 77, 3);
      const hgt = 1.7 + seed * 0.7;
      ctx.save();
      ctx.translate(px, py);
      ctx.strokeStyle = css(pal.ink, 0.72);
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(-2, -hgt * scale * 0.5, (seed - 0.5) * 7, -hgt * scale);
      ctx.stroke();
      // 叶片
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(0, -1);
      ctx.quadraticCurveTo(-9, -5, -14, -10);
      ctx.moveTo(0, -1);
      ctx.quadraticCurveTo(9, -5, 14, -10);
      ctx.moveTo(0, -hgt * scale * 0.45);
      ctx.quadraticCurveTo(-8, -hgt * scale * 0.55, -11, -hgt * scale * 0.68);
      ctx.stroke();
      // 花头
      const hx = (seed - 0.5) * 7;
      const hy = -hgt * scale;
      ctx.save();
      ctx.translate(hx, hy);
      this._drawYellowBloom(ctx, 5.2 + seed * 2.4, pal, { seed: Math.round(g.x * 10) + 3, petals: 12 });
      ctx.restore();
      ctx.restore();
    }
  }

  _leafCrownGeom(cx, cy, rx, ry, seed, kind) {
    // 外轮廓是一圈叶团：9–14 个大小不一的圆弧凸起，相邻处留浅凹口；杨树更瘦高、凸起更小更密
    const n = kind === 'poplar'
      ? 12 + Math.floor(hash2(seed, 3, 17) * 3)
      : 9 + Math.floor(hash2(seed, 5, 17) * 3);
    const raw = [];
    let sum = 0;
    for (let i = 0; i < n; i += 1) {
      const width = 0.72 + hash2(seed + i * 17, kind === 'poplar' ? 7 : 11, 29) * 0.56;
      raw.push(width);
      sum += width;
    }
    const notches = [];
    const ctrls = [];
    let a = -Math.PI / 2 + (hash2(seed, 13, 19) - 0.5) * 0.5;
    for (let i = 0; i < n; i += 1) {
      const notchF = 0.88 + hash2(seed + i * 13, 3, 31) * 0.05;
      notches.push([cx + Math.cos(a) * rx * notchF, cy + Math.sin(a) * ry * notchF]);
      const width = (raw[i] / sum) * TAU;
      const mid = a + width * 0.5;
      const h = hash2(seed + i * 23, 5, 37);
      const maxF = kind === 'poplar' ? 1.06 + h * 0.07 : 1.10 + h * 0.11;
      const ctrlF = 2 * maxF - notchF;
      ctrls.push([cx + Math.cos(mid) * rx * ctrlF, cy + Math.sin(mid) * ry * ctrlF]);
      a += width;
    }
    return { n, notches, ctrls };
  }

  _traceLeafCrown(ctx, geom) {
    const { n, notches, ctrls } = geom;
    ctx.beginPath();
    ctx.moveTo(notches[0][0], notches[0][1]);
    for (let i = 0; i < n; i += 1) {
      const next = notches[(i + 1) % n];
      const c = ctrls[i];
      ctx.quadraticCurveTo(c[0], c[1], next[0], next[1]);
    }
    ctx.closePath();
  }

  _drawLeafCrown(ctx, cx, cy, rx, ry, seed, kind, fill, stroke) {
    const geom = this._leafCrownGeom(cx, cy, rx, ry, seed, kind);
    this._traceLeafCrown(ctx, geom);
    ctx.fillStyle = fill;
    ctx.fill();
    // 阔叶树与杨树用实线收边，不再用虚线
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1.15;
    ctx.stroke();
    return geom;
  }

  _drawLeafClumps(ctx, cx, cy, rx, ry, seed, pal) {
    // 3–5 片半透明叶团：左上稍亮，右下稍暗；夜里树与树影接近，靠明暗差拉开层次
    const defs = [
      { nx: -0.24, ny: -0.22, r: 0.36 },
      { nx: 0.22, ny: -0.24, r: 0.30 },
      { nx: -0.16, ny: 0.22, r: 0.31 },
      { nx: 0.24, ny: 0.22, r: 0.36 },
    ];
    if (hash2(seed, 7, 47) > 0.45) defs.push({ nx: 0.02, ny: 0.02, r: 0.30 });
    const light = mixColor(pal.tree, pal.low, 0.78);
    const dark = [pal.treeDark[0] * 0.58, pal.treeDark[1] * 0.58, pal.treeDark[2] * 0.58];
    for (let ci = 0; ci < defs.length; ci += 1) {
      const d = defs[ci];
      const pts = [];
      const m = 7;
      for (let j = 0; j < m; j += 1) {
        const a = (j / m) * TAU + (hash2(seed + ci * 31 + j * 5, 9, 43) - 0.5) * 0.35;
        const rr = d.r * (0.82 + hash2(seed + ci * 17 + j * 7, 11, 53) * 0.36);
        const nx = d.nx + Math.cos(a) * rr;
        const ny = d.ny + Math.sin(a) * rr;
        pts.push([cx + nx * rx, cy + ny * ry]);
      }
      const darkMix = clamp(0.5 + 0.55 * (d.nx + d.ny) + (hash2(seed + ci * 23, 13, 59) - 0.5) * 0.16, 0.12, 0.88);
      const col = mixColor(light, dark, darkMix);
      ctx.fillStyle = css(col, 0.38 + darkMix * 0.12);
      this._traceCrownPts(ctx, pts);
      ctx.fill();
    }
  }

  _drawLeafArcs(ctx, cx, cy, rx, ry, seed, pal) {
    // 十来笔短弧线，散布全冠，不排成环
    const count = 10 + Math.floor(hash2(seed, 11, 61) * 3);
    const light = css(mixColor(pal.tree, pal.low, 0.8), 0.62);
    const dark = css([pal.treeDark[0] * 0.55, pal.treeDark[1] * 0.55, pal.treeDark[2] * 0.55], 0.66);
    for (let i = 0; i < count; i += 1) {
      const a = hash2(seed + i * 19, 3, 67) * TAU;
      const rr = 0.08 + 0.62 * Math.sqrt(hash2(seed + i * 13, 7, 71));
      const nx = Math.cos(a) * rr;
      const ny = Math.sin(a) * rr;
      const ang = hash2(seed + i * 29, 11, 73) * TAU;
      const hl = 0.055 + hash2(seed + i * 7, 13, 79) * 0.055;
      const bend = (hash2(seed + i * 31, 17, 83) - 0.5) * hl * 1.2;
      const ex = Math.cos(ang) * hl;
      const ey = Math.sin(ang) * hl;
      const x1 = cx + (nx - ex) * rx;
      const y1 = cy + (ny - ey) * ry;
      const x2 = cx + (nx + ex) * rx;
      const y2 = cy + (ny + ey) * ry;
      const qx = cx + (nx - Math.sin(ang) * bend) * rx;
      const qy = cy + (ny + Math.cos(ang) * bend) * ry;
      ctx.strokeStyle = hash2(seed + i * 37, 19, 89) > 0.55 ? light : dark;
      ctx.lineWidth = 0.95 + hash2(seed + i * 41, 23, 97) * 0.3;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.quadraticCurveTo(qx, qy, x2, y2);
      ctx.stroke();
    }
  }

  _drawTreeBranches(ctx, leanX, trunkEndY, trunkEndX, unit, cx, cy, rx, ry, seed, kind, pal) {
    // 树干伸进树冠后分出 2–3 枝，全部藏在树冠轮廓内
    const count = 2 + (hash2(seed, kind === 'poplar' ? 7 : 9, 43) > 0.4 ? 1 : 0);
    const tFork = 0.88;
    const forkX = 2 * (1 - tFork) * tFork * leanX * 0.35 + tFork * tFork * trunkEndX;
    const forkY = 2 * (1 - tFork) * tFork * (trunkEndY * 0.55) + tFork * tFork * trunkEndY;
    const targets = kind === 'poplar'
      ? [[-0.38, -0.20], [0.40, -0.12], [0.04, -0.62]]
      : [[-0.52, -0.08], [0.52, -0.15], [0.08, -0.58]];
    ctx.strokeStyle = css(mixColor(pal.trunk, pal.ink, 0.22), 0.9);
    ctx.lineWidth = Math.max(1.6, 0.017 * unit);
    for (let i = 0; i < count; i += 1) {
      const [tnx, tny] = targets[i];
      const tx = cx + tnx * rx;
      const ty = cy + tny * ry;
      const mx = (forkX + tx) * 0.5;
      const my = (forkY + ty) * 0.5;
      const kx = mx + (tx - forkX) * 0.08;
      const ky = my + (ty - forkY) * 0.08 - Math.abs(tx - forkX) * 0.06;
      ctx.beginPath();
      ctx.moveTo(forkX, forkY);
      ctx.quadraticCurveTo(kx, ky, tx, ty);
      ctx.stroke();
    }
  }

  _traceCrownPts(ctx, pts) {
    const n = pts.length;
    ctx.beginPath();
    ctx.moveTo((pts[n - 1][0] + pts[0][0]) / 2, (pts[n - 1][1] + pts[0][1]) / 2);
    for (let i = 0; i < n; i += 1) {
      const cur = pts[i];
      const next = pts[(i + 1) % n];
      ctx.quadraticCurveTo(cur[0], cur[1], (cur[0] + next[0]) / 2, (cur[1] + next[1]) / 2);
    }
    ctx.closePath();
  }

  _strokeSketch(ctx, color, width) {
    ctx.save();
    ctx.setLineDash([13, 5, 8, 4]);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  _drawPineCrown(ctx, leanX, unit, seed, pal) {
    // 杉树：一条连续的锯齿状轮廓，四层枝条参差下垂，内部再压明暗叶簇
    const tiers = 4;
    const ptsR = [];
    const info = [];
    for (let k = 0; k < tiers; k += 1) {
      const t = k / (tiers - 1);
      const cxT = leanX * (0.4 + 0.52 * t);
      const halfW = (0.19 + t * 0.15) * unit;
      const notchY = -(0.88 - t * 0.6) * unit;
      const tipY = notchY + (0.1 + 0.01 * t) * unit;
      const jit = (hash2(seed + k * 13, 7, 19) - 0.5) * 0.015 * unit;
      ptsR.push([cxT + halfW * 0.13 + jit, notchY - 0.02 * unit]);
      ptsR.push([cxT + halfW + jit, tipY]);
      info.push({ cxT, halfW, notchY, tipY, jit });
    }
    const ptsL = [];
    for (let k = tiers - 1; k >= 0; k -= 1) {
      const { cxT, halfW, notchY, tipY, jit } = info[k];
      ptsL.push([cxT - halfW + jit, tipY]);
      ptsL.push([cxT - halfW * 0.13 + jit, notchY - 0.02 * unit]);
    }
    const top = [leanX * 0.4, -1.06 * unit];
    const bottom = [leanX * 0.92, -0.11 * unit];
    const pts = [top, ...ptsR, bottom, ...ptsL];
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i += 1) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath();
    ctx.fillStyle = css(mixColor(pal.tree, pal.treeDark, 0.18), 0.92);
    ctx.fill();
    this._strokeSketch(ctx, css(mixColor(pal.treeDark, pal.ink, 0.22), 0.84), 1.15);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i += 1) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath();
    ctx.clip();
    const layers = [
      { color: css(mixColor(pal.tree, pal.ink, 0.34), 0.62), w: 1.5 },
      { color: css(mixColor(pal.tree, pal.low, 0.34), 0.68), w: 1.1 },
    ];
    for (let L = 0; L < layers.length; L += 1) {
      ctx.strokeStyle = layers[L].color;
      ctx.lineWidth = layers[L].w;
      ctx.beginPath();
      for (let k = 0; k < tiers; k += 1) {
        const { cxT, halfW, notchY, tipY } = info[k];
        for (let side = -1; side <= 1; side += 2) {
          if (L === 0) {
            const r = hash2(seed + k * 7 + side, 3, 21);
            const bx0 = cxT + side * halfW * 0.08;
            const by0 = notchY - 0.015 * unit;
            const bx1 = cxT + side * halfW * (0.66 + r * 0.12);
            const by1 = tipY - 0.035 * unit;
            ctx.moveTo(bx0, by0);
            ctx.quadraticCurveTo(cxT + side * halfW * 0.4, notchY + 0.03 * unit, bx1, by1);
          } else {
            for (let j = 0; j < 3; j += 1) {
              const r1 = hash2(seed + k * 11 + j * 5 + side, 7, 29);
              const r2 = hash2(seed + k * 13 + j * 3 + side, 11, 31);
              const fx = cxT + side * halfW * (0.16 + j * 0.15 + r1 * 0.07);
              const fy = lerp(notchY - 0.02 * unit, tipY - 0.02 * unit, 0.3 + r2 * 0.5);
              const len = Math.max(2.5, unit * 0.042);
              ctx.moveTo(fx, fy);
              ctx.quadraticCurveTo(fx + side * len * 0.5, fy - len * 0.25, fx + side * len, fy + len * 0.15);
            }
          }
        }
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  _drawTrees(pal, phase, map, frame, clock, reduced) {
    const ctx = this.ctx;
    const windObj = this._tmpWind;
    for (const tree of map.trees) {
      if (tree.x < this.left - 4 || tree.x > this.right + 4) continue;
      const base = heightAt(map, tree.x);
      const px = this.sx(tree.x);
      const groundY = this.sy(base);
      sampleWind(map, tree.x, base + 4, frame.sim.time, windObj);
      const sway = reduced ? 0 : clamp(windObj.x * 0.05 + Math.sin(clock * 1.1 + tree.seed) * 0.03, -0.2, 0.2);
      const kind = tree.kind;
      const hgtM = (kind === 'poplar' ? 8.6 : kind === 'pine' ? 7.2 : 6.2) * tree.size;
      const unit = hgtM * this.scale; // 树高像素：tree.size 只在这里乘一次
      const leanX = tree.lean * unit;
      const seed = Math.round(tree.seed * 17) | 0;
      ctx.save();
      ctx.translate(px, groundY);
      ctx.rotate(sway * 0.12);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      // 树干：顶端一律收进树冠内部，不伸出树冠
      const trunkEndY = kind === 'pine' ? -0.58 * unit : kind === 'poplar' ? -0.5 * unit : -0.42 * unit;
      const trunkEndX = leanX * 0.8;
      ctx.strokeStyle = css(pal.trunk, 0.92);
      ctx.lineWidth = Math.max(1.8, 0.024 * unit);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(leanX * 0.35, trunkEndY * 0.55, trunkEndX, trunkEndY);
      ctx.stroke();
      const crownFill = css(mixColor(pal.tree, pal.treeDark, 0.16), 0.92);
      const crownStroke = css(mixColor(pal.treeDark, pal.ink, 0.2), 0.84);
      if (kind === 'pine') {
        this._drawPineCrown(ctx, leanX, unit, seed, pal);
      } else if (kind === 'poplar') {
        const cx = leanX * 0.72;
        const cy = -0.65 * unit;
        const rx = 0.205 * unit;
        const ry = 0.42 * unit;
        const geom = this._drawLeafCrown(ctx, cx, cy, rx, ry, seed, 'poplar', crownFill, crownStroke);
        ctx.save();
        this._traceLeafCrown(ctx, geom);
        ctx.clip();
        this._drawLeafClumps(ctx, cx, cy, rx, ry, seed, pal);
        this._drawLeafArcs(ctx, cx, cy, rx, ry, seed, pal);
        this._drawTreeBranches(ctx, leanX, trunkEndY, trunkEndX, unit, cx, cy, rx, ry, seed, 'poplar', pal);
        ctx.restore();
      } else {
        const cx = leanX * 0.85;
        const cy = -0.62 * unit;
        const rx = 0.42 * unit;
        const ry = 0.33 * unit;
        const geom = this._drawLeafCrown(ctx, cx, cy, rx, ry, seed, 'round', crownFill, crownStroke);
        ctx.save();
        this._traceLeafCrown(ctx, geom);
        ctx.clip();
        this._drawLeafClumps(ctx, cx, cy, rx, ry, seed, pal);
        this._drawLeafArcs(ctx, cx, cy, rx, ry, seed, pal);
        this._drawTreeBranches(ctx, leanX, trunkEndY, trunkEndX, unit, cx, cy, rx, ry, seed, 'round', pal);
        ctx.restore();
      }
      ctx.restore();
    }
  }
  _drawHouses(pal, phase, map, frame, clock, reduced) {
    const ctx = this.ctx;
    const windObj = this._tmpWind;
    for (const house of map.houses) {
      if (house.x < this.left - 12 || house.x > this.right + 12) continue;
      const base = heightAt(map, house.x);
      const px = this.sx(house.x);
      const py = this.sy(base);
      const scale = this.scale;
      const w = house.w * scale;
      const h = house.h * scale;
      const roof = house.roof * scale;
      // 房宽范围（含一点屋檐）内地面最低点：石基一直补到那里，斜坡上不再悬空
      let minGround = base;
      const footMin = Math.max(0, house.x - house.w * 0.55);
      const footMax = Math.min(map.width, house.x + house.w * 0.55);
      for (let x = footMin; x <= footMax + 0.001; x += 0.25) {
        const g = heightAt(map, x);
        if (g < minGround) minGround = g;
      }
      const dropPx = Math.max(0, base - minGround) * scale;
      ctx.save();
      ctx.translate(px, py);
      // 石基
      const plinthTop = -0.14 * scale;
      const plinthBottom = dropPx + 0.3 * scale;
      const plinthW = w * 1.1;
      ctx.fillStyle = css(mixColor(pal.rock, pal.ink, 0.18), 0.97);
      ctx.strokeStyle = css(pal.ink, 0.82);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(-plinthW * 0.5, plinthTop);
      ctx.lineTo(plinthW * 0.5, plinthTop);
      ctx.lineTo(plinthW * 0.5, plinthBottom);
      ctx.lineTo(-plinthW * 0.5, plinthBottom);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // 石缝
      ctx.strokeStyle = css(pal.ink, 0.42);
      ctx.lineWidth = 1.0;
      ctx.beginPath();
      const rows = Math.max(1, Math.round((plinthBottom - plinthTop) / Math.max(6, 0.5 * scale)));
      for (let r = 1; r < rows; r += 1) {
        const yy = plinthTop + ((plinthBottom - plinthTop) * r) / rows;
        ctx.moveTo(-plinthW * 0.5, yy);
        ctx.lineTo(plinthW * 0.5, yy);
      }
      const midY = (plinthTop + plinthBottom) / 2;
      for (let c = 1; c < 4; c += 1) {
        const xx = -plinthW * 0.5 + (plinthW * c) / 4;
        ctx.moveTo(xx, plinthTop + 1);
        ctx.lineTo(xx, midY);
      }
      ctx.stroke();
      // 墙
      ctx.fillStyle = css(pal.house, 0.95);
      ctx.strokeStyle = css(pal.ink, 0.82);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(-w * 0.5, 0);
      ctx.lineTo(-w * 0.48, -h);
      ctx.lineTo(w * 0.5, -h * 0.97);
      ctx.lineTo(w * 0.52, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // 屋顶
      ctx.fillStyle = css(pal.roof, 0.92);
      ctx.beginPath();
      ctx.moveTo(-w * 0.62, -h + 1);
      ctx.lineTo(-w * 0.36, -h - roof);
      ctx.lineTo(w * 0.38, -h - roof * 0.94);
      ctx.lineTo(w * 0.64, -h + 2);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // 窗（暮色/夜里亮灯）
      const lit = Math.max(smooth01((phase - 0.3) / 0.25), clamp(frame.darkMix ?? 0, 0, 1));
      const winW = w * 0.2 * house.window;
      const winH = winW * 1.05;
      ctx.fillStyle = css(pal.window, 0.28 + 0.68 * lit);
      ctx.strokeStyle = css(pal.ink, 0.75);
      ctx.lineWidth = 1.2;
      ctx.fillRect(-winW * 0.5, -h * 0.68, winW, winH);
      ctx.strokeRect(-winW * 0.5, -h * 0.68, winW, winH);
      ctx.beginPath();
      ctx.moveTo(0, -h * 0.68);
      ctx.lineTo(0, -h * 0.68 + winH);
      ctx.moveTo(-winW * 0.5, -h * 0.68 + winH * 0.5);
      ctx.lineTo(winW * 0.5, -h * 0.68 + winH * 0.5);
      ctx.stroke();
      // 门
      ctx.fillStyle = css(mixColor(pal.roof, pal.ink, 0.4), 0.85);
      ctx.fillRect(w * 0.14, -h * 0.46, w * 0.16, h * 0.45);
      // 烟囱与炊烟（提示风向）
      const chX = w * 0.26;
      const chTop = -h - roof * 0.85;
      ctx.fillStyle = css(pal.roof, 0.95);
      ctx.fillRect(chX, chTop - 2, w * 0.075, roof * 0.75 + h * 0.12);
      ctx.strokeRect(chX, chTop - 2, w * 0.075, roof * 0.75 + h * 0.12);
      sampleWind(map, house.x, base + house.h + house.roof + 2, frame.sim.time, windObj);
      for (let k = 0; k < 4; k += 1) {
        const age = ((clock * 0.28 + k * 0.25) % 1);
        const rise = age * 4.8;
        const drift = windObj.x * age * 2.8;
        const pxSmoke = chX + (drift * scale) + Math.sin(age * 5 + k) * 3;
        const pySmoke = chTop - 4 - rise * scale;
        const rad = (4 + age * 9);
        ctx.beginPath();
        ctx.arc(pxSmoke, pySmoke, rad, 0, TAU);
        ctx.fillStyle = css(pal.inkSoft, 0.16 * (1 - age));
        ctx.fill();
      }
      ctx.restore();
    }
  }

  _drawWires(pal, phase, map, frame, clock) {
    const ctx = this.ctx;
    for (const wire of map.wires) {
      if (wire.x1 < this.left - 6 || wire.x0 > this.right + 6) continue;
      const y0 = surfaceAt(map, wire.x0);
      const y1 = surfaceAt(map, wire.x1);
      const top = wire.y + 1.7;
      // 电线杆
      ctx.strokeStyle = css(pal.ink, 0.78);
      ctx.lineWidth = 2.0;
      for (const [wx, wy] of [[wire.x0, y0], [wire.x1, y1]]) {
        const px = this.sx(wx);
        const pyTop = this.sy(top);
        const pyBase = this.sy(wy);
        ctx.beginPath();
        ctx.moveTo(px, pyBase);
        ctx.lineTo(px + 0.01, pyTop);
        ctx.moveTo(px - 0.9 * this.scale, pyTop + 0.55 * this.scale);
        ctx.lineTo(px + 0.9 * this.scale, pyTop + 0.55 * this.scale);
        ctx.stroke();
      }
      // 弧垂电线
      ctx.beginPath();
      for (let i = 0; i <= 18; i += 1) {
        const x = lerp(wire.x0, wire.x1, i / 18);
        const yy = wire.y - wire.sag * 4 * (i / 18) * (1 - i / 18);
        const px = this.sx(x);
        const py = this.sy(yy);
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.strokeStyle = css(pal.ink, 0.72);
      ctx.lineWidth = 1.3;
      ctx.stroke();
    }
  }

  _drawTrace(pal, frame) {
    const trace = frame.trace || [];
    if (trace.length < 2) return;
    const ctx = this.ctx;
    ctx.beginPath();
    let started = false;
    for (const pt of trace) {
      if (!Array.isArray(pt) || pt.length < 2) continue;
      const px = this.sx(pt[0]);
      const py = this.sy(pt[1]);
      if (!started) { ctx.moveTo(px, py); started = true; } else ctx.lineTo(px, py);
    }
    ctx.strokeStyle = css(pal.inkSoft, 0.34);
    ctx.lineWidth = 1.3;
    ctx.setLineDash([3, 6]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  /* --------------------------- 花序与种子 --------------------------- */

  _puffSprite(radius, seed) {
    const R = Math.max(8, Math.round(radius));
    const key = R + ':' + seed;
    const cached = this.puffCache.get(key);
    if (cached) return cached;
    const box = Math.ceil(R * 2.3);
    const px = Math.round(box * 2);
    const tile = document.createElement('canvas');
    tile.width = px;
    tile.height = px;
    const g = tile.getContext('2d');
    if (!g) return null;
    g.scale(px / box, px / box);
    g.translate(box / 2, box / 2);
    const rng = createRng(0x9e3f + (seed | 0) * 131 + R * 7);
    // 柔和的白色绒雾
    const glow = g.createRadialGradient(0, 0, R * 0.05, 0, 0, R * 1.12);
    glow.addColorStop(0, 'rgba(253,251,244,0.44)');
    glow.addColorStop(0.62, 'rgba(251,249,242,0.15)');
    glow.addColorStop(1, 'rgba(251,249,242,0)');
    g.fillStyle = glow;
    g.beginPath();
    g.arc(0, 0, R * 1.12, 0, TAU);
    g.fill();
    // 60–90 粒小冠毛分布在球面上：每粒是 9–11 根极细短线组成的小伞
    const seedCount = Math.round(72 + rng() * 12);
    const seeds = [];
    for (let i = 0; i < seedCount; i += 1) {
      const rr = Math.sqrt((i + 0.5) / seedCount) * R * 0.82;
      const theta = i * 2.399963229728653 + (rng() - 0.5) * 0.24;
      const x = Math.cos(theta) * rr;
      const y = Math.sin(theta) * rr;
      // 近处（偏下方/前方）更亮，远处更淡
      const depth = clamp(0.34 + 0.62 * ((y / R) * 0.45 + 0.5) + (rng() - 0.5) * 0.26, 0.24, 1);
      seeds.push({ x, y, depth, theta });
    }
    seeds.sort((a, b) => a.depth - b.depth);
    for (const s of seeds) {
      const outward = s.theta;
      const dir = outward + (rng() - 0.5) * 0.5;
      const baseX = s.x - Math.cos(outward) * R * 0.055;
      const baseY = s.y - Math.sin(outward) * R * 0.055;
      const filaments = 9 + Math.floor(rng() * 3);
      const span = 0.9 + rng() * 0.22;
      const len = R * (0.15 + 0.08 * rng()) * (0.72 + 0.42 * s.depth);
      const alpha = clamp(0.28 + 0.68 * s.depth, 0.26, 0.98);
      g.strokeStyle = `rgba(253,251,244,${alpha.toFixed(3)})`;
      g.lineWidth = 0.42 + 0.36 * s.depth;
      g.lineCap = 'round';
      g.beginPath();
      for (let f = 0; f < filaments; f += 1) {
        const u = filaments === 1 ? 0.5 : f / (filaments - 1);
        const a = dir + (u - 0.5) * 2 * span;
        const l = len * (0.78 + 0.3 * rng());
        const tipX = baseX + Math.cos(a) * l;
        const tipY = baseY + Math.sin(a) * l;
        const mx = baseX + Math.cos(a + (u - 0.5) * 0.5) * l * 0.5;
        const my = baseY + Math.sin(a + (u - 0.5) * 0.5) * l * 0.5;
        g.moveTo(baseX, baseY);
        g.quadraticCurveTo(mx, my, tipX, tipY);
      }
      g.stroke();
      // 小伞柄端的一粒种子（浅褐色）
      g.fillStyle = `rgba(150,122,94,${(0.42 + 0.46 * s.depth).toFixed(3)})`;
      g.beginPath();
      g.ellipse(baseX, baseY, Math.max(0.8, R * 0.022), Math.max(1.25, R * 0.032), outward, 0, TAU);
      g.fill();
    }
    // 中心浅褐色花托
    const recR = R * 0.15;
    g.fillStyle = 'rgba(176,146,112,0.94)';
    g.beginPath();
    g.arc(0, 0, recR, 0, TAU);
    g.fill();
    g.strokeStyle = 'rgba(110,86,64,0.58)';
    g.lineWidth = 1;
    g.stroke();
    g.fillStyle = 'rgba(110,86,64,0.52)';
    g.beginPath();
    for (let i = 0; i < 10; i += 1) {
      const a = i * 2.399963229728653;
      const rr = recR * (0.2 + 0.55 * hash2(i, 3, 9));
      const dx = Math.cos(a) * rr;
      const dy = Math.sin(a) * rr;
      const dr = Math.max(0.5, recR * 0.12);
      g.moveTo(dx + dr, dy);
      g.arc(dx, dy, dr, 0, TAU);
    }
    g.fill();
    const sprite = { tile, box };
    if (this.puffCache.size > 24) this.puffCache.clear();
    this.puffCache.set(key, sprite);
    return sprite;
  }

  _drawPuffBall(ctx, radius, pal, opts = {}) {
    // 离屏画一次后贴图：小冠毛球在每帧只做一次 drawImage
    const sprite = this._puffSprite(radius, opts.seed || 7);
    if (!sprite) return;
    const half = sprite.box / 2;
    ctx.drawImage(sprite.tile, -half, -half, sprite.box, sprite.box);
  }
  _drawYellowBloom(ctx, rad, pal, opts = {}) {
    // 黄色蒲公英花：两层细长花瓣叠起来，中间是带花蕊点的花盘
    const seed = opts.seed || 5;
    const petalCount = opts.petals || (rad < 10 ? 13 : 26);
    const flower = pal.flower;
    const ink = pal.ink || [29, 43, 48];
    const cloud = pal.cloud || [255, 255, 255];
    const deep = mixColor(flower, ink, 0.28);
    const pale = mixColor(flower, cloud, 0.36);
    for (let layer = 0; layer < 2; layer += 1) {
      const count = layer === 0 ? petalCount : petalCount + 4;
      const len = rad * (layer === 0 ? 1.02 : 0.84);
      const halfW = rad * (layer === 0 ? 0.11 : 0.1);
      const rot = layer * 0.5 + (hash2(seed, layer + 3, 11) - 0.5) * 0.3;
      ctx.beginPath();
      for (let i = 0; i < count; i += 1) {
        const r = hash2(seed + i * 3, layer + 5, 17);
        const a = (i / count) * TAU + rot + (r - 0.5) * 0.16;
        const l = len * (0.82 + r * 0.24);
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        const x0 = ca * rad * 0.16;
        const y0 = sa * rad * 0.16;
        const x1 = ca * l;
        const y1 = sa * l;
        const nx = -sa;
        const ny = ca;
        const w = halfW * (0.7 + r * 0.5);
        ctx.moveTo(x0, y0);
        ctx.quadraticCurveTo(ca * l * 0.55 + nx * w, sa * l * 0.55 + ny * w, x1, y1);
        ctx.quadraticCurveTo(ca * l * 0.55 - nx * w, sa * l * 0.55 - ny * w, x0, y0);
        ctx.closePath();
      }
      ctx.fillStyle = css(layer === 0 ? deep : (opts.pale ? pale : flower), layer === 0 ? 0.88 : 0.95);
      ctx.fill();
      if (rad > 9) {
        ctx.strokeStyle = css(deep, 0.32);
        ctx.lineWidth = 0.8;
        ctx.stroke();
      }
    }
    const cr = rad * 0.27;
    ctx.beginPath();
    ctx.arc(0, 0, cr, 0, TAU);
    ctx.fillStyle = css(mixColor(flower, ink, 0.42), 0.95);
    ctx.fill();
    const dots = rad < 10 ? 7 : 16;
    ctx.fillStyle = css(pale, 0.85);
    ctx.beginPath();
    for (let i = 0; i < dots; i += 1) {
      const a = (i / dots) * TAU + 0.3;
      const rr = cr * (0.25 + 0.55 * hash2(seed + i, 7, 13));
      const x = Math.cos(a) * rr;
      const y = Math.sin(a) * rr;
      const dr = Math.max(0.6, cr * 0.11);
      ctx.moveTo(x + dr, y);
      ctx.arc(x, y, dr, 0, TAU);
    }
    ctx.fill();
  }

  _drawStartStalk(pal, phase, map, frame, clock, reduced) {
    const ctx = this.ctx;
    const sx0 = map.start.x;
    const baseY = surfaceAt(map, sx0);
    const top = map.start.y;
    if (sx0 < this.left - 4 || sx0 > this.right + 4) return;
    const bx = this.sx(sx0);
    const by = this.sy(baseY);
    const ty = this.sy(top);
    const windObj = this._tmpWind;
    sampleWind(map, sx0, top, frame.sim.time, windObj);
    const sway = reduced ? 0 : clamp(windObj.x * 0.018, -0.09, 0.09) * Math.sin(clock * 1.1) + (frame.phase === 'ready' ? 0 : 0);
    const tipX = bx + sway * 26;
    // 茎
    ctx.strokeStyle = css(pal.ink, 0.82);
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.moveTo(bx, by);
    ctx.quadraticCurveTo(bx - 8 + sway * 8, (by + ty) / 2, tipX, ty);
    ctx.stroke();
    // 根叶
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(bx, by - 1);
    ctx.quadraticCurveTo(bx - 16, by - 14, bx - 27, by - 9);
    ctx.moveTo(bx, by - 1);
    ctx.quadraticCurveTo(bx + 15, by - 13, bx + 27, by - 8);
    ctx.moveTo(bx - 2, by - 20);
    ctx.quadraticCurveTo(bx - 20, by - 27, bx - 28, by - 38);
    ctx.stroke();

    if (frame.phase === 'ready') {
      // 完整的蒲公英花头：层层细绒毛的白色绒球 + 最前的一粒主角种子
      const R = this._seedRadius(frame);
      const radius = Math.max(36, R * 2.1);
      ctx.save();
      ctx.translate(tipX, ty);
      const tilt = reduced ? 0 : Math.sin(clock * 1.15) * 0.05 + clamp(windObj.x * 0.03, -0.16, 0.16);
      ctx.rotate(tilt);
      this._drawPuffBall(ctx, radius, pal, { seed: 9 });
      // 主角种子在花头中心略偏右
      this._drawSeed(ctx, radius * 0.1, -radius * 0.02, R * 0.84, {
        openness: 1,
        wetness: 0,
        shape: frame.article ? frame.article.shape : 'straight',
        typeId: frame.sim.typeId,
        tilt: 0,
        time: clock,
        reduced,
        relSpeed: 0.5,
        palette: pal,
      });
      ctx.restore();
    } else {
      // 飞走后的空花托
      ctx.save();
      ctx.translate(tipX, ty);
      ctx.beginPath();
      ctx.arc(0, 0, 4.2, 0, TAU);
      ctx.fillStyle = css(pal.seed, 0.5);
      ctx.fill();
      ctx.strokeStyle = css(pal.ink, 0.7);
      ctx.lineWidth = 1.1;
      for (let i = 0; i < 6; i += 1) {
        const a = (i / 6) * TAU + 0.4;
        ctx.moveTo(Math.cos(a) * 3, Math.sin(a) * 3);
        ctx.lineTo(Math.cos(a) * 7.5, Math.sin(a) * 7.5 - 2.5);
      }
      ctx.stroke();
      ctx.restore();
    }
  }

  _drawMiniSeedFluff(ctx, ox, oy, angle, len, pal) {
    ctx.save();
    ctx.translate(ox, oy);
    ctx.rotate(angle + Math.PI / 2);
    ctx.strokeStyle = css(pal.ink, 0.5);
    ctx.lineWidth = 1.05;
    for (let k = -3; k <= 3; k += 1) {
      const a = k * 0.16;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(Math.sin(a) * len * 0.55, -len * 0.5, Math.sin(a) * len, -len);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(0, 0, 1.5, 0, TAU);
    ctx.fillStyle = css(pal.seed, 0.65);
    ctx.fill();
    ctx.restore();
  }

  _seedRadius(frame) {
    const base = Math.min(this.w, this.h) * 0.058;
    return clamp(base, 21, 44) * (frame.phase === 'ready' ? 1.04 : 1);
  }

  _drawSeed(ctx, cx, cy, radius, opts) {
    const pal = opts.palette;
    const shape = opts.shape || 'straight';
    const openness = clamp(opts.openness, 0, 1);
    const wet = clamp(opts.wetness || 0, 0, 1);
    const typeId = opts.typeId || 0;
    const reduced = Boolean(opts.reduced);
    const R = radius;
    const beakLen = typeId === 1 ? R * 1.24 : R * 0.86;
    const hubY = -R * 0.1;
    const spreadBase = lerp(0.16, 1.12, Math.pow(openness, 0.8));
    const n = typeId === 1 ? 24 : 28;
    const wetDroop = wet * 0.16;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(opts.tilt || 0);

    // 主角光晕：经过深色树冠、房屋或夜色时也能看清种子轮廓
    const glowR = R * 1.62;
    const glow = ctx.createRadialGradient(0, -R * 0.18, R * 0.12, 0, -R * 0.18, glowR);
    glow.addColorStop(0, css(pal.seedGlow, 0.42));
    glow.addColorStop(0.55, css(pal.seedGlow, 0.2));
    glow.addColorStop(1, css(pal.seedGlow, 0));
    ctx.save();
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(0, -R * 0.18, glowR, 0, TAU);
    ctx.fill();
    ctx.restore();

    // 涡环：张开且相对气流足够大时，冠毛上方悬一圈分离的涡环
    const rel = opts.relSpeed || 0;
    if (openness > 0.3 && rel > 0.2) {
      const ringY = hubY - R * (0.86 + 0.2 * openness) - R * 0.22;
      const rr = R * (0.42 + 0.1 * openness);
      const alpha = clamp((rel - 0.15) / 1.2, 0, 1) * openness * 0.42;
      const rot = reduced ? 0 : (opts.time || 0) * 0.65;
      ctx.strokeStyle = css(pal.ink, alpha);
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.ellipse(0, ringY, rr, Math.max(2.2, R * 0.085), 0, 0, TAU);
      ctx.stroke();
      for (let k = 0; k < 8; k += 1) {
        const a = (k / 8) * TAU + rot;
        const px = Math.cos(a) * rr;
        const py = ringY + Math.sin(a) * Math.max(2.2, R * 0.085);
        ctx.beginPath();
        ctx.arc(px, py, 1.4, 0, TAU);
        ctx.fillStyle = css(pal.ink, alpha * 1.2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(px - Math.cos(a + 0.9) * 3.2, py - Math.sin(a + 0.9) * 1.3, 1.0, 0, TAU);
        ctx.fill();
      }
    }

    // 冠毛
    const inkA = 0.84;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const wetTint = mixColor(pal.ink, pal.water, wet * 0.45);
    const dropPoints = [];
    const strands = [];
    for (let i = 0; i < n; i += 1) {
      const f = n === 1 ? 0 : (i / (n - 1)) * 2 - 1;
      const spread = spreadBase * (0.9 + 0.12 * hash2(i, 3, 9));
      const ang = f * spread;
      const len = R * (0.94 + 0.14 * hash2(i, 5, 2)) * (1 - wetDroop * (0.4 + 0.3 * hash2(i, 8, 4)));
      const tipX = Math.sin(ang) * len + f * wetDroop * R * 0.4;
      const tipY = hubY - Math.cos(ang) * len + wetDroop * R * 0.55;
      const midX = Math.sin(ang) * len * 0.52;
      const midY = hubY - Math.cos(ang) * len * 0.52;
      strands.push({ i, f, ang, len, tipX, tipY, midX, midY });
    }
    // 两遍绘制：先浅色宽线打底形成轮廓光晕，再画墨线；每遍所有冠毛合成一条路径，减少绘制调用
    for (let pass = 0; pass < 2; pass += 1) {
      const halo = pass === 0;
      const strandColor = halo ? css(pal.seedGlow, 0.62) : css(mixColor(wetTint, pal.seedGlow, 0.22), inkA - 0.12);
      ctx.strokeStyle = strandColor;
      ctx.fillStyle = strandColor;
      ctx.lineWidth = halo ? 2.7 : 0.95;
      ctx.beginPath();
      for (const s of strands) {
        const { i, f, ang, len, tipX, tipY, midX, midY } = s;
        if (shape === 'sine') {
          const s1 = Math.sin(ang * 3.1 + i * 0.7) * R * 0.17;
          const s2 = -Math.sin(ang * 3.1 + i * 0.7 + 1.1) * R * 0.12;
          ctx.moveTo(0, hubY);
          ctx.bezierCurveTo(midX + s1, midY, midX + s2, hubY - len * 0.78, tipX, tipY);
        } else if (shape === 'resistor') {
          // 前 60% 细线，接着电阻折线，再收尾到端绒
          const k = 0.62;
          const bx = Math.sin(ang) * len * k;
          const by = hubY - Math.cos(ang) * len * k;
          ctx.moveTo(0, hubY);
          ctx.quadraticCurveTo(Math.sin(ang) * len * 0.3, hubY - Math.cos(ang) * len * 0.32, bx, by);
          const ux = Math.sin(ang);
          const uy = -Math.cos(ang);
          const px = Math.cos(ang);
          const py = Math.sin(ang);
          const seg = len * 0.09;
          let cxr = bx;
          let cyr = by;
          for (let st = 0; st < 4; st += 1) {
            const zig = st % 2 === 0 ? 1 : -1;
            cxr += ux * seg + px * zig * seg * 0.55;
            cyr += uy * seg + py * zig * seg * 0.55;
            ctx.lineTo(cxr, cyr);
          }
          ctx.lineTo(tipX, tipY);
        } else if (shape === 'circle') {
          const k = 0.78;
          const ex = Math.sin(ang) * len * k;
          const ey = hubY - Math.cos(ang) * len * k;
          ctx.moveTo(0, hubY);
          ctx.quadraticCurveTo(Math.sin(ang) * len * 0.36, hubY - Math.cos(ang) * len * 0.36, ex, ey);
          const ccx = ex + Math.sin(ang) * R * 0.085;
          const ccy = ey - Math.cos(ang) * R * 0.085;
          ctx.moveTo(ccx + R * 0.09, ccy);
          ctx.arc(ccx, ccy, R * 0.09, 0, TAU);
        } else {
          // straight：直线冠毛，轻微弧度
          const curve = f * R * 0.08;
          ctx.moveTo(0, hubY);
          ctx.quadraticCurveTo(midX + curve, midY - R * 0.02, tipX, tipY);
        }
      }
      ctx.stroke();
      if (shape !== 'circle') {
        ctx.beginPath();
        for (const s of strands) {
          const rad = shape === 'resistor' ? 1.3 : 1.25;
          ctx.moveTo(s.tipX + rad, s.tipY);
          ctx.arc(s.tipX, s.tipY, rad, 0, TAU);
        }
        ctx.fill();
      }
      if (!halo) {
        // 冠毛末端的细碎分叉，像手绘的绒
        ctx.beginPath();
        for (const s of strands) {
          if (s.i % 3 !== 0) continue;
          const d = Math.max(1.4, R * 0.06);
          ctx.moveTo(s.tipX, s.tipY);
          ctx.lineTo(s.tipX - d * 0.85, s.tipY - d * 0.55);
          ctx.moveTo(s.tipX, s.tipY);
          ctx.lineTo(s.tipX + d * 0.72, s.tipY - d * 0.68);
        }
        ctx.strokeStyle = css(wetTint, 0.5);
        ctx.lineWidth = 0.82;
        ctx.stroke();
        for (const s of strands) if (s.i % 4 === 1) dropPoints.push([s.midX * 1.2, s.midY, s.i]);
      }
    }

    // 湿气水珠
    if (wet > 0.06) {
      const drops = Math.min(dropPoints.length, Math.ceil(wet * 8));
      for (let d = 0; d < drops; d += 1) {
        const [dx, dy, idx] = dropPoints[(d * 3 + 1) % dropPoints.length];
        const ox = dx + (hash2(idx, 11, 3) - 0.5) * R * 0.16;
        const oy = dy + (hash2(idx, 13, 5) - 0.5) * R * 0.14;
        const rr = Math.max(1.3, R * 0.06);
        ctx.beginPath();
        ctx.arc(ox, oy, rr, 0, TAU);
        ctx.fillStyle = css(pal.waterLight, 0.82);
        ctx.fill();
        ctx.lineWidth = 0.8;
        ctx.strokeStyle = css(pal.ink, 0.45);
        ctx.stroke();
      }
    }

    // 喙与种子本体：先浅色宽描边/放大椭圆做光晕，再画墨线
    const seedY = hubY + beakLen + R * 0.11;
    ctx.strokeStyle = css(pal.seedGlow, 0.5);
    ctx.lineWidth = 4.4;
    ctx.beginPath();
    ctx.moveTo(0, hubY);
    ctx.quadraticCurveTo(R * 0.045, hubY + beakLen * 0.45, R * 0.02, hubY + beakLen);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(0, seedY, R * (typeId === 2 ? 0.125 : 0.105) + 1.8, R * 0.2 + 1.8, 0.06, 0, TAU);
    ctx.fillStyle = css(pal.seedGlow, 0.46);
    ctx.fill();
    // 墨线喙与种子
    ctx.strokeStyle = css(pal.ink, 0.92);
    ctx.fillStyle = css(pal.ink, 0.9);
    ctx.lineWidth = 1.55;
    ctx.beginPath();
    ctx.moveTo(0, hubY);
    ctx.quadraticCurveTo(R * 0.045, hubY + beakLen * 0.45, R * 0.02, hubY + beakLen);
    ctx.stroke();
    // 种子
    ctx.beginPath();
    ctx.ellipse(0, seedY, R * (typeId === 2 ? 0.125 : 0.105), R * 0.2, 0.06, 0, TAU);
    ctx.fillStyle = css(mixColor(pal.seed, pal.ink, 0.45), 0.92);
    ctx.fill();
    ctx.lineWidth = 1.0;
    ctx.strokeStyle = css(pal.ink, 0.9);
    ctx.stroke();
    // 种子上一点高光
    ctx.beginPath();
    ctx.arc(-R * 0.028, seedY - R * 0.05, Math.max(1.2, R * 0.032), 0, TAU);
    ctx.fillStyle = css(pal.inkSoft, 0.55);
    ctx.fill();

    // 花托小圆
    ctx.beginPath();
    ctx.arc(0, hubY, Math.max(1.6, R * 0.055), 0, TAU);
    ctx.fillStyle = css(pal.seed, 0.85);
    ctx.fill();
    ctx.lineWidth = 0.9;
    ctx.strokeStyle = css(pal.ink, 0.8);
    ctx.stroke();

    ctx.restore();
  }

  _drawFlightOrPlant(pal, phase, map, frame, clock, reduced) {
    const ctx = this.ctx;
    const { sim, result } = frame;
    const styleShape = frame.article ? frame.article.shape : 'straight';

    if (frame.phase === 'ready' || frame.phase === 'flying' || frame.phase === 'paused') {
      if (frame.phase === 'ready') return; // 主角种子已画在花头里
      const px = this.sx(sim.x);
      const py = this.sy(sim.y);
      if (px < -120 || px > this.w + 120) return;
      const wind = sim.windNow();
      const rvx = sim.vx - wind.x;
      const rvy = sim.vy - wind.y;
      const relSpeed = Math.hypot(rvx, rvy);
      const tilt = clamp(rvx * 0.075, -0.52, 0.52) + (reduced ? 0 : Math.sin(clock * 2.2) * 0.035);
      const R = this._seedRadius(frame);
      // 飞行时在种子下方画一条极淡的定位影，帮助看清落点
      ctx.save();
      ctx.globalAlpha = 0.16;
      ctx.strokeStyle = css(pal.ink, 0.5);
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 7]);
      ctx.beginPath();
      ctx.moveTo(px, py + R * 0.8);
      ctx.lineTo(px, this.sy(surfaceAt(map, sim.x)));
      ctx.stroke();
      ctx.restore();

      this._drawSeed(ctx, px, py, R, {
        openness: sim.openness,
        wetness: sim.wetness,
        shape: styleShape,
        typeId: sim.typeId,
        tilt,
        time: clock,
        reduced,
        relSpeed,
        palette: pal,
      });

      // 停在电线上的小小晃动提示
      if (sim.wireIndex >= 0) {
        const wire = map.wires[sim.wireIndex];
        const wy = this.sy(wire.y);
        ctx.strokeStyle = css(pal.ink, 0.25);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.ellipse(px, wy + 2, 22, 4, 0, 0, TAU);
        ctx.stroke();
      }
      return;
    }

    // 结束/结果阶段：在落点画种子与生长
    const x = result ? result.x : sim.x;
    const baseY = surfaceAt(map, x);
    const onWater = result && result.material === 'water';
    const bx = this.sx(x);
    const by = this.sy(onWater ? map.lake.level : baseY);
    if (bx < -120 || bx > this.w + 120) return;
    const R = this._seedRadius(frame) * 0.9;
    const progress = clamp(frame.endingProgress ?? 1, 0, 1);
    const ending = frame.phase === 'ending';
    const e = ending ? progress : 1;

    if (onWater) {
      // 落在湖面：种子与涟漪
      const bob = reduced ? 0 : Math.sin(clock * 2.1) * 2;
      ctx.save();
      ctx.translate(bx, by + 2 + bob);
      ctx.rotate(0.5);
      this._drawSeed(ctx, 0, -R * 0.3, R * 0.62, {
        openness: 0.45,
        wetness: 1,
        shape: styleShape,
        typeId: sim.typeId,
        tilt: 0,
        time: clock,
        reduced,
        relSpeed: 0,
        palette: pal,
      });
      ctx.restore();
      ctx.strokeStyle = css(pal.waterLight, 0.5);
      ctx.lineWidth = 1.2;
      for (let i = 1; i <= 3; i += 1) {
        const rr = i * 16 + (reduced ? 0 : (clock * 16) % 16);
        ctx.beginPath();
        ctx.ellipse(bx, by + 2, rr, rr * 0.28, 0, 0, TAU);
        ctx.stroke();
      }
      return;
    }

    const germinated = result && result.germinated;
    if (!germinated) {
      // 未发芽：种子静静躺在地表
      ctx.save();
      ctx.translate(bx, by - 3);
      ctx.rotate(-0.35);
      this._drawSeed(ctx, 0, -R * 0.25, R * 0.6, {
        openness: 0.55,
        wetness: result && result.material === 'wet' ? 1 : 0.25,
        shape: styleShape,
        typeId: sim.typeId,
        tilt: 0,
        time: clock,
        reduced,
        relSpeed: 0,
        palette: pal,
      });
      ctx.restore();
      return;
    }

    // 发芽：茎、叶、花头随季节快进长出
    const grow = smooth01(e);
    const stemH = (0.35 + 2.7 * grow) * this.scale;
    const sway = reduced ? 0 : Math.sin(clock * 1.3 + 1) * 2;
    ctx.save();
    ctx.translate(bx, by);
    // 小土堆
    ctx.beginPath();
    ctx.ellipse(0, 0, 14 + 10 * grow, 4 + 2 * grow, 0, 0, TAU);
    ctx.fillStyle = css(mixColor(pal.loam, pal.ink, 0.25), 0.85);
    ctx.fill();
    ctx.lineWidth = 1.3;
    ctx.strokeStyle = css(pal.ink, 0.75);
    ctx.stroke();
    // 茎
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(sway * 0.4, -stemH * 0.55, sway, -stemH);
    ctx.strokeStyle = css(pal.ink, 0.85);
    ctx.lineWidth = 2.0;
    ctx.stroke();
    // 叶
    if (grow > 0.12) {
      const leaf = smooth01((grow - 0.12) / 0.4);
      ctx.lineWidth = 1.7;
      ctx.beginPath();
      ctx.moveTo(0, -2);
      ctx.quadraticCurveTo(-18 * leaf, -12 * leaf, -30 * leaf, -10 * leaf);
      ctx.moveTo(0, -2);
      ctx.quadraticCurveTo(17 * leaf, -12 * leaf, 29 * leaf, -9 * leaf);
      ctx.moveTo(-1, -stemH * 0.42);
      ctx.quadraticCurveTo(-12 * leaf, -stemH * 0.5, -18 * leaf, -stemH * 0.62);
      ctx.moveTo(1, -stemH * 0.58);
      ctx.quadraticCurveTo(11 * leaf, -stemH * 0.66, 16 * leaf, -stemH * 0.78);
      ctx.stroke();
    }
    // 花头：先闭合花苞 → 黄色小花 → 白色绒球
    if (grow > 0.3) {
      const headT = smooth01((grow - 0.3) / 0.55);
      const hx = sway;
      const hy = -stemH;
      const plantScale = clamp(this.scale / 14, 0.8, 1.35);
      if (ending && e < 0.36) {
        // 花苞 / 初开
        ctx.beginPath();
        ctx.ellipse(hx, hy - 5, 5 + 4 * headT, 8 + 7 * headT, 0, 0, TAU);
        ctx.fillStyle = css(pal.flower, 0.9);
        ctx.fill();
        ctx.strokeStyle = css(pal.ink, 0.8);
        ctx.lineWidth = 1.2;
        ctx.stroke();
      } else if (ending && e < 0.66) {
        // 黄色蒲公英花：层层细长花瓣
        const frad = (8 + 16 * headT) * plantScale;
        ctx.save();
        ctx.translate(hx, hy - frad * 0.32);
        this._drawYellowBloom(ctx, frad, pal, { seed: 3, petals: 22 });
        ctx.restore();
      } else {
        // 白色绒球：层层叠叠的细绒毛
        const rad = (9 + 15 * headT) * plantScale;
        ctx.save();
        ctx.translate(hx, hy - rad * 0.55);
        this._drawPuffBall(ctx, rad, pal, { seed: 11 });
        ctx.restore();
      }
      // 快进结束时的几粒飞走种子
      if (ending && grow > 0.82 && !reduced) {
        for (let i = 0; i < 4; i += 1) {
          const t = clamp((grow - 0.82) / 0.18, 0, 1);
          const dx = 18 + i * 17 + t * 70;
          const dy = -stemH - 24 - i * 11 - Math.sin(t * 3 + i) * 7;
          ctx.save();
          ctx.translate(dx, dy);
          ctx.globalAlpha = 1 - t * 0.7;
          this._drawSeed(ctx, 0, 0, R * 0.36, {
            openness: 0.9,
            wetness: 0,
            shape: styleShape,
            typeId: sim.typeId,
            tilt: 0.2 + i * 0.08,
            time: clock,
            reduced,
            relSpeed: 0.4,
            palette: pal,
          });
          ctx.restore();
        }
      }
    }
    ctx.restore();
  }

  _drawGrain(pal, frame) {
    const ctx = this.ctx;
    const quality = this.quality;
    // 纸张颗粒（缓存成 pattern）
    if (quality > 0.55) {
      if (!this.grainTile) {
        const tile = document.createElement('canvas');
        tile.width = 180;
        tile.height = 180;
        const g = tile.getContext('2d');
        const rng = createRng(0x9a1e);
        for (let i = 0; i < 900; i += 1) {
          const x = rng() * 180;
          const y = rng() * 180;
          const a = 0.045 + rng() * 0.07;
          g.fillStyle = rng() < 0.5 ? `rgba(20,28,30,${a})` : `rgba(255,255,255,${a * 0.8})`;
          const s = rng() < 0.85 ? 1 : 1.6;
          g.fillRect(x, y, s, s);
        }
        g.strokeStyle = 'rgba(25,32,34,0.04)';
        for (let i = 0; i < 26; i += 1) {
          const x = rng() * 180;
          const y = rng() * 180;
          const len = 6 + rng() * 16;
          g.beginPath();
          g.moveTo(x, y);
          g.lineTo(x + len, y + (rng() - 0.5) * 4);
          g.stroke();
        }
        this.grainTile = tile;
      }
      const pattern = ctx.createPattern(this.grainTile, 'repeat');
      if (pattern) {
        ctx.save();
        ctx.globalAlpha = 0.55;
        ctx.fillStyle = pattern;
        ctx.fillRect(0, 0, this.w, this.h);
        ctx.restore();
      }
    }
    // 四角柔和暗角
    const g = ctx.createRadialGradient(this.w * 0.5, this.h * 0.46, Math.min(this.w, this.h) * 0.32, this.w * 0.5, this.h * 0.5, Math.max(this.w, this.h) * 0.78);
    g.addColorStop(0, css(pal.ink, 0));
    g.addColorStop(1, css(pal.ink, 0.16));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, this.w, this.h);
  }
}
