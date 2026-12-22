/**
 * 《借风》单粒种子的确定性物理（纯模块，无 DOM）。
 *
 * 模型：
 *  - 相对空气速度 v_rel = v − W(x,y,t)，阻力 F = −k·|v_rel|·v_rel，重力 −g；
 *  - 二次阻力系数 k 由冠毛展开度插值：张开时 k = g / vt_open²，收拢时 k = g / vt_closed²；
 *  - 冠毛展开度 openness ∈ [0,1]：按住收拢→0；松开目标为 1 − wetOpen·湿度（湿了张不满）；
 *  - 湿度在云中上升、晴天/夜间缓慢晾干；
 *  - 固定步长 1/120s，半隐式欧拉；落点由地表/湖面/电线接触决定，没有计时胜负。
 */

import {
  FIXED_DT,
  GRAVITY,
  SEED_TYPES,
  CLOSE_RATE,
  CLOUD_WET_RATE,
  DRY_BASE,
  DRY_SUN,
  CEILING_Y,
  LEFT_EDGE_X,
  MAX_RUN_SECONDS,
  SCORE,
  MATERIAL_NAMES,
} from './constants.js';
import {
  sampleWind,
  surfaceAt,
  materialAt,
  wireYAt,
  inThermal,
  inCloud,
  daylightAt,
  skyPhase,
} from './maps.js';
import { clamp, smooth01 } from './rng.js';

export const MAX_TICKS = Math.ceil(MAX_RUN_SECONDS / FIXED_DT) + 4;
export const REST_ON_WIRE_SECONDS = 1.7;

const round1 = (v) => Math.round(v * 10) / 10;
const round2 = (v) => Math.round(v * 100) / 100;

/** 按闭区间列表判断某一 tick 是否处于“按住收拢”。区间为 [start, end)。 */
export function isClosedAt(intervals, tick) {
  if (!intervals || !intervals.length) return false;
  for (let i = 0; i < intervals.length; i += 1) {
    const iv = intervals[i];
    if (tick >= iv.start && tick < iv.end) return true;
  }
  return false;
}

/** 记录的事件 [{tick, closed}] → 收拢区间 [start, end)。 */
export function eventsToIntervals(events, endTick = Infinity) {
  const out = [];
  let openStart = null;
  const sorted = [...(events || [])].sort((a, b) => a.tick - b.tick);
  for (const ev of sorted) {
    if (ev.closed && openStart === null) openStart = ev.tick;
    else if (!ev.closed && openStart !== null) {
      if (ev.tick > openStart) out.push({ start: openStart, end: ev.tick });
      openStart = null;
    }
  }
  if (openStart !== null) out.push({ start: openStart, end: endTick });
  return out;
}

export class Sim {
  constructor(map, typeId = 0, articleId = null) {
    const id = Number.isInteger(typeId) ? clamp(typeId, 0, SEED_TYPES.length - 1) : 0;
    this.map = map;
    this.typeId = id;
    this.type = SEED_TYPES[id];
    this.articleId = articleId;
    this.state = 'flying';
    this.tick = 0;
    this.time = 0;
    this.x = map.start.x;
    this.y = map.start.y;
    this.vx = 0;
    this.vy = 0;
    this.openness = 1;
    this.wetness = 0;
    this.airflows = new Set();
    this.wireIndex = -1;
    this.wireTime = 0;
    this.result = null;
    this.events = [];
    this.maxAltitude = this.y;
    this.path = []; // 供调试/回放对照的可选采样（不参与物理）
    this._wind = { x: 0, y: 0 };
  }

  /** 该 tick 的局部相对风速（读取用，不影响状态）。 */
  windNow(time = this.time) {
    const w = sampleWind(this.map, this.x, this.y, time, this._wind);
    return { x: w.x, y: w.y };
  }

  _finish(reason, override = {}) {
    this.state = 'ended';
    const material = override.material || (reason === 'edge' ? 'edge' : materialAt(this.map, this.x));
    let germinated = false;
    let soilScore = 0;
    if (material === 'loam') {
      germinated = true;
      soilScore = SCORE.loam;
    } else if (material === 'wet') {
      germinated = this.typeId === 2;
      soilScore = germinated ? SCORE.wetGood : SCORE.wetBad;
    } else {
      germinated = false;
      soilScore = 0;
    }
    let distance = Math.max(0, Math.round(this.x - this.map.start.x));
    if (reason === 'edge') distance = Math.max(0, Math.round(this.map.width - this.map.start.x));
    const airBonus = this.airflows.size * SCORE.airflow;
    const germBonus = germinated ? SCORE.germinated : 0;
    const score = Math.max(0, Math.round(distance + soilScore + airBonus + germBonus));
    this.result = {
      mapId: this.map.id,
      typeId: this.typeId,
      typeKey: this.type.key,
      articleId: this.articleId,
      x: round1(this.x),
      y: round1(this.y),
      distance,
      material,
      materialName: material === 'edge' ? '山谷外' : (MATERIAL_NAMES[material] || material),
      germinated,
      soilScore,
      airBonus,
      germBonus,
      airflowCount: this.airflows.size,
      airflows: Array.from(this.airflows),
      score,
      duration: round2(this.time),
      ticks: this.tick,
      reason,
      maxAltitude: round1(this.maxAltitude),
    };
    return this.result;
  }

  /** 推进一个固定步长；closed=true 表示玩家按住（收拢冠毛）。 */
  step(closed) {
    if (this.state !== 'flying') return;

    const dt = FIXED_DT;
    const tick = this.tick;
    const type = this.type;
    const map = this.map;

    // ---- 停在电线上：短暂停留，按住收拢/超时/滑出线端后脱离 ----
    if (this.wireIndex >= 0) {
      const wire = map.wires[this.wireIndex];
      const wind = sampleWind(map, this.x, this.y, this.time, this._wind);
      this.wireTime += dt;
      if (closed || this.wireTime >= REST_ON_WIRE_SECONDS) {
        this.wireIndex = -1;
        this.y -= 0.06;
        this.vy = -0.12;
        this.vx = wind.x * 0.25;
      } else {
        this.vy = 0;
        this.vx = wind.x * 0.28;
        this.x += this.vx * dt;
        this.y = wireYAt(wire, this.x);
        if (this.x <= wire.x0 + 0.3 || this.x >= wire.x1 - 0.3) {
          this.x = clamp(this.x, wire.x0 + 0.3, wire.x1 - 0.3);
          this.wireIndex = -1;
          this.y -= 0.06;
          this.vy = -0.1;
        } else {
          this.time += dt;
          this.tick += 1;
          if (this.time >= MAX_RUN_SECONDS) this._finish('timeout');
          return;
        }
      }
    }

    // ---- 冠毛开合 ----
    const maxOpen = Math.max(0, 1 - type.wetOpen * this.wetness);
    const target = closed ? 0 : maxOpen;
    if (target < this.openness) {
      this.openness = Math.max(target, this.openness - CLOSE_RATE * dt);
    } else {
      const rate = type.openRate * (1 - 0.5 * this.wetness * type.wetRate);
      this.openness = Math.min(target, this.openness + Math.max(0.2, rate) * dt);
    }

    // ---- 湿度：云中沾湿，晴处晾干 ----
    const cloudIdx = inCloud(map, this.x, this.y);
    if (cloudIdx >= 0) {
      this.wetness = Math.min(1, this.wetness + CLOUD_WET_RATE * dt);
      this.airflows.add('cloud' + cloudIdx);
    } else {
      const dry = DRY_BASE + DRY_SUN * daylightAt(skyPhase(this.time));
      this.wetness = Math.max(0, this.wetness - dry * dt);
    }
    const thermalIdx = inThermal(map, this.x, this.y);
    if (thermalIdx >= 0) this.airflows.add('thermal' + thermalIdx);

    // ---- 气动：相对风 + 重力 ----
    const w = sampleWind(map, this.x, this.y, this.time, this._wind);
    const rvx = this.vx - w.x;
    const rvy = this.vy - w.y;
    const airSpeed = Math.hypot(rvx, rvy);
    const kOpen = GRAVITY / (type.vtOpen * type.vtOpen);
    const kClosed = GRAVITY / (type.vtClosed * type.vtClosed);
    const k = kClosed + (kOpen - kClosed) * Math.pow(this.openness, 1.6);
    const ax = -k * airSpeed * rvx;
    const ay = -GRAVITY - k * airSpeed * rvy;
    this.vx = clamp(this.vx + ax * dt, -8, 8);
    this.vy = clamp(this.vy + ay * dt, -9, 8);

    let nx = this.x + this.vx * dt;
    let ny = this.y + this.vy * dt;

    if (ny > CEILING_Y) {
      ny = CEILING_Y;
      if (this.vy > 0) this.vy = 0;
    }

    // ---- 左侧边界：被吹回起点崖脚 ----
    if (nx <= LEFT_EDGE_X) {
      this.x = LEFT_EDGE_X;
      this.y = surfaceAt(map, LEFT_EDGE_X);
      this.vx = 0;
      this.vy = 0;
      this._finish('left-rock');
      return;
    }

    // ---- 右侧边界：飘出山谷 ----
    if (nx >= map.width - 0.8) {
      this.x = map.width - 0.8;
      this.y = ny;
      this.vx = 0;
      this.vy = 0;
      this._finish('edge');
      return;
    }

    // ---- 电线：冠毛张开、缓慢下落时挂住 ----
    if (this.wireIndex < 0 && this.vy < 0 && this.vy > -2.6 && this.openness > 0.35) {
      for (let wi = 0; wi < map.wires.length; wi += 1) {
        const wire = map.wires[wi];
        if (nx <= wire.x0 + 0.4 || nx >= wire.x1 - 0.4) continue;
        const wy = wireYAt(wire, nx);
        // 必须从电线上方接近才能挂住；脱离时种子已略低于线，避免反复重新挂上
        if (ny <= wy && this.y >= wy) {
          this.x = nx;
          this.y = wy;
          this.vx *= 0.25;
          this.vy = 0;
          this.wireIndex = wi;
          this.wireTime = 0;
          this.airflows.add('wire' + wi);
          const mid = (wire.x0 + wire.x1) / 2;
          const span = (wire.x1 - wire.x0) / 2;
          this.events.push({
            tick,
            type: 'pluck',
            wire: wi,
            strength: clamp(1 - Math.abs(nx - mid) / Math.max(1, span), 0.25, 1),
            tension: wire.tension * (0.85 + 0.3 * Math.abs(nx - mid) / Math.max(1, span)),
          });
          this.time += dt;
          this.tick += 1;
          if (this.time >= MAX_RUN_SECONDS) this._finish('timeout');
          return;
        }
      }
    }

    // ---- 地表 / 湖面 ----
    const surf = surfaceAt(map, nx);
    if (ny <= surf + 0.01) {
      this.x = nx;
      this.y = surf;
      this.vx = 0;
      this.vy = 0;
      this._finish('landed');
      return;
    }

    this.x = nx;
    this.y = ny;
    this.time += dt;
    this.tick += 1;
    if (this.y > this.maxAltitude) this.maxAltitude = this.y;
    if (this.time >= MAX_RUN_SECONDS) {
      this._finish('timeout');
    }
  }
}

/**
 * 按输入区间运行一局直到结束（纯函数式入口，供测试与回放使用）。
 * intervals: [{ start, end }]，end 可为 Infinity；空数组表示全程张开（无输入）。
 */
export function simulateRun(map, { typeId = 0, articleId = null, intervals = [], maxTicks = MAX_TICKS } = {}) {
  const sim = new Sim(map, typeId, articleId);
  let guard = 0;
  while (sim.state === 'flying' && guard < maxTicks) {
    const closed = isClosedAt(intervals, sim.tick);
    sim.step(closed);
    guard += 1;
    if (sim.tick > 0 && sim.tick % 60 === 0 && sim.path.length < 200) {
      sim.path.push([round1(sim.x), round1(sim.y)]);
    }
  }
  if (sim.state === 'flying') {
    // 极端兜底：超过 maxTicks 仍被迫结束，避免测试死循环
    sim._finish('timeout');
  }
  return sim;
}

/** 供界面展示的短状态：把气流集合变成中文标签。 */
export function describeAirflows(ids) {
  let thermals = 0;
  let clouds = 0;
  let wires = 0;
  for (const id of ids || []) {
    if (id.startsWith('thermal')) thermals += 1;
    else if (id.startsWith('cloud')) clouds += 1;
    else if (id.startsWith('wire')) wires += 1;
  }
  const parts = [];
  if (thermals) parts.push(`热气流 ×${thermals}`);
  if (clouds) parts.push(`云中上升 ×${clouds}`);
  if (wires) parts.push('电线');
  return parts;
}

/** 用于 UI：某点的环境描述（不参与物理）。 */
export function weakSmooth(value) {
  return smooth01(clamp(value, 0, 1));
}
