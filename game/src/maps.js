/**
 * 《借风》程序化地图、地形、风场与装饰数据。
 * 纯函数模块：不依赖 DOM，Node 测试与浏览器共用。
 *
 * 风场设计（按高度与地形）：
 *  - 低层（≤12m）顺风，中层（18–28m）逆风，高层（≥35m）顺风；
 *  - 起点附近先遇到第一股热气流，随后是一段“逆风檐”（宽约 32–42m、高 19–49m）；
 *  - 迎风坡上升、背风坡有转子涡旋；云中有上升气流并会沾湿冠毛；
 *  - 湖陆风白天从湖面向两岸吹，日暮后反向；夜间风弱一些。
 */

import {
  START_X,
  STALK_HEIGHT,
  BASE_WIND,
  CEILING_Y,
  WIND_DX,
  WIND_DY,
  WIND_Y_MAX,
  MAX_WIND,
  DAY_SECONDS,
  TERRAIN_LIFT,
  GAME_VERSION,
} from './constants.js';
import { clamp, lerp, smooth01, hashString, mix32, createRng, rngRange, rngInt, toBase36 } from './rng.js';

const TWO_PI = Math.PI * 2;

/* ------------------------------------------------------------------ */
/* 风与时间                                                            */
/* ------------------------------------------------------------------ */

/** 世界时间（秒）→ 天色相位 0（午后）..1（星夜）。 */
export function skyPhase(time) {
  return clamp(time / DAY_SECONDS, 0, 1);
}

/** 0..1 的日光强度：午后为 1，日落后渐暗。 */
export function daylightAt(phase) {
  return 1 - smooth01((phase - 0.08) / 0.68);
}

/** 湖陆风符号：+1 白天（从湖吹向岸），-1 傍晚/夜间反向。 */
export function breezeSign(phase) {
  return 1 - 2 * smooth01((phase - 0.42) / 0.18);
}

/** 基础高度风（未叠加地形/热气流/逆风檐/湖风）。 */
export function baseWindU(y) {
  const low = BASE_WIND.low;
  const mid = BASE_WIND.mid;
  const high = BASE_WIND.high;
  let u = low;
  u += (mid - low) * smooth01((y - BASE_WIND.lowTop) / BASE_WIND.lowSpan);
  u += (high - mid) * smooth01((y - BASE_WIND.midTop) / BASE_WIND.highSpan);
  return u;
}

export function headwindShelfU(shelf, x, y) {
  if (!shelf) return 0;
  const fx = smooth01((x - shelf.x0) / 6) * smooth01((shelf.x1 - x) / 6);
  if (fx <= 0) return 0;
  const fy = smooth01((y - shelf.y0) / 4) * smooth01((shelf.y1 - y) / 5);
  return shelf.strength * fx * fy;
}

/**
 * 湖陆风：只在近地面、湖两侧有影响；随天色相位转向、夜间减弱。
 * 返回水平风速增量。
 */
export function lakeBreezeU(map, x, y, time) {
  if (!map || !map.lakes || !map.lakes.length) return 0;
  const phase = skyPhase(time);
  const sign = breezeSign(phase);
  const strengthFactor = sign > 0 ? 1 : 0.75;
  let total = 0;
  for (const lake of map.lakes) {
    const half = (lake.x1 - lake.x0) / 2;
    const dx = x - (lake.x0 + lake.x1) / 2;
    const outward = Math.tanh(dx / (half * 0.58));
    const envX = Math.exp(-(dx * dx) / (half * half * 5.2));
    const above = Math.max(0, y - lake.level);
    const envY = Math.exp(-(above * above) / (5.6 * 5.6));
    total += sign * strengthFactor * 1.05 * outward * envX * envY;
  }
  return total;
}

/** 取风场：预计算网格（基础风+逆风檐+地形+热气流+云+转子） + 运行时湖陆风。 */
export function sampleWind(map, x, y, time, out = { x: 0, y: 0 }) {
  const wind = map.wind;
  const nx = wind.nx;
  const ny = wind.ny;
  const gx = clamp(x / WIND_DX, 0, nx - 1.0001);
  const gy = clamp(y / WIND_DY, 0, ny - 1.0001);
  const i0 = Math.floor(gx);
  const j0 = Math.floor(gy);
  const fx = gx - i0;
  const fy = gy - j0;
  const i1 = i0 + 1;
  const j1 = j0 + 1;
  const base0 = j0 * nx + i0;
  const base1 = j1 * nx + i0;
  const u00 = wind.u[base0];
  const u10 = wind.u[base0 + 1];
  const u01 = wind.u[base1];
  const u11 = wind.u[base1 + 1];
  const v00 = wind.v[base0];
  const v10 = wind.v[base0 + 1];
  const v01 = wind.v[base1];
  const v11 = wind.v[base1 + 1];
  const u = lerp(lerp(u00, u10, fx), lerp(u01, u11, fx), fy);
  const vAir = lerp(lerp(v00, v10, fx), lerp(v01, v11, fx), fy);
  const w00 = wind.lift[base0];
  const w10 = wind.lift[base0 + 1];
  const w01 = wind.lift[base1];
  const w11 = wind.lift[base1 + 1];
  const lift = lerp(lerp(w00, w10, fx), lerp(w01, w11, fx), fy);
  // 傍晚后热气流与云中上升减弱：避免任何位置靠上升气流无限悬停
  const phase = skyPhase(time);
  const liftFactor = 0.22 + 0.78 * daylightAt(phase);
  const v = vAir + lift * liftFactor;
  out.x = u + lakeBreezeU(map, x, y, time);
  out.y = v;
  return out;
}

/* ------------------------------------------------------------------ */
/* 地图查询                                                            */
/* ------------------------------------------------------------------ */

export function heightAt(map, x) {
  const t = clamp(x, 0, map.width) / map.heightStep;
  const i0 = Math.floor(t);
  const i1 = Math.min(map.heights.length - 1, i0 + 1);
  const f = t - i0;
  return map.heights[i0] + (map.heights[i1] - map.heights[i0]) * f;
}

export function materialAt(map, x) {
  const zones = map.zones;
  for (let i = 0; i < zones.length; i += 1) {
    if (x >= zones[i].x0 && x < zones[i].x1) return zones[i].type;
  }
  return zones.length ? zones[zones.length - 1].type : 'loam';
}

/** 地表着落高度：湖面为水位，其余为地面。 */
export function surfaceAt(map, x) {
  if (materialAt(map, x) === 'water') {
    return map.lake.level;
  }
  return heightAt(map, x);
}

/** 供风场计算用的连续地面高度（湖面为平水面）。 */
function flowSurfaceAt(map, x) {
  const m = materialAt(map, x);
  return m === 'water' ? map.lake.level : heightAt(map, x);
}

export function windAt(map, x, y, time) {
  return sampleWind(map, x, y, time);
}

/** 是否在热气流柱内（返回索引或 -1）。 */
export function inThermal(map, x, y) {
  for (let i = 0; i < map.thermals.length; i += 1) {
    const t = map.thermals[i];
    if (y > t.base - 1 && y < t.top + 1 && Math.abs(x - t.x) < t.sx * 1.8) {
      const prof = smooth01((y - t.base) / 5) * smooth01((t.top - y) / 7);
      if (prof > 0.12) return i;
    }
  }
  return -1;
}

/** 是否在云里（返回索引或 -1）。 */
export function inCloud(map, x, y) {
  for (let i = 0; i < map.clouds.length; i += 1) {
    const c = map.clouds[i];
    const dx = (x - c.x) / c.rx;
    const dy = (y - c.y) / c.ry;
    if (dx * dx + dy * dy < 1) return i;
  }
  return -1;
}

export function inShelf(map, x, y) {
  const s = map.shelf;
  return x > s.x0 && x < s.x1 && y > s.y0 && y < s.y1 ? headwindShelfU(s, x, y) : 0;
}

export function wireYAt(wire, x) {
  const t = clamp((x - wire.x0) / (wire.x1 - wire.x0), 0, 1);
  return wire.y - wire.sag * 4 * t * (1 - t);
}

/* ------------------------------------------------------------------ */
/* 地图 ID                                                             */
/* ------------------------------------------------------------------ */

/** 本地日期 → 每日地图 ID（同一天同一时区内相同）。 */
export function dailyMapId(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return hashString(`borrow-wind-daily:${y}-${m}-${d}:v${GAME_VERSION}`);
}

/** 文章 seed=0..7 → 稳定的地图 ID。 */
export function articleMapId(articleId) {
  return hashString(`borrow-wind-article:${articleId}:v${GAME_VERSION}`);
}

/** 随机地图 ID（浏览器用 crypto；测试可传 rng）。 */
export function randomMapId(rng = null) {
  if (rng) return (rng() * 0xffffffff) >>> 0;
  try {
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
      const arr = new Uint32Array(1);
      crypto.getRandomValues(arr);
      return arr[0] >>> 0;
    }
  } catch { /* ignore */ }
  return mix32((Date.now() >>> 0) ^ Math.floor(performance.now() * 1000), 0x51f15e);
}

export function mapCode(mapId) {
  return toBase36(mapId);
}

/* ------------------------------------------------------------------ */
/* 地图生成                                                            */
/* ------------------------------------------------------------------ */

function buildZones(width, lake, rockRidges, extraWet, rockField) {
  const intervals = [];
  const add = (type, x0, x1) => {
    const a = Math.max(0, Math.min(width, x0));
    const b = Math.max(0, Math.min(width, x1));
    if (b - a > 0.4) intervals.push({ type, x0: a, x1: b });
  };

  add('rock', 0, 13); // 起点岩崖：向外飘回会落在岩坡上
  if (rockField) add('rock', rockField.x0, rockField.x1); // 逆风檐下的碎石滩：不操作容易落在这里
  add('wet', lake.x0 - 9, lake.x0);
  add('water', lake.x0, lake.x1);
  add('wet', lake.x1, lake.x1 + 9);
  if (extraWet) add('wet', extraWet.x0, extraWet.x1);
  for (const ridge of rockRidges) add('rock', ridge.x - 7.5, ridge.x + 7.5);
  add('rock', width - 15, width); // 谷口山坡

  const priority = { water: 3, rock: 2, wet: 1 };
  const bounds = new Set([0, width]);
  for (const iv of intervals) {
    bounds.add(Math.round(iv.x0 * 10) / 10);
    bounds.add(Math.round(iv.x1 * 10) / 10);
  }
  const xs = Array.from(bounds).filter((v) => v >= 0 && v <= width).sort((a, b) => a - b);
  const zones = [];
  for (let i = 0; i < xs.length - 1; i += 1) {
    const a = xs[i];
    const b = xs[i + 1];
    if (b - a < 0.05) continue;
    const mid = (a + b) / 2;
    let bestType = 'loam';
    let bestPrio = 0;
    for (const iv of intervals) {
      if (mid >= iv.x0 && mid <= iv.x1) {
        const p = priority[iv.type] || 0;
        if (p > bestPrio) {
          bestPrio = p;
          bestType = iv.type;
        }
      }
    }
    if (zones.length && zones[zones.length - 1].type === bestType && Math.abs(zones[zones.length - 1].x1 - a) < 0.11) {
      zones[zones.length - 1].x1 = b;
    } else {
      zones.push({ type: bestType, x0: a, x1: b });
    }
  }
  // 兜底：无缝覆盖
  if (!zones.length) zones.push({ type: 'loam', x0: 0, x1: width });
  zones[0].x0 = 0;
  zones[zones.length - 1].x1 = width;
  return zones;
}

export function createMap(mapId) {
  const id = mapId >>> 0;
  const rng = createRng(mix32(id, hashString(`borrow-wind-map-v${GAME_VERSION}`)));

  const width = Math.round(rngRange(rng, 288, 324));
  const lakeWidth = rngRange(rng, 36, 48);
  const lakeCenter = width * rngRange(rng, 0.52, 0.6);
  const lake = {
    x0: lakeCenter - lakeWidth / 2,
    x1: lakeCenter + lakeWidth / 2,
    level: 5.0,
  };

  const terrain = {
    base: 9.4,
    a1: rngRange(rng, 1.0, 2.2),
    a2: rngRange(rng, 0.6, 1.3),
    a3: rngRange(rng, 0.2, 0.5),
    p1: rng() * TWO_PI,
    p2: rng() * TWO_PI,
    p3: rng() * TWO_PI,
    startCliffX: rngRange(rng, 8.0, 9.5),
    startCliffH: 2.6,
    startCliffS: 4.2,
  };

  // 岩脊（在湖前后各留空间）
  const rockRidges = [];
  const ridge1 = clamp(lake.x0 - rngRange(rng, 28, 48), 92, lake.x0 - 22);
  if (ridge1 > 60 && lake.x0 - ridge1 > 20) {
    rockRidges.push({ x: ridge1, h: rngRange(rng, 2.8, 3.8), s: rngRange(rng, 7, 9) });
  }
  if (rng() < 0.75) {
    const r2a = lake.x1 + 24;
    const r2b = width - 42;
    if (r2b - r2a > 14) {
      rockRidges.push({ x: rngRange(rng, r2a, r2b), h: rngRange(rng, 2.4, 3.4), s: rngRange(rng, 6.5, 8.5) });
    }
  }
  // 额外一块湿土（避开湖与岩脊）
  let extraWet = null;
  {
    const wx = clamp(lake.x1 + rngRange(rng, 20, 34), lake.x1 + 12, width - 42);
    if (wx > lake.x1 + 12 && wx + 9 < width - 18) {
      const bad = rockRidges.some((r) => Math.abs(r.x - (wx + 4.5)) < 16);
      if (!bad) extraWet = { x0: wx, x1: wx + 9 };
    }
  }

  // 第一股热气流与逆风檐的位置（提前确定，碎石滩据此铺设）
  const firstThermalX = START_X + rngRange(rng, 13, 18);
  const shelfX0 = firstThermalX + rngRange(rng, 16, 20);
  const shelfX1 = shelfX0 + rngRange(rng, 32, 42);
  const rockField = { x0: shelfX0 - 2, x1: Math.min(shelfX1 + 3, lake.x0 - 12) };

  const zones = buildZones(width, lake, rockRidges, extraWet, rockField);
  const heightStep = 0.5;
  const heights = new Float32Array(Math.floor(width / heightStep) + 2);
  const rawHeight = (x) => {
    let h = terrain.base
      + terrain.a1 * Math.sin(x * 0.042 + terrain.p1)
      + terrain.a2 * Math.sin(x * 0.105 + terrain.p2)
      + terrain.a3 * Math.sin(x * 0.24 + terrain.p3);
    // 起点岩崖
    h += terrain.startCliffH * Math.exp(-0.5 * ((x - terrain.startCliffX) / terrain.startCliffS) ** 2);
    // 湖盆
    const basin = smooth01((x - (lake.x0 - 8)) / 8) * smooth01(((lake.x1 + 8) - x) / 8);
    if (basin > 0) h = h * (1 - basin * 0.93) + 1.7 * (basin * 0.93);
    // 岩脊
    for (const r of rockRidges) {
      h += r.h * Math.exp(-0.5 * ((x - r.x) / r.s) ** 2);
    }
    // 谷口山坡
    h += 17 * smooth01((x - (width - 32)) / 32);
    // 湖岸与水面齐平，湖床从岸边缓缓下降：湿土不会落在水面以下
    const inside = Math.min(x - lake.x0, lake.x1 - x);
    if (inside <= 0) h = Math.max(h, lake.level + 0.12);
    else if (inside < 7) h = Math.max(h, lake.level + 0.12 + (h - lake.level - 0.12) * smooth01(inside / 7));
    return Math.max(1.25, h);
  };
  for (let i = 0; i < heights.length; i += 1) heights[i] = rawHeight(i * heightStep);

  const map = {
    id,
    width,
    heightStep,
    heights,
    lake,
    lakes: [lake],
    lakeCenter,
    rockRidges,
    terrain,
    zones,
  };
  map.start = {
    x: START_X,
    y: surfaceAt(map, START_X) + STALK_HEIGHT,
  };
  map.start.y = Math.max(map.start.y, 36.5);

  /* ---------- 热气流 ---------- */
  const thermals = [];
  thermals.push({
    id: 0,
    x: firstThermalX,
    sx: rngRange(rng, 5.2, 6.4),
    top: rngRange(rng, 46, 51),
    strength: rngRange(rng, 2.2, 2.6),
  });
  const extraThermals = rngInt(rng, 2, 3);
  let guard = 0;
  while (thermals.length < 1 + extraThermals && guard < 40) {
    guard += 1;
    const tx = rngRange(rng, Math.max(firstThermalX + 52, width * 0.36), width - 34);
    if (tx > lake.x0 - 4 && tx < lake.x1 + 4) continue;
    if (thermals.some((t) => Math.abs(t.x - tx) < 24)) continue;
    thermals.push({
      id: thermals.length,
      x: tx,
      sx: rngRange(rng, 4.8, 6.4),
      top: rngRange(rng, 42, 52),
      strength: rngRange(rng, 1.9, 2.5),
    });
  }
  for (const t of thermals) t.base = surfaceAt(map, t.x) - 0.5;
  map.thermals = thermals;

  /* ---------- 逆风檐（紧跟第一股热气流） ---------- */
  const shelf = {
    x0: shelfX0,
    x1: shelfX1,
    y0: 18.5,
    y1: 36.5,
    strength: rngRange(rng, -2.6, -2.2),
  };
  map.shelf = shelf;

  /* ---------- 云 ---------- */
  const clouds = [];
  {
    const firstCloud = {
      id: 0,
      x: firstThermalX + rngRange(rng, 8, 15),
      y: rngRange(rng, 42, 46),
      rx: rngRange(rng, 9, 12),
      ry: rngRange(rng, 3.2, 4.2),
      lift: rngRange(rng, 1.1, 1.35),
    };
    clouds.push(firstCloud);
    const n = rngInt(rng, 2, 3);
    let tries = 0;
    while (clouds.length < n && tries < 30) {
      tries += 1;
      const cx = rngRange(rng, width * 0.4, width - 36);
      if (clouds.some((c) => Math.abs(c.x - cx) < 22)) continue;
      clouds.push({
        id: clouds.length,
        x: cx,
        y: rngRange(rng, 40, 50),
        rx: rngRange(rng, 9, 14),
        ry: rngRange(rng, 3.0, 4.5),
        lift: rngRange(rng, 1.0, 1.3),
      });
    }
  }
  map.clouds = clouds;

  /* ---------- 背风转子 ---------- */
  const rotors = [];
  for (const ridge of rockRidges) {
    const rx = ridge.x + rngRange(rng, 5, 7);
    rotors.push({
      x: rx,
      y: surfaceAt(map, rx) + rngRange(rng, 5.5, 7.5),
      radius: rngRange(rng, 7, 9),
      strength: rngRange(rng, 1.0, 1.35),
    });
  }
  {
    const ex = width - 22;
    rotors.push({
      x: ex,
      y: surfaceAt(map, ex) + rngRange(rng, 6, 8),
      radius: rngRange(rng, 7, 9),
      strength: rngRange(rng, 0.95, 1.2),
    });
  }
  map.rotors = rotors;

  /* ---------- 电线（可短暂停留） ---------- */
  const wires = [];
  {
    const span = rngRange(rng, 24, 31);
    const minXa = lake.x1 + 22;
    const maxXa = width - span - 18;
    if (maxXa > minXa) {
      const x0 = rngRange(rng, minXa, maxXa);
      const x1 = x0 + span;
      const y = Math.max(surfaceAt(map, x0), surfaceAt(map, x1)) + rngRange(rng, 10, 14);
      wires.push({ id: 0, x0, x1, y, sag: rngRange(rng, 1.0, 1.8), tension: rngRange(rng, 0.8, 1.2) });
    }
    if (rng() < 0.6) {
      const x0b = clamp(rngRange(rng, lake.x1 + 8, width - 62), lake.x1 + 8, width - 62);
      if (width - 38 - x0b > 20 && (!wires.length || x0b > wires[0].x1 + 14)) {
        const x0 = x0b;
        const x1 = x0 + rngRange(rng, 20, 26);
        const y = Math.max(surfaceAt(map, x0), surfaceAt(map, x1)) + rngRange(rng, 9, 13);
        wires.push({ id: wires.length, x0, x1, y, sag: rngRange(rng, 0.9, 1.6), tension: rngRange(rng, 0.8, 1.2) });
      }
    }
  }
  map.wires = wires;

  /* ---------- 房屋 / 树（装饰） ---------- */
  const houses = [];
  {
    const candidates = [
      clamp(lake.x0 - rngRange(rng, 20, 34), shelf.x1 + 14, lake.x0 - 16),
      clamp(lake.x1 + rngRange(rng, 22, 38), lake.x1 + 16, width - 44),
    ];
    for (const hx of candidates) {
      if (hx < 16 || hx > width - 30) continue;
      if (materialAt(map, hx) !== 'loam') continue;
      if (wires.some((w) => hx > w.x0 - 6 && hx < w.x1 + 6)) continue;
      if (houses.some((h) => Math.abs(h.x - hx) < 22)) continue;
      houses.push({
        x: hx,
        w: rngRange(rng, 6.2, 8.2),
        h: rngRange(rng, 4.2, 5.6),
        roof: rngRange(rng, 2.0, 2.8),
        window: rngRange(rng, 0.8, 1.2),
        seed: rng() * 1000,
      });
    }
  }
  map.houses = houses;

  const trees = [];
  {
    let x = 17;
    let tseed = 0;
    while (x < width - 16) {
      x += rngRange(rng, 4.5, 9.5);
      if (x > width - 16) break;
      const m = materialAt(map, x);
      if (m !== 'loam' && m !== 'wet') continue;
      if (m === 'wet' && rng() < 0.45) continue;
      if (houses.some((h) => Math.abs(h.x - x) < 7)) continue;
      if (wires.some((w) => Math.abs(w.x0 - x) < 2.5 || Math.abs(w.x1 - x) < 2.5)) continue;
      if (x > lake.x0 - 3 && x < lake.x1 + 3) continue;
      tseed += 1;
      trees.push({
        x,
        kind: rng() < 0.32 ? 'poplar' : rng() < 0.5 ? 'pine' : 'round',
        size: rngRange(rng, 0.7, 1.3),
        lean: rngRange(rng, -0.16, 0.16),
        seed: rng() * 1000 + tseed,
      });
    }
  }
  map.trees = trees;

  /* ---------- 预计算风场网格 ---------- */
  const nx = Math.floor(width / WIND_DX) + 1;
  const ny = Math.floor(WIND_Y_MAX / WIND_DY) + 1;
  const wu = new Float32Array(nx * ny);
  const wv = new Float32Array(nx * ny);
  const wlift = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j += 1) {
    const y = j * WIND_DY;
    const baseU = baseWindU(y);
    for (let i = 0; i < nx; i += 1) {
      const x = i * WIND_DX;
      let u = baseU + headwindShelfU(shelf, x, y);
      let v = 0;
      let lift = 0;
      const surf = flowSurfaceAt(map, x);
      const xL = Math.max(0, x - 0.4);
      const xR = Math.min(width, x + 0.4);
      const slope = (flowSurfaceAt(map, xR) - flowSurfaceAt(map, xL)) / Math.max(0.2, xR - xL);
      const above = y - surf;
      if (above >= -0.2) {
        // 迎风坡抬升 / 背风坡下沉
        const terrainW = TERRAIN_LIFT * u * slope * Math.exp(-Math.max(0, above) / 9);
        v += clamp(terrainW, -1.6, 1.9);
      }
      for (const t of thermals) {
        const dxr = (x - t.x) / t.sx;
        if (dxr > -3 && dxr < 3 && y > t.base - 1 && y < t.top + 6) {
          const prof = smooth01((y - t.base) / 5) * smooth01((t.top - y) / 7);
          if (prof > 0) lift += t.strength * Math.exp(-0.5 * dxr * dxr) * prof;
          // 热气流中上部向两侧散开（流出），帮助种子离开气柱
          const outProf = smooth01((y - t.base - 8) / 8) * smooth01((t.top + 5 - y) / 8);
          if (outProf > 0) {
            u += t.strength * 0.5 * dxr * Math.exp(-0.5 * dxr * dxr) * outProf;
          }
        }
      }
      for (const c of clouds) {
        const dxr = (x - c.x) / c.rx;
        const dyr = (y - c.y) / c.ry;
        const d2 = dxr * dxr + dyr * dyr;
        if (d2 < 4) lift += c.lift * Math.exp(-d2 * 1.15);
      }
      for (const r of rotors) {
        const dx = x - r.x;
        const dy = y - r.y;
        const d2 = (dx * dx + dy * dy) / (r.radius * r.radius);
        if (d2 < 9) {
          const g = Math.exp(-d2 * 1.25) * 1.35;
          u += (-r.strength * (dy / r.radius)) * g;
          v += (r.strength * (dx / r.radius)) * g;
        }
      }
      wu[j * nx + i] = clamp(u, -MAX_WIND, MAX_WIND);
      wv[j * nx + i] = clamp(v, -MAX_WIND, MAX_WIND);
      wlift[j * nx + i] = Math.max(0, lift);
    }
  }
  map.wind = { nx, ny, u: wu, v: wv, lift: wlift };

  return map;
}
