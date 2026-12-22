/** 《借风》纯逻辑单测：随机、地图、风场、物理、落点、电线、回放、存储。无 DOM。 */

import assert from 'node:assert/strict';
import {
  FIXED_DT,
  GRAVITY,
  SEED_TYPES,
  SCORE,
  CEILING_Y,
  START_X,
  ENDING_SECONDS,
  ENDING_SECONDS_REDUCED,
  MAX_TRACE_POINTS,
  MAX_GARDEN,
  MAX_MAP_RECORDS,
  THEME_STORAGE_KEY,
  GAME_STORAGE_KEY,
} from '../game/src/constants.js';
import { clamp, lerp, smooth01, hashString, mix32, createRng, toBase36, fromBase36, hash2 } from '../game/src/rng.js';
import { ARTICLES, getArticle, defaultArticleId, SHAPE_NAMES } from '../game/src/articles.js';
import {
  createMap,
  dailyMapId,
  articleMapId,
  sampleWind,
  heightAt,
  surfaceAt,
  materialAt,
  inThermal,
  inCloud,
  inShelf,
  wireYAt,
  lakeBreezeU,
  breezeSign,
  daylightAt,
  skyPhase,
  baseWindU,
  randomMapId,
  mapCode,
} from '../game/src/maps.js';
import { Sim, simulateRun, eventsToIntervals, isClosedAt, MAX_TICKS, REST_ON_WIRE_SECONDS } from '../game/src/physics.js';
import { encodeReplay, decodeReplay, simulateReplay } from '../game/src/replay.js';
import { createStore, createMemoryStorage, defaultSettings } from '../game/src/storage.js';

/* ----------------------------- 合成静风地图 ----------------------------- */

function flatZones(type, width) {
  return [{ type, x0: 0, x1: width }];
}

function makeSyntheticMap({
  width = 200,
  height = 10,
  start = { x: 10, y: 50 },
  zones = flatZones('loam', width),
  clouds = [],
  thermals = [],
  wires = [],
  windX = 0,
  windY = 0,
  lakeLevel = 5,
} = {}) {
  const nx = Math.floor(width / 0.5) + 1;
  const ny = Math.floor(92 / 0.5) + 1;
  const u = new Float32Array(nx * ny).fill(windX);
  const v = new Float32Array(nx * ny).fill(windY);
  const lift = new Float32Array(nx * ny);
  return {
    id: 424242,
    width,
    heightStep: 1,
    heights: new Float32Array(width + 1).fill(height),
    zones,
    lake: { x0: Math.max(0, width - 20), x1: Math.max(1, width - 10), level: lakeLevel },
    lakes: [],
    thermals,
    clouds,
    shelf: { x0: 99999, x1: 100000, y0: 0, y1: 1, strength: 0 },
    rotors: [],
    wires,
    houses: [],
    trees: [],
    start,
    wind: { nx, ny, u, v, lift },
  };
}

function runSim(sim, closedFn, maxSteps = MAX_TICKS) {
  let guard = 0;
  while (sim.state === 'flying' && guard < maxSteps) {
    sim.step(typeof closedFn === 'function' ? closedFn(sim.tick, sim) : Boolean(closedFn));
    guard += 1;
  }
  return guard;
}

function terminalVy(map, typeId, closed) {
  const sim = new Sim(map, typeId, 0);
  let prevVy = 0;
  let guard = 0;
  while (sim.state === 'flying' && guard < MAX_TICKS) {
    prevVy = sim.vy;
    sim.step(closed);
    guard += 1;
  }
  return { sim, vy: prevVy, steps: guard };
}

/* ------------------------------- 测试注册 ------------------------------- */

export function register(h) {
  /* ---------- rng / 工具 ---------- */
  h.test('rng：确定性、哈希与 base36 往返', () => {
    const a = createRng(12345);
    const b = createRng(12345);
    for (let i = 0; i < 20; i += 1) assert.equal(a(), b());
    const seq = Array.from({ length: 12 }, () => a());
    assert.ok(seq.every((v) => v >= 0 && v < 1));
    assert.equal(hashString('abc'), hashString('abc'));
    assert.notEqual(hashString('abc'), hashString('abd'));
    assert.equal(mix32(1, 2), mix32(1, 2));
    for (const n of [0, 1, 255, 0xffffffff, 123456789]) {
      assert.equal(fromBase36(toBase36(n)), n >>> 0);
    }
    for (const bad of ['', 'zzzzzzzz', '-1', 'abc!', null, 5]) assert.equal(fromBase36(bad), null);
    assert.equal(clamp(5, 0, 3), 3);
    assert.equal(lerp(0, 10, 0.25), 2.5);
    assert.equal(smooth01(0), 0);
    assert.equal(smooth01(1), 1);
    assert.ok(hash2(1, 2, 3) >= 0 && hash2(1, 2, 3) < 1);
  });

  /* ---------- 文章数据 ---------- */
  h.test('articles：8 篇顺序与 /blog/ 路径', () => {
    assert.equal(ARTICLES.length, 8);
    assert.deepEqual(ARTICLES.map((a) => a.id), [0, 1, 2, 3, 4, 5, 6, 7]);
    for (const a of ARTICLES) {
      assert.ok(a.url.startsWith('/blog/'), 'article url must start /blog/: ' + a.url);
      assert.ok(a.url.endsWith('/'), 'article url must end with /: ' + a.url);
      assert.ok(a.title.length > 0 && a.category.length > 0);
      assert.ok(SHAPE_NAMES[a.shape], 'shape name missing: ' + a.shape);
    }
    assert.equal(getArticle(4).shape, 'resistor');
    assert.equal(getArticle(5).shape, 'sine');
    assert.equal(getArticle(6).shape, 'circle');
    assert.equal(getArticle(7).shape, 'straight');
    assert.equal(getArticle(99), null);
    for (const id of [0, 1, 2, 3, 4, 5, 6, 7, 0xffffffff, 0x923526415]) {
      const d = defaultArticleId(id);
      assert.ok(d >= 0 && d <= 7);
      assert.equal(d, defaultArticleId(id));
    }
  });

  /* ---------- 地图 ID ---------- */
  h.test('地图 ID：每日稳定、文章互异、随机可注入', () => {
    const d1 = dailyMapId(new Date(2026, 11, 22, 9, 0, 0));
    const d2 = dailyMapId(new Date(2026, 11, 22, 23, 59, 0));
    const d3 = dailyMapId(new Date(2026, 11, 23, 0, 0, 1));
    assert.equal(d1, d2);
    assert.notEqual(d1, d3);
    const articleIds = new Set();
    for (let i = 0; i < 8; i += 1) articleIds.add(articleMapId(i));
    assert.equal(articleIds.size, 8);
    assert.equal(randomMapId(() => 0.5), Math.floor(0.5 * 0xffffffff) >>> 0);
    assert.ok(mapCode(123456).length > 0);
  });

  /* ---------- 地图不变量 ---------- */
  h.test('地图：结构完整、关键区带齐全、确定性可复现', () => {
    const ids = [];
    for (let i = 0; i < 8; i += 1) ids.push(articleMapId(i));
    for (let i = 0; i < 8; i += 1) ids.push(hashString('test-map:' + i));
    for (const id of ids) {
      const m = createMap(id);
      assert.equal(m.id, id >>> 0);
      assert.ok(m.width >= 288 && m.width <= 324, 'width ' + m.width);
      assert.equal(m.zones[0].x0, 0);
      assert.equal(m.zones[m.zones.length - 1].x1, m.width);
      for (let i = 0; i < m.zones.length; i += 1) {
        assert.ok(m.zones[i].x1 > m.zones[i].x0);
        if (i > 0) assert.ok(Math.abs(m.zones[i].x0 - m.zones[i - 1].x1) < 1e-6, 'zones gap');
      }
      const types = new Set(m.zones.map((z) => z.type));
      for (const t of ['loam', 'rock', 'water', 'wet']) assert.ok(types.has(t), `map ${id} missing zone type ${t}: ${Array.from(types)}`);
      assert.equal(materialAt(m, START_X), 'rock', 'start should be cliff rock');
      assert.ok(m.start.x === START_X);
      assert.ok(m.start.y >= 36.5 && m.start.y < CEILING_Y);
      assert.ok(m.thermals.length >= 3 && m.thermals.length <= 4);
      const firstThermal = m.thermals[0];
      assert.ok(firstThermal.x > START_X + 10 && firstThermal.x < START_X + 22);
      assert.ok(firstThermal.strength >= 2.1 && firstThermal.strength <= 2.7);
      assert.ok(m.shelf.x0 > firstThermal.x, 'shelf must start after first thermal');
      assert.ok(m.shelf.x1 - m.shelf.x0 >= 31 && m.shelf.x1 - m.shelf.x0 <= 43);
      assert.ok(m.shelf.y1 <= 40, 'shelf top should stay below upper tailwind');
      assert.ok(m.clouds.length >= 2 && m.clouds.length <= 3);
      assert.ok(m.wires.length >= 1 && m.wires.length <= 2);
      for (const w of m.wires) {
        assert.ok(w.x1 > w.x0 + 10 && w.x0 > 0 && w.x1 < m.width);
        assert.ok(w.y > surfaceAt(m, w.x0) + 4 && w.y > surfaceAt(m, w.x1) + 4);
        assert.ok(wireYAt(w, (w.x0 + w.x1) / 2) < w.y);
      }
      assert.ok(m.rotors.length >= 2);
      for (const r of m.rotors) {
        assert.ok(r.radius >= 6 && r.radius <= 10);
        assert.ok(Number.isFinite(r.strength) && r.strength > 0);
      }
      assert.ok(m.trees.length >= 12, 'trees ' + m.trees.length);
      assert.ok(m.houses.length <= 2);
      for (const t of m.trees) assert.ok(t.x > 0 && t.x < m.width);
      for (let i = 0; i < m.heights.length; i += 1) {
        assert.ok(Number.isFinite(m.heights[i]) && m.heights[i] >= 1.25);
      }
      let finite = true;
      for (let i = 0; i < m.wind.u.length; i += 997) {
        if (!Number.isFinite(m.wind.u[i]) || !Number.isFinite(m.wind.v[i]) || !Number.isFinite(m.wind.lift[i])) finite = false;
      }
      assert.ok(finite, 'wind grid non-finite');
    }
    // 确定性
    const id = articleMapId(3);
    const a = createMap(id);
    const b = createMap(id);
    assert.deepEqual(a.zones, b.zones);
    assert.deepEqual(Array.from(a.heights), Array.from(b.heights));
    assert.deepEqual(Array.from(a.wind.u), Array.from(b.wind.u));
    assert.deepEqual(Array.from(a.wind.v), Array.from(b.wind.v));
    assert.equal(a.start.y, b.start.y);
    // 不同地图确实不同
    assert.notDeepEqual(createMap(articleMapId(0)).zones, createMap(articleMapId(1)).zones);
  });

  /* ---------- 风场特征 ---------- */
  h.test('风场：三层风、热气流、逆风檐、云、湖陆风转向、夜间减弱', () => {
    const map = createMap(articleMapId(0));
    const wStart = sampleWind(map, map.start.x, map.start.y, 0);
    assert.ok(wStart.x > 1.5, 'start should be in upper tailwind, got ' + wStart.x);

    const low = sampleWind(map, 20, 6, 0);
    assert.ok(low.x > 0.2, 'low layer should be tailwind, got ' + low.x);

    const midX = Math.min(map.width - 15, map.shelf.x1 + 12);
    const mid = sampleWind(map, midX, 22, 0);
    assert.ok(mid.x < -0.8, 'mid layer should be headwind, got ' + mid.x);
    assert.ok(baseWindU(6) > 0.8 && baseWindU(22) < -1.0 && baseWindU(40) > 1.5);

    const t0 = map.thermals[0];
    const tMidY = (t0.base + t0.top) / 2;
    const thermalWindDay = sampleWind(map, t0.x, tMidY, 10);
    assert.ok(thermalWindDay.y > 1.0, 'thermal updraft should be strong, got ' + thermalWindDay.y);
    assert.ok(inThermal(map, t0.x, tMidY) >= 0);
    const thermalWindNight = sampleWind(map, t0.x, tMidY, 130);
    assert.ok(thermalWindNight.y < thermalWindDay.y * 0.5, 'thermal should weaken in the evening: day=' + thermalWindDay.y + ' night=' + thermalWindNight.y);

    const shelfX = (map.shelf.x0 + map.shelf.x1) / 2;
    assert.ok(inShelf(map, shelfX, 26) < 0, 'shelf headwind missing');
    assert.ok(sampleWind(map, shelfX, 26, 0).x < -1.0, 'shelf mid-level wind should be strongly headwind');

    const cloud = map.clouds[0];
    assert.ok(inCloud(map, cloud.x, cloud.y) >= 0);
    assert.ok(sampleWind(map, cloud.x, cloud.y, 10).y > 0.3, 'cloud lift should be present');

    // 湖陆风：左岸白天向陆（负 x），傍晚反向；右岸相反
    const leftBank = map.lake.x0 - 6;
    const rightBank = map.lake.x1 + 6;
    const dayPhase = skyPhase(10);
    const evePhase = skyPhase(130);
    assert.ok(breezeSign(dayPhase) > 0 && breezeSign(evePhase) < 0);
    assert.ok(lakeBreezeU(map, leftBank, 7, 10) < -0.15, 'day breeze left bank should blow left');
    assert.ok(lakeBreezeU(map, leftBank, 7, 130) > 0.15, 'evening breeze left bank should reverse');
    assert.ok(lakeBreezeU(map, rightBank, 7, 10) > 0.15, 'day breeze right bank should blow right');
    assert.ok(lakeBreezeU(map, rightBank, 7, 130) < -0.15, 'evening breeze right bank should reverse');
    assert.ok(sampleWind(map, leftBank, 7, 130).x > sampleWind(map, leftBank, 7, 10).x);
    assert.ok(sampleWind(map, rightBank, 7, 130).x < sampleWind(map, rightBank, 7, 10).x);
    assert.ok(daylightAt(skyPhase(0)) > 0.95 && daylightAt(skyPhase(130)) < 0.1);
  });

  h.test('地图生成性能：单张图平均低于 150 ms（Node）', () => {
    const t0 = performance.now();
    for (let i = 0; i < 6; i += 1) createMap(articleMapId(i));
    const avg = (performance.now() - t0) / 6;
    console.log(`       [地图] 平均生成 ${avg.toFixed(1)} ms / 张（Node ${process.version}）`);
    assert.ok(avg < 150, 'map generation too slow: ' + avg.toFixed(1) + ' ms');
  });

  /* ---------- 终端速度与阻力 ---------- */
  h.test('物理：张开/收拢终端速度与三种子差异', () => {
    const still = makeSyntheticMap({ start: { x: 10, y: 50 }, height: 10 });
    for (const type of SEED_TYPES) {
      const open = terminalVy(still, type.id, false);
      assert.equal(open.sim.state, 'ended');
      assert.ok(Math.abs(Math.abs(open.vy) - type.vtOpen) < 0.05, `${type.key} open terminal expected ${type.vtOpen}, got ${Math.abs(open.vy).toFixed(3)}`);
      const closed = terminalVy(still, type.id, true);
      assert.equal(closed.sim.state, 'ended');
      assert.ok(Math.abs(Math.abs(closed.vy) - type.vtClosed) < 0.15, `${type.key} closed terminal expected ${type.vtClosed}, got ${Math.abs(closed.vy).toFixed(3)}`);
      assert.ok(Math.abs(closed.vy) > Math.abs(open.vy) * 4, 'closed should fall much faster than open');
      assert.ok(open.steps > closed.steps * 4, 'open should stay aloft much longer');
    }
    const lightOpen = terminalVy(still, 0, false).steps;
    const beakOpen = terminalVy(still, 1, false).steps;
    assert.ok(beakOpen < lightOpen, 'long-beak should fall faster than light seed');
  });

  h.test('物理：风把种子带走（相对风阻力耦合）', () => {
    const windy = makeSyntheticMap({ start: { x: 10, y: 90 }, height: 10, windX: 2 });
    const sim = new Sim(windy, 0, 0);
    for (let i = 0; i < 1200; i += 1) sim.step(false);
    assert.equal(sim.state, 'flying');
    assert.ok(Math.abs(sim.vx - 2) < 0.06, 'vx should approach wind, got ' + sim.vx);
    assert.ok(sim.x > 28, 'should drift downwind, x=' + sim.x);
    // 收拢后阻力变小：水平速度不再紧跟风
    const sim2 = new Sim(windy, 0, 0);
    for (let i = 0; i < 1200; i += 1) sim2.step(true);
    assert.ok(sim2.y < sim.y - 10, 'closed should descend much faster');
  });

  h.test('物理：湿度在云中上升、晴天晾干、影响张开度', () => {
    const cloudMap = makeSyntheticMap({ start: { x: 10, y: 50 }, height: 5, clouds: [{ id: 0, x: 10, y: 50, rx: 8, ry: 8, lift: 0 }] });
    const sim = new Sim(cloudMap, 0, 0);
    for (let i = 0; i < 120; i += 1) sim.step(false);
    assert.ok(sim.wetness > 0.1 && sim.wetness < 0.25, 'wetness after 1s in cloud: ' + sim.wetness);
    const dryMap = makeSyntheticMap({ start: { x: 10, y: 50 }, height: 5 });
    const simDry = new Sim(dryMap, 0, 0);
    simDry.wetness = 1;
    for (let i = 0; i < 240; i += 1) simDry.step(false);
    assert.ok(simDry.wetness < 0.8 && simDry.wetness > 0.45, 'wetness after 2s drying: ' + simDry.wetness);

    // 相同云中条件，耐湿种子张开度更高
    const light = new Sim(cloudMap, 0, 0);
    const wetSeed = new Sim(cloudMap, 2, 0);
    for (let i = 0; i < 300; i += 1) { light.step(false); wetSeed.step(false); }
    assert.ok(wetSeed.openness > light.openness, `wet seed should keep more pappus open: wet=${wetSeed.openness.toFixed(2)} light=${light.openness.toFixed(2)}`);
  });

  /* ---------- 落点与结局 ---------- */
  h.test('落点：沃土/湿润土/湖面/边界各有不同结局', () => {
    // 沃土
    const loamMap = makeSyntheticMap({ start: { x: 10, y: 12 }, height: 10, zones: flatZones('loam', 200) });
    const loam = simulateRun(loamMap, { typeId: 0, intervals: [] });
    assert.equal(loam.result.material, 'loam');
    assert.equal(loam.result.germinated, true);
    assert.equal(loam.result.soilScore, SCORE.loam);
    assert.equal(loam.result.germBonus, SCORE.germinated);
    assert.equal(loam.result.distance, Math.round(loam.result.x - 10));

    // 湿润土：轻/长喙不发芽，耐湿发芽
    for (const [typeId, expected] of [[0, false], [1, false], [2, true]]) {
      const wetMap = makeSyntheticMap({ start: { x: 10, y: 12 }, height: 10, zones: flatZones('wet', 200) });
      const wet = simulateRun(wetMap, { typeId, intervals: [] });
      assert.equal(wet.result.material, 'wet');
      assert.equal(wet.result.germinated, expected, `wet soil type ${typeId}`);
      assert.equal(wet.result.soilScore, expected ? SCORE.wetGood : SCORE.wetBad);
    }

    // 岩坡
    const rockMap = makeSyntheticMap({ start: { x: 10, y: 12 }, height: 10, zones: flatZones('rock', 200) });
    const rock = simulateRun(rockMap, { typeId: 0, intervals: [] });
    assert.equal(rock.result.material, 'rock');
    assert.equal(rock.result.germinated, false);
    assert.equal(rock.result.soilScore, 0);

    // 湖面
    const waterMap = makeSyntheticMap({ start: { x: 10, y: 20 }, height: 10, zones: flatZones('water', 200), lakeLevel: 14 });
    const water = simulateRun(waterMap, { typeId: 2, intervals: [] });
    assert.equal(water.result.material, 'water');
    assert.equal(water.result.germinated, false);
    assert.equal(water.result.reason, 'landed');

    // 右侧山谷边界
    const edgeMap = makeSyntheticMap({ width: 30, start: { x: 20, y: 90 }, height: 10, windX: 4 });
    const edge = simulateRun(edgeMap, { typeId: 0, intervals: [] });
    assert.equal(edge.result.reason, 'edge');
    assert.equal(edge.result.material, 'edge');
    assert.equal(edge.result.distance, 10);
    assert.equal(edge.result.germinated, false);

    // 左侧边界（吹回起点）
    const leftMap = makeSyntheticMap({ width: 100, start: { x: 8, y: 90 }, height: 10, windX: -4 });
    const left = simulateRun(leftMap, { typeId: 0, intervals: [] });
    assert.equal(left.result.reason, 'left-rock');
    assert.equal(left.result.x, 0.6);
  });

  h.test('电线：张开慢落可短暂挂住并拨弦，随后自动脱离落地', () => {
    const wire = { id: 0, x0: 2, x1: 60, y: 30, sag: 0, tension: 1 };
    const map = makeSyntheticMap({ start: { x: 10, y: 35 }, height: 28.5, wires: [wire] });
    const sim = new Sim(map, 0, 0);
    let attached = false;
    for (let i = 0; i < 3000 && sim.state === 'flying'; i += 1) {
      sim.step(false);
      if (sim.wireIndex === 0) { attached = true; break; }
    }
    assert.ok(attached, 'seed should catch the wire while slowly descending with open pappus');
    assert.ok(sim.events.some((e) => e.type === 'pluck' && e.wire === 0), 'pluck event should be emitted');
    assert.ok(Math.abs(sim.y - 30) < 0.05);
    // 不操作 -> 按 REST_ON_WIRE_SECONDS 自动脱离，不会卡死
    let remaining = 0;
    while (sim.wireIndex === 0 && remaining < 400) { sim.step(false); remaining += 1; }
    assert.equal(sim.wireIndex, -1, 'should auto-detach from wire');
    assert.ok(remaining * FIXED_DT <= REST_ON_WIRE_SECONDS + 0.1);
    // 落地
    let guard = 0;
    while (sim.state === 'flying' && guard < 3000) { sim.step(false); guard += 1; }
    assert.equal(sim.state, 'ended');
    assert.equal(sim.result.material, 'loam');
  });

  /* ---------- 固定步长与确定性 ---------- */
  h.test('确定性：同种子+同输入逐 tick 一致；不同输入产生不同结果', () => {
    const map = createMap(articleMapId(2));
    const intervals = [{ start: 0, end: 300 }, { start: 500, end: 760 }, { start: 900, end: 1200 }];
    const a = simulateRun(map, { typeId: 0, intervals });
    const b = simulateRun(map, { typeId: 0, intervals });
    assert.deepEqual(a.result, b.result);
    assert.equal(a.tick, b.tick);
    assert.equal(a.state, 'ended');
    assert.equal(isClosedAt(intervals, 0), true);
    assert.equal(isClosedAt(intervals, 300), false);
    assert.equal(isClosedAt(intervals, 500), true);
    assert.equal(isClosedAt([], 10), false);
    const c = simulateRun(map, { typeId: 0, intervals: [] });
    assert.notEqual(a.result.x, c.result.x);
    // 收拢区间转换
    const events = [{ tick: 0, closed: true }, { tick: 300, closed: false }, { tick: 500, closed: true }, { tick: 760, closed: false }];
    assert.deepEqual(eventsToIntervals(events, 1000), [{ start: 0, end: 300 }, { start: 500, end: 760 }]);
    assert.deepEqual(eventsToIntervals([{ tick: 0, closed: true }], 42), [{ start: 0, end: 42 }]);
  });

  /* ---------- 回放编解码 ---------- */
  h.test('回放：编号编码/解码/非法输入/复现一致', () => {
    const mapId = articleMapId(5);
    const intervals = [{ start: 0, end: 120 }, { start: 360, end: 720 }, { start: 1500, end: 9999 }];
    const code = encodeReplay({ mapId, typeId: 2, articleId: 5, intervals });
    assert.ok(code.startsWith('BW1-'));
    const decoded = decodeReplay(code);
    assert.equal(decoded.mapId, mapId);
    assert.equal(decoded.typeId, 2);
    assert.equal(decoded.articleId, 5);
    assert.deepEqual(decoded.intervals, intervals);

    const openCode = encodeReplay({ mapId, typeId: 0, articleId: 0, intervals: [] });
    const openDecoded = decodeReplay(openCode);
    assert.deepEqual(openDecoded.intervals, []);
    const infCode = encodeReplay({ mapId, typeId: 1, articleId: 7, intervals: [{ start: 0, end: Infinity }] });
    const infDecoded = decodeReplay(infCode);
    assert.equal(infDecoded.intervals[0].end, Infinity);

    for (const bad of ['', 'XX1-abc-0-0-none', 'BW1-zzzzzzzz-0-0-none', 'BW1-abc-3-0-none', 'BW1-abc-0-8-none', 'BW1-abc-0-0-12', 'BW1-abc-0-0-5.3', 'BW1-abc-0-0-0.~x', null, 123, 'BW1-' + 'a'.repeat(900) + '-0-0-none']) {
      assert.equal(decodeReplay(bad), null, 'should reject ' + String(bad).slice(0, 40));
    }

    const map = createMap(mapId);
    const base = simulateRun(map, { typeId: 2, articleId: 5, intervals });
    const replay = simulateReplay(map, decoded);
    assert.deepEqual(replay.result, base.result);
    assert.equal(replay.tick, base.tick);
    assert.equal(simulateReplay(map, null), null);
  });

  /* ---------- 存储 ---------- */
  h.test('存储：默认设置、记录更新、最佳/上次/花园/痕迹、裁剪', () => {
    const mem = createMemoryStorage();
    const store = createStore(mem);
    assert.deepEqual(store.getSettings(), defaultSettings());
    assert.equal(store.getSettings().muted, true, 'sound must default off');
    assert.equal(store.getSettings().reduceMotion, null);
    const s1 = store.setSetting('type', 2);
    assert.equal(s1.type, 2);
    store.setSetting('volume', 0.3);
    store.setSetting('muted', false);
    store.setSetting('reduceMotion', true);
    assert.equal(store.setSetting('volume', 5).volume, 1);
    assert.equal(store.setSetting('type', 99).type, 2);

    const mapId = 12345;
    const trace = Array.from({ length: 220 }, (_, i) => [i * 0.5, 30 - i * 0.1, 'extra']);
    const r1 = store.recordRun({
      mapId,
      result: { score: 100, distance: 80, germinated: true, material: 'loam', x: 90.5, typeId: 0, airflows: ['thermal0'], airflowCount: 1, soilScore: 40, germBonus: 20, airBonus: 6, duration: 80, reason: 'landed', ticks: 9600 },
      trace,
      articleId: 2,
      now: 1000,
    });
    assert.equal(r1.previous.last, null);
    assert.equal(r1.record.best, 100);
    assert.equal(r1.record.bestDistance, 80);
    assert.equal(r1.record.gardens.length, 1);
    assert.equal(r1.record.trace.length, MAX_TRACE_POINTS);
    assert.equal(r1.persisted, true);

    const r2 = store.recordRun({
      mapId,
      result: { score: 60, distance: 30, germinated: false, material: 'rock', x: 40, typeId: 1, airflows: [], airflowCount: 0, duration: 10, reason: 'landed', ticks: 1200 },
      trace: [[1, 2]],
      articleId: 1,
      now: 2000,
    });
    assert.equal(r2.previous.last.score, 100);
    assert.equal(r2.previous.best, 100);
    assert.equal(r2.record.best, 100, 'best should not decrease');
    assert.equal(r2.record.last.score, 60);
    assert.equal(r2.record.gardens.length, 1, 'failed run must not add a garden flower');
    assert.equal(r2.record.trace.length, 1);

    const r3 = store.recordRun({
      mapId,
      result: { score: 150, distance: 120, germinated: true, material: 'wet', x: 130, typeId: 2, airflows: [], airflowCount: 0, duration: 50, reason: 'landed', ticks: 6000 },
      trace: [],
      articleId: 0,
      now: 3000,
    });
    assert.equal(r3.record.best, 150);
    assert.equal(r3.record.bestDistance, 120);
    assert.equal(r3.record.gardens.length, 2);

    // 花园上限
    for (let i = 0; i < MAX_GARDEN + 10; i += 1) {
      store.recordRun({
        mapId,
        result: { score: 1, distance: 1, germinated: true, material: 'loam', x: 20 + i, typeId: 0, airflows: [], airflowCount: 0, duration: 1, reason: 'landed', ticks: 1 },
        trace: [],
        articleId: 0,
        now: 4000 + i,
      });
    }
    assert.equal(store.getMapRecord(mapId).gardens.length, MAX_GARDEN);

    // 地图记录裁剪
    for (let i = 0; i < MAX_MAP_RECORDS + 8; i += 1) {
      store.recordRun({
        mapId: 900000 + i,
        result: { score: i, distance: i, germinated: false, material: 'rock', x: 1, typeId: 0, airflows: [], airflowCount: 0, duration: 1, reason: 'landed', ticks: 1 },
        trace: [],
        articleId: 0,
        now: 10000 + i,
      });
    }
    const dump = store._dump();
    assert.ok(Object.keys(dump.maps).length <= MAX_MAP_RECORDS);
    assert.equal(dump.maps[String(mapId)], undefined, 'oldest map should be pruned');
    assert.equal(dump.maps['900000'], undefined, 'oldest of the new maps should be pruned');
    assert.ok(dump.maps[String(900000 + MAX_MAP_RECORDS + 7)], 'newest map should be kept');
  });

  h.test('存储：localStorage 抛错时降级可玩地保存内存记录', () => {
    const bad = {
      getItem() { throw new Error('blocked'); },
      setItem() { throw new Error('quota'); },
      removeItem() { throw new Error('blocked'); },
    };
    const store = createStore(bad);
    assert.deepEqual(store.getSettings(), defaultSettings());
    const s = store.setSetting('type', 1);
    assert.equal(s.type, 1);
    const res = store.recordRun({
      mapId: 7,
      result: { score: 42, distance: 22, germinated: true, material: 'loam', x: 32, typeId: 0, airflows: [], airflowCount: 0, duration: 3, reason: 'landed', ticks: 300 },
      trace: [[1, 2]],
      articleId: 0,
      now: 1,
    });
    assert.equal(res.persisted, false);
    assert.equal(res.record.best, 42);
    assert.equal(store.getMapRecord(7).best, 42);
    assert.equal(store.getTheme(), null);
    assert.equal(store.setTheme('dark'), false);
  });

  h.test('存储：主题键 helo-theme 与共享写入、损坏 JSON 容错', () => {
    const mem = createMemoryStorage();
    const store = createStore(mem);
    assert.equal(store.getTheme(), null);
    assert.equal(store.setTheme('dark'), true);
    assert.equal(mem.getItem(THEME_STORAGE_KEY), 'dark');
    assert.equal(store.getTheme(), 'dark');
    assert.equal(store.setTheme('blue'), false);
    assert.equal(store.setTheme('light'), true);
    assert.equal(mem.getItem(THEME_STORAGE_KEY), 'light');
    // 兼容 JSON 字符串形式的主题值
    mem.setItem(THEME_STORAGE_KEY, '"dark"');
    assert.equal(store.getTheme(), 'dark');
    mem.setItem(THEME_STORAGE_KEY, 'dark');
    assert.equal(store.getTheme(), 'dark');
    // 损坏数据
    const broken = createMemoryStorage({ [GAME_STORAGE_KEY]: '{not json', [THEME_STORAGE_KEY]: 'purple' });
    const store2 = createStore(broken);
    assert.deepEqual(store2.getSettings(), defaultSettings());
    assert.equal(store2.getTheme(), null);
    assert.ok(store2.getMapRecord(1).gardens.length === 0);
  });

  h.test('常量：结束动画、上限与默认设置合理', () => {
    assert.equal(SEED_TYPES.length, 3);
    assert.equal(END_SECONDS_OK(), true);
    assert.ok(MAX_TRACE_POINTS >= 60 && MAX_TRACE_POINTS <= 400);
    assert.ok(MAX_GARDEN >= 10);
    assert.ok(MAX_MAP_RECORDS >= 8);
    assert.equal(SEED_TYPES[0].name, '轻');
    assert.equal(SEED_TYPES[1].name, '长喙');
    assert.equal(SEED_TYPES[2].name, '耐湿');
    assert.ok(SEED_TYPES[2].wetOpen < SEED_TYPES[0].wetOpen);
    assert.ok(GRAVITY > 9 && GRAVITY < 10);
  });
}

function END_SECONDS_OK() {
  return ENDING_SECONDS > ENDING_SECONDS_REDUCED && ENDING_SECONDS_REDUCED > 0;
}
