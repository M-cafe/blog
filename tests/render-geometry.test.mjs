/**
 * 《借风》渲染几何测试（不依赖浏览器）：
 * 用假 Canvas 2D 上下文记录路径、变换与填充样式，验证：
 *  1) 远山各视差层在 390 / 1440 / 2560 宽、镜头 0..map.width 任意位置都覆盖整个屏幕宽度，
 *     山体填充不透明，地平线薄雾两端淡出且铺到屏幕底部；
 *  2) 树冠底部不低于地面、树干顶端藏在树冠内、松树层宽上窄下宽；
 *  3) 落地/结果镜头：横屏地表落在屏幕 66%，竖屏抬到 38%（上方留落点画面、下方纸色承接，减少土层占用）。
 *
 * 运行：node tests/render-geometry.test.mjs（或由 tests/run-all.mjs 调用）。
 */

import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { Renderer, landingGroundFraction } from '../game/src/render.js';
import { createMap, articleMapId, heightAt, surfaceAt } from '../game/src/maps.js';

/* ----------------------------- 假 Canvas 2D ----------------------------- */

class FakeGradient {
  constructor(type, args) {
    this.type = type;
    this.args = args;
    this.stops = [];
  }
  addColorStop(offset, color) {
    this.stops.push({ offset, color });
  }
}

class FakeCtx {
  constructor() {
    this.m = [1, 0, 0, 1, 0, 0];
    this.stack = [];
    this.path = [];
    this.subpathStart = null;
    this.fills = [];
    this.strokes = [];
    this.fillsRect = [];
    this.fillStyle = '#000';
    this.strokeStyle = '#000';
    this.lineWidth = 1;
    this.globalAlpha = 1;
    this.lineCap = 'butt';
    this.lineJoin = 'miter';
    this.lineDash = [];
    this.font = '10px sans-serif';
    this.canvas = null;
  }
  reset() {
    this.m = [1, 0, 0, 1, 0, 0];
    this.stack = [];
    this.path = [];
    this.subpathStart = null;
    this.fills = [];
    this.strokes = [];
    this.fillsRect = [];
    this.lineDash = [];
  }
  tx(x, y) {
    const [a, b, c, d, e, f] = this.m;
    return [a * x + c * y + e, b * x + d * y + f];
  }
  save() {
    this.stack.push({ m: [...this.m], fillStyle: this.fillStyle, strokeStyle: this.strokeStyle, lineWidth: this.lineWidth, globalAlpha: this.globalAlpha, lineDash: [...this.lineDash] });
  }
  restore() {
    const s = this.stack.pop();
    if (!s) return;
    this.m = s.m;
    this.fillStyle = s.fillStyle;
    this.strokeStyle = s.strokeStyle;
    this.lineWidth = s.lineWidth;
    this.globalAlpha = s.globalAlpha;
    this.lineDash = s.lineDash;
  }
  translate(x, y) {
    const [a, b, c, d, e, f] = this.m;
    this.m = [a, b, c, d, e + a * x + c * y, f + b * x + d * y];
  }
  scale(sx, sy) {
    const [a, b, c, d, e, f] = this.m;
    this.m = [a * sx, b * sx, c * sy, d * sy, e, f];
  }
  rotate(angle) {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const [a, b, c, d, e, f] = this.m;
    this.m = [a * cos + c * sin, b * cos + d * sin, -a * sin + c * cos, -b * sin + d * cos, e, f];
  }
  beginPath() {
    this.path = [];
    this.subpathStart = null;
  }
  moveTo(x, y) {
    const [px, py] = this.tx(x, y);
    this.path.push([px, py]);
    this.subpathStart = [px, py];
  }
  lineTo(x, y) {
    const [px, py] = this.tx(x, y);
    if (!this.path.length && this.subpathStart) this.path.push([...this.subpathStart]);
    this.path.push([px, py]);
  }
  quadraticCurveTo(cpx, cpy, x, y) {
    const start = this.path.length ? this.path[this.path.length - 1] : (this.subpathStart || this.tx(0, 0));
    const [c1x, c1y] = this.tx(cpx, cpy);
    const [ex, ey] = this.tx(x, y);
    for (let i = 1; i <= 10; i += 1) {
      const t = i / 10;
      const u = 1 - t;
      this.path.push([u * u * start[0] + 2 * u * t * c1x + t * t * ex, u * u * start[1] + 2 * u * t * c1y + t * t * ey]);
    }
  }
  bezierCurveTo(c1x, c1y, c2x, c2y, x, y) {
    const start = this.path.length ? this.path[this.path.length - 1] : (this.subpathStart || this.tx(0, 0));
    const [a1x, a1y] = this.tx(c1x, c1y);
    const [a2x, a2y] = this.tx(c2x, c2y);
    const [ex, ey] = this.tx(x, y);
    for (let i = 1; i <= 14; i += 1) {
      const t = i / 14;
      const u = 1 - t;
      this.path.push([
        u * u * u * start[0] + 3 * u * u * t * a1x + 3 * u * t * t * a2x + t * t * t * ex,
        u * u * u * start[1] + 3 * u * u * t * a1y + 3 * u * t * t * a2y + t * t * t * ey,
      ]);
    }
  }
  closePath() {
    if (this.subpathStart) this.path.push([...this.subpathStart]);
  }
  ellipse(cx, cy, rx, ry, rotation = 0, start = 0, end = Math.PI * 2) {
    const cosR = Math.cos(rotation);
    const sinR = Math.sin(rotation);
    const span = end - start;
    const steps = 36;
    for (let i = 0; i <= steps; i += 1) {
      const a = start + (span * i) / steps;
      const lx = Math.cos(a) * rx;
      const ly = Math.sin(a) * ry;
      const x = cx + lx * cosR - ly * sinR;
      const y = cy + lx * sinR + ly * cosR;
      const [px, py] = this.tx(x, y);
      if (!this.path.length && i === 0 && this.subpathStart) this.path.push([...this.subpathStart]);
      this.path.push([px, py]);
    }
    this.subpathStart = this.path.length ? [...this.path[0]] : null;
  }
  arc(cx, cy, r, start = 0, end = Math.PI * 2) {
    this.ellipse(cx, cy, r, r, 0, start, end);
  }
  rect(x, y, w, h) {
    this.moveTo(x, y);
    this.lineTo(x + w, y);
    this.lineTo(x + w, y + h);
    this.lineTo(x, y + h);
    this.closePath();
  }
  fill() {
    this.fills.push(this._record(this.fillStyle));
  }
  stroke() {
    this.strokes.push(this._record(this.strokeStyle));
  }
  fillRect(x, y, w, h) {
    const pts = [this.tx(x, y), this.tx(x + w, y), this.tx(x + w, y + h), this.tx(x, y + h)];
    this.fillsRect.push({ ...this._bounds(pts), style: this.fillStyle });
  }
  strokeRect() {}
  _bounds(points) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const [x, y] of points) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    return { minX, maxX, minY, maxY, count: points.length };
  }
  _record(style) {
    const points = this.path.slice();
    return {
      ...this._bounds(points),
      points,
      style,
      lineWidth: this.lineWidth,
      globalAlpha: this.globalAlpha,
      lineDash: [...this.lineDash],
    };
  }
  createLinearGradient(x0, y0, x1, y1) {
    return new FakeGradient('linear', [x0, y0, x1, y1]);
  }
  createRadialGradient(x0, y0, r0, x1, y1, r1) {
    return new FakeGradient('radial', [x0, y0, r0, x1, y1, r1]);
  }
  createPattern() {
    return { type: 'pattern' };
  }
  setLineDash(dash) {
    this.lineDash = Array.isArray(dash) ? [...dash] : [];
  }
  clip() {}
}

function makeRenderer(w, h) {
  const ctx = new FakeCtx();
  const canvas = {
    width: 0,
    height: 0,
    getContext() { return ctx; },
    getBoundingClientRect() { return { left: 0, top: 0, width: w, height: h }; },
  };
  const renderer = new Renderer(canvas);
  renderer.w = w;
  renderer.h = h;
  renderer.dpr = 1;
  renderer._computeLayout();
  ctx.canvas = canvas;
  return { renderer, ctx };
}

const PAL = {
  far: [177, 196, 194],
  midHill: [147, 174, 170],
  nearHill: [118, 147, 139],
  ink: [29, 43, 48],
  inkSoft: [76, 95, 101],
  low: [241, 228, 200],
  trunk: [90, 81, 69],
  tree: [92, 127, 107],
  treeDark: [53, 86, 74],
  rock: [197, 201, 196],
  rockDark: [158, 165, 161],
  house: [240, 227, 200],
  roof: [123, 90, 74],
  window: [233, 185, 90],
};

const SIZES = [
  { w: 390, h: 844, label: '390×844 竖屏手机' },
  { w: 1440, h: 900, label: '1440×900 桌面' },
  { w: 2560, h: 1440, label: '2560×1440 宽屏' },
];

function isOpaqueColor(style) {
  return typeof style === 'string' && /^rgba\(\d+,\d+,\d+,1\)$/.test(style);
}

/* ----------------------------- 测试注册 ----------------------------- */

export function register(h) {
  h.test('渲染几何 #1：远山每层在任意镜头位置覆盖 390/1440/2560 全屏宽度', () => {
    const mapWidth = 324;
    const camXs = [0, 12, 60, 140, 220, 290, mapWidth];
    const camYs = [24, 45, 66];
    let cases = 0;
    for (const size of SIZES) {
      const { renderer, ctx } = makeRenderer(size.w, size.h);
      for (const camX of camXs) {
        for (const camY of camYs) {
          ctx.reset();
          renderer.cam.x = camX;
          renderer.cam.y = camY;
          renderer._drawMountains(PAL, 0);
          const mountainFills = ctx.fills.filter((f) => f.points.length > 10);
          assert.equal(mountainFills.length, 3, `${size.label} cam(${camX},${camY}) 应有 3 层山体填充，实际 ${mountainFills.length}`);
          for (let i = 0; i < mountainFills.length; i += 1) {
            const f = mountainFills[i];
            assert.ok(Number.isFinite(f.minX) && Number.isFinite(f.maxX) && Number.isFinite(f.minY) && Number.isFinite(f.maxY), '山体路径含非有限坐标');
            assert.ok(f.minX <= 0.01, `${size.label} cam(${camX},${camY}) 第 ${i + 1} 层左边缘 minX=${f.minX.toFixed(2)} > 0，露出左边缘`);
            assert.ok(f.maxX >= size.w - 0.01, `${size.label} cam(${camX},${camY}) 第 ${i + 1} 层右边缘 maxX=${f.maxX.toFixed(2)} < ${size.w}，露出右边缘`);
            assert.ok(isOpaqueColor(f.style), `${size.label} 第 ${i + 1} 层山体必须不透明，实际 ${f.style}`);
          }
          cases += 1;
        }
      }
    }
    assert.ok(cases >= 60, 'coverage case count');
  });

  h.test('渲染几何 #1/#3：山脊起点对齐世界步长且不露边（连续镜头扫描）', () => {
    const { renderer, ctx } = makeRenderer(1440, 900);
    const layerPx = 0.16;
    let prevWorldStart = null;
    for (let camX = 100; camX <= 100.8; camX += 0.05) {
      ctx.reset();
      renderer.cam.x = camX;
      renderer.cam.y = 40;
      renderer._drawMountains(PAL, 0);
      const fills = ctx.fills.filter((f) => f.points.length > 10);
      assert.equal(fills.length, 3);
      // 采样点固定在视差层的世界步长网格上：层内世界坐标只在越格时整步跳变（屏幕位置仍按视差平滑移动）
      const first = fills[0].points[0];
      const expected = renderer.ax * renderer.w - 40; // 屏外 40px 余量处
      assert.ok(first[0] <= expected + 0.01, '第一层起点在屏外余量处之外');
      const worldStart = camX * layerPx + (first[0] - renderer.ax * renderer.w) / renderer.scale;
      if (prevWorldStart !== null) {
        const delta = worldStart - prevWorldStart;
        assert.ok(Math.abs(delta) < 1e-6 || Math.abs(Math.abs(delta) - 3.2) < 1e-6, `山脊采样点未对齐世界步长（层内 delta=${delta}）`);
      }
      prevWorldStart = worldStart;
    }
  });

  h.test('渲染几何 #2/#3：山体不透明、薄雾上下淡出且铺到屏幕底部', () => {
    for (const size of SIZES) {
      const { renderer, ctx } = makeRenderer(size.w, size.h);
      ctx.reset();
      renderer.cam.x = 80;
      renderer.cam.y = 40;
      renderer._drawMountains(PAL, 0);
      const fills = ctx.fills.filter((f) => f.points.length > 10);
      assert.equal(fills.length, 3);
      for (const f of fills) assert.ok(isOpaqueColor(f.style), 'mountain fill must be opaque: ' + f.style);
      // 薄雾是 fillRect 的线性渐变
      const haze = ctx.fillsRect.find((r) => r.style && r.style.type === 'linear');
      assert.ok(haze, 'missing haze gradient fillRect');
      assert.ok(haze.minY <= size.h * 0.34 + 0.5, 'haze top');
      assert.ok(haze.maxY >= size.h - 0.01, 'haze must reach bottom of screen');
      const stops = haze.style.stops;
      assert.ok(stops.length >= 2, 'haze stops');
      const alphaOf = (color) => {
        const m = String(color).match(/,([0-9.]+)\)$/);
        return m ? Number(m[1]) : 1;
      };
      assert.equal(alphaOf(stops[0].color), 0, 'haze top alpha should be 0');
      assert.equal(alphaOf(stops[stops.length - 1].color), 0, 'haze bottom alpha should be 0 (no hard cut)');
      assert.ok(stops.some((s) => alphaOf(s.color) > 0.05), 'haze should be visible in the middle');
      assert.ok(stops[stops.length - 1].offset >= 0.99, 'haze end offset should reach bottom');
    }
  });

  h.test('渲染几何 #4：树冠为一条连续不规则轮廓，底部不低于地面，树干顶端藏在树冠，叶簇在冠内，三种树形可区分', () => {
    const sizes = [
      { w: 390, h: 844, label: '390×844' },
      { w: 1440, h: 900, label: '1440×900' },
      { w: 2560, h: 1440, label: '2560×1440' },
    ];
    const kinds = ['round', 'pine', 'poplar'];
    const treeSizes = [0.7, 1.0, 1.3];
    const map = createMap(articleMapId(0));
    const xs = [map.width * 0.18, map.width * 0.32, map.width * 0.48, map.width * 0.64].filter((x) => x > 20 && x < map.width - 20);
    const stats = { round: [], pine: [], poplar: [] };
    let checked = 0;
    for (const size of sizes) {
      const { renderer, ctx } = makeRenderer(size.w, size.h);
      for (const x of xs) {
        for (const kind of kinds) {
          for (const ts of treeSizes) {
            const base = heightAt(map, x);
            const tree = { x, kind, size: ts, lean: 0.12, seed: 137 + checked };
            map.trees = [tree];
            renderer.cam.x = x;
            renderer.cam.y = base + 5;
            ctx.reset();
            renderer._drawTrees(PAL, 0, map, { sim: { time: 0 } }, 1.23, true);
            const groundY = renderer.sy(base);
            const treeFills = ctx.fills.filter((f) => f.style && f.points && f.points.length > 5);
            const crown = treeFills[0];
            const clumpFills = treeFills.slice(1);
            if (kind === 'pine') {
              assert.equal(treeFills.length, 1, `${kind} 应只有一条连续树冠轮廓填充，实际 ${treeFills.length}`);
            } else {
              assert.ok(treeFills.length >= 4 && treeFills.length <= 6, `${kind} 应为主树冠 + 3–5 片半透明叶团，实际填充数 ${treeFills.length}`);
              assert.ok(clumpFills.length >= 3 && clumpFills.length <= 5, `${kind} 叶团数量应在 3–5，实际 ${clumpFills.length}`);
              for (const f of clumpFills) {
                const m = String(f.style).match(/^rgba\((\d+),(\d+),(\d+),([0-9.]+)\)$/);
                assert.ok(m, `${kind} 叶团应为 rgba 半透明色: ${f.style}`);
                const alpha = Number(m[4]);
                assert.ok(alpha > 0.15 && alpha < 0.9, `${kind} 叶团透明度异常: ${alpha}`);
                assert.ok(f.minX >= crown.minX - 1.2 && f.maxX <= crown.maxX + 1.2 && f.minY >= crown.minY - 1.2 && f.maxY <= crown.maxY + 1.2, `${kind} 叶团超出树冠包围盒`);
              }
            }
            assert.ok(Number.isFinite(crown.minX) && Number.isFinite(crown.maxX) && Number.isFinite(crown.minY) && Number.isFinite(crown.maxY), '树冠含非有限坐标');
            assert.ok(crown.maxY <= groundY + 0.5, `${size.label} ${kind} size=${ts} @x=${x.toFixed(1)} 树冠底部 y=${crown.maxY.toFixed(2)} 低于地面 ${groundY.toFixed(2)}`);
            // 树干：第一条 stroke 路径
            const trunk = ctx.strokes[0];
            assert.ok(trunk && trunk.points && trunk.points.length > 5, 'missing trunk stroke');
            assert.ok(trunk.maxY <= groundY + 1.0, '树干底部应落地');
            assert.ok(trunk.minY > crown.minY + 0.5, `${kind} 树干顶端伸出了树冠顶部（trunkTopY=${trunk.minY.toFixed(1)}, crownTopY=${crown.minY.toFixed(1)}）`);
            assert.ok(trunk.minY < crown.maxY, '树干顶端应进入树冠内部');
            const trunkTopPoint = trunk.points.reduce((best, p) => (p[1] < best[1] ? p : best), trunk.points[0]);
            const inside = trunkTopPoint[0] >= crown.minX - 0.01 && trunkTopPoint[0] <= crown.maxX + 0.01 && trunkTopPoint[1] >= crown.minY - 0.01 && trunkTopPoint[1] <= crown.maxY + 0.01;
            assert.ok(inside, `${kind} 树干顶端 (${trunkTopPoint[0].toFixed(1)},${trunkTopPoint[1].toFixed(1)}) 不在树冠轮廓内`);
            // 树冠轮廓与内部叶簇笔画都必须落在树冠包围盒内，不能飘到外面
            for (let si = 1; si < ctx.strokes.length; si += 1) {
              const st = ctx.strokes[si];
              for (const pt of st.points || []) {
                assert.ok(
                  pt[0] >= crown.minX - 1.2 && pt[0] <= crown.maxX + 1.2 && pt[1] >= crown.minY - 1.2 && pt[1] <= crown.maxY + 1.2,
                  `${kind} size=${ts} 有笔画落在树冠外 (${pt[0].toFixed(1)},${pt[1].toFixed(1)})`,
                );
              }
            }
            if (kind !== 'pine') {
              const outline = ctx.strokes[1];
              assert.ok(outline, `${kind} missing crown outline stroke`);
              assert.equal(outline.lineDash.length, 0, `${kind} 树冠轮廓不应为虚线`);
              const inner = ctx.strokes.slice(2);
              const branches = inner.filter((st) => st.lineWidth >= 1.5);
              const arcs = inner.filter((st) => st.lineWidth < 1.5);
              assert.ok(branches.length >= 2 && branches.length <= 3, `${kind} 树干应分 2–3 枝，实际 ${branches.length}`);
              assert.ok(arcs.length >= 8 && arcs.length <= 14, `${kind} 短弧线应约十来笔，实际 ${arcs.length}`);
              for (const st of inner) {
                assert.ok((st.points || []).length > 0 && st.points.length <= 20, `${kind} 内部应为零散短弧/分枝，不应有成片小叉: ${(st.points || []).length} 点`);
              }
            }
            if (kind === 'pine') {
              const midY = (crown.minY + crown.maxY) / 2;
              let upperW = 0;
              let lowerW = 0;
              let upperMin = Infinity;
              let upperMax = -Infinity;
              let lowerMin = Infinity;
              let lowerMax = -Infinity;
              for (const pt of crown.points) {
                if (pt[1] < midY) { upperMin = Math.min(upperMin, pt[0]); upperMax = Math.max(upperMax, pt[0]); } else { lowerMin = Math.min(lowerMin, pt[0]); lowerMax = Math.max(lowerMax, pt[0]); }
              }
              upperW = upperMax - upperMin;
              lowerW = lowerMax - lowerMin;
              assert.ok(lowerW > upperW + 1, `杉树下层应比上层宽: upper=${upperW.toFixed(1)} lower=${lowerW.toFixed(1)}`);
              assert.ok(crown.points.length >= 16, '杉树轮廓应有足够多的枝叶转折点');
            }
            stats[kind].push({ ratio: (crown.maxY - crown.minY) / Math.max(1, crown.maxX - crown.minX), width: crown.maxX - crown.minX });
            checked += 1;
          }
        }
      }
    }
    assert.ok(checked >= 100, 'tree geometry cases: ' + checked);
    const avg = (arr, key) => arr.reduce((sum, item) => sum + item[key], 0) / arr.length;
    const roundRatio = avg(stats.round, 'ratio');
    const poplarRatio = avg(stats.poplar, 'ratio');
    const pineRatio = avg(stats.pine, 'ratio');
    assert.ok(poplarRatio > 1.5, `杨树应细长: ratio=${poplarRatio.toFixed(2)}`);
    assert.ok(roundRatio < 1.1, `阔叶树应蓬松: ratio=${roundRatio.toFixed(2)}`);
    assert.ok(poplarRatio > pineRatio && pineRatio > roundRatio, `三种树形应可区分: round=${roundRatio.toFixed(2)} pine=${pineRatio.toFixed(2)} poplar=${poplarRatio.toFixed(2)}`);
    assert.ok(avg(stats.poplar, 'width') < avg(stats.round, 'width'), '杨树应比阔叶树窄');

    // 夜晚配色下树冠叶团也要能看出层次
    const night = { ...PAL, tree: [21, 44, 52], treeDark: [14, 32, 41], low: [51, 80, 90], ink: [230, 239, 238], trunk: [27, 37, 45] };
    const mapNight = createMap(articleMapId(0));
    for (const kind of ['round', 'poplar']) {
      const tree = { x: mapNight.width * 0.3, kind, size: 1, lean: 0.12, seed: 137 };
      mapNight.trees = [tree];
      const { renderer: rn, ctx: cn } = makeRenderer(1440, 900);
      const base = heightAt(mapNight, tree.x);
      rn.cam.x = tree.x;
      rn.cam.y = base + 5;
      rn._drawTrees(night, 0, mapNight, { sim: { time: 0 } }, 1.23, true);
      const fills = cn.fills.filter((f) => f.style && f.points && f.points.length > 5);
      assert.ok(fills.length >= 4 && fills.length <= 6, `夜间 ${kind} 叶团缺失`);
      const lum = (style) => {
        const m = String(style).match(/^rgba\((\d+),(\d+),(\d+),([0-9.]+)\)$/);
        if (!m) return NaN;
        return 0.299 * Number(m[1]) + 0.587 * Number(m[2]) + 0.114 * Number(m[3]);
      };
      const clumpsLum = fills.slice(1).map((f) => lum(f.style));
      const spread = Math.max(...clumpsLum) - Math.min(...clumpsLum);
      assert.ok(Number.isFinite(spread) && spread >= 12, `夜间 ${kind} 叶团明暗层次不足: spread=${spread.toFixed(1)}`);
      const crownLum = lum(fills[0].style);
      assert.ok(Math.max(...clumpsLum) - crownLum >= 6 || crownLum - Math.min(...clumpsLum) >= 6, `夜间 ${kind} 叶团与树冠底色缺少明暗差`);
    }
  });
  h.test('渲染几何 #7：落地/结果镜头地表位置：横屏 66%，竖屏 38%，手机横竖屏均成立', () => {
    const map = createMap(articleMapId(1));
    const loamZone = map.zones.find((z) => z.type === 'loam' && z.x1 - z.x0 > 8) || map.zones.find((z) => z.type === 'loam');
    const x = (loamZone.x0 + loamZone.x1) / 2;
    const baseY = surfaceAt(map, x);
    const resultPoint = { x, y: baseY + 0.4, germinated: true, material: 'loam' };
    const layouts = [
      { w: 390, h: 844, label: '竖屏手机 390×844' },
      { w: 844, h: 390, label: '横屏手机 844×390' },
      { w: 768, h: 1024, label: '竖屏平板 768×1024' },
      { w: 1440, h: 900, label: '桌面 1440×900' },
      { w: 2560, h: 1440, label: '宽屏 2560×1440' },
    ];
    for (const L of layouts) {
      const { renderer } = makeRenderer(L.w, L.h);
      const frame = {
        map,
        phase: 'result',
        result: resultPoint,
        sim: { x, y: baseY + 4, time: 0, vx: 0, vy: 0, windNow() { return { x: 0, y: 0 }; } },
      };
      const { tx, ty } = renderer._cameraTarget(frame);
      assert.ok(Number.isFinite(tx) && Number.isFinite(ty), L.label + ' camera target non-finite');
      const groundScreenY = renderer.ay * renderer.h + (ty - baseY) * renderer.scale;
      const frac = groundScreenY / renderer.h;
      assert.ok(frac >= 0.36 - 0.008 && frac <= 0.68 + 0.008, `${L.label} 地表位于 ${(frac * 100).toFixed(1)}%，不在 36%–68%`);
      const expected = landingGroundFraction(L.w, L.h);
      assert.ok(expected >= 0.36 && expected <= 0.68, 'landingGroundFraction out of range');
      assert.ok(Math.abs(frac - expected) < 0.01, `${L.label} 期望 ${expected}，实际 ${frac.toFixed(3)}`);
    }
    assert.equal(landingGroundFraction(1440, 900), 0.66);
    assert.equal(landingGroundFraction(390, 844), 0.38);
  });

  h.test('渲染几何 #5：斜坡房屋的石基补到房宽范围内最低地面', () => {
    const map = createMap(articleMapId(2));
    const houseW = 6;
    let spot = null;
    for (let x = 22; x < map.width - 22; x += 1.5) {
      if (materialAtSafe(map, x) === 'water') continue;
      let minG = Infinity;
      let maxG = -Infinity;
      for (let dx = -houseW * 0.55; dx <= houseW * 0.55 + 1e-6; dx += 0.25) {
        const g = heightAt(map, x + dx);
        if (g < minG) minG = g;
        if (g > maxG) maxG = g;
      }
      if (maxG - minG > 0.45) { spot = { x, minG, maxG }; break; }
    }
    assert.ok(spot, '测试地图上找不到有坡度的房屋位置');
    const house = { x: spot.x, w: houseW, h: 4.2, roof: 2.1, window: 1 };
    map.houses = [house];
    const { renderer, ctx } = makeRenderer(1440, 900);
    const base = heightAt(map, spot.x);
    renderer.cam.x = spot.x;
    renderer.cam.y = base + 5;
    ctx.reset();
    renderer._drawHouses(PAL, 0, map, { sim: { time: 0 } }, 1.0, true);
    const foundation = ctx.fills.find((f) => f.points && f.points.length > 3 && f.style && typeof f.style === 'string');
    assert.ok(foundation, '房屋缺少石基填充');
    const baseY = renderer.sy(base);
    const minGroundY = renderer.sy(spot.minG);
    assert.ok(foundation.maxY >= minGroundY - 0.01, `石基底 y=${foundation.maxY.toFixed(1)} 未到最低地面 y=${minGroundY.toFixed(1)}`);
    assert.ok(foundation.maxY <= minGroundY + 0.5 * renderer.scale + 1, '石基不应过分伸入地下');
    assert.ok(foundation.maxY > baseY + 0.1, '斜坡上石基应低于墙脚以补上空隙');
    assert.ok(foundation.minY < baseY, '石基顶应略高于墙脚与墙身搭接');
  });

  h.test('渲染几何 #8：风丝 20 秒后横向 4 段均覆盖，单段不超过 45%', () => {
    const { renderer, ctx } = makeRenderer(1440, 900);
    const map = createMap(articleMapId(0));
    renderer.setMap(map);
    const pal = { ink: [29, 43, 48], windLight: [250, 252, 248] };
    const dt = 1 / 30;
    let t = 0;
    let lastFills = [];
    for (let f = 0; f < 600; f += 1) {
      t += dt;
      // 模拟飞行时的镜头缓慢移动
      renderer.cam.x = map.width * 0.5 + 5 * Math.sin(t * 0.4);
      renderer.cam.y = 30;
      ctx.reset();
      renderer._drawWind(pal, 0.05, map, { map, sim: { time: t }, phase: 'flying', reduced: false, dt, darkMix: 0 }, dt, t, false);
      lastFills = ctx.fills.slice();
    }
    // 每条风丝有一次 windLight 填充（逆风段叠加的墨色填充不重复计数）
    const lines = lastFills.filter((f) => f.style && f.style.type === 'linear' && f.style.stops && f.style.stops.some((s) => String(s.color).includes('250,252,248')));
    assert.ok(lines.length >= 12, '风丝数量过少: ' + lines.length);
    const buckets = [0, 0, 0, 0];
    let maxTurn = 0;
    let checkedLines = 0;
    for (const f of lines) {
      assert.ok(Number.isFinite(f.minX) && Number.isFinite(f.maxX) && Number.isFinite(f.minY) && Number.isFinite(f.maxY), '风丝含非有限坐标');
      const cx = (f.minX + f.maxX) / 2;
      const idx = Math.max(0, Math.min(3, Math.floor((cx / 1440) * 4)));
      buckets[idx] += 1;
      // 风丝不再卷钩：最多 12 段（13 个中心点），多边形点数不超过 2*13+1
      const pts = f.points || [];
      assert.ok(pts.length >= 13 && (pts.length - 1) % 2 === 0, `风丝多边形点数异常: ${pts.length}`);
      const n = (pts.length - 1) / 2;
      assert.ok(n <= 13, `风丝不应出现额外卷钩，中心点数=${n}`);
      const center = [];
      for (let k = 0; k < n; k += 1) {
        const a = pts[k];
        const b = pts[2 * n - 1 - k];
        center.push([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
      }
      for (let k = 1; k < center.length - 1; k += 1) {
        const ax = center[k][0] - center[k - 1][0];
        const ay = center[k][1] - center[k - 1][1];
        const bx = center[k + 1][0] - center[k][0];
        const by = center[k + 1][1] - center[k][1];
        if (Math.hypot(ax, ay) < 0.5 || Math.hypot(bx, by) < 0.5) continue;
        const turn = Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by));
        if (turn > maxTurn) maxTurn = turn;
      }
      checkedLines += 1;
    }
    assert.ok(checkedLines >= 12, '风丝几何检查数量不足');
    assert.ok(maxTurn <= 0.73, `风丝急转弯未截断，最大夹角 ${maxTurn.toFixed(2)} rad`);
    for (let i = 0; i < 4; i += 1) {
      assert.ok(buckets[i] > 0, `第 ${i + 1} 段没有风丝: ${JSON.stringify(buckets)}`);
      assert.ok(buckets[i] <= lines.length * 0.45, `第 ${i + 1} 段风丝过多: ${buckets[i]}/${lines.length}`);
    }
  });
}

function materialAtSafe(map, x) {
  for (const z of map.zones) if (x >= z.x0 && x < z.x1) return z.type;
  return 'water';
}

const isMain = (() => {
  try {
    return process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
  } catch {
    return false;
  }
})();

if (isMain) {
  const { createHarness } = await import('./harness.mjs');
  const h = createHarness();
  register(h);
  const res = await h.runAll();
  process.exitCode = res.ok ? 0 : 1;
}
