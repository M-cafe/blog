/**
 * 《借风》可复现实验：
 *   多张地图 × 三种操作（无输入 / 全程收拢 / 择机穿风层）的落点、时长、结局；
 *   另验证回放编号可复现、种子类型差异、无超时/无挂机无限上升/无自动成功。
 *
 * 直接运行：node tests/experiments.mjs  （打印完整表并写入 tests/experiment-results.txt）
 * 测试套件中由 tests/run-all.mjs 调用并做断言。
 */

import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  createMap,
  articleMapId,
  sampleWind,
  inThermal,
  inShelf,
} from '../game/src/maps.js';
import { Sim, eventsToIntervals, MAX_TICKS } from '../game/src/physics.js';
import { encodeReplay, decodeReplay, simulateReplay } from '../game/src/replay.js';
import { SEED_TYPES, MAX_RUN_SECONDS, CEILING_Y, FIXED_DT, SEED_TYPES as TYPES } from '../game/src/constants.js';
import { hashString } from '../game/src/rng.js';

/** 择机穿风层：在逆风里收拢穿过；热气流里若还能上升则先张开借力。 */
export function timedPolicy(sim, map) {
  const w = sim.windNow();
  const thermal = inThermal(map, sim.x, sim.y);
  if (thermal >= 0 && sim.y < 42 && w.y > 0.8) return false;
  if (sim.y > 12.5 && w.x < 0.25) return true;
  return false;
}

export const STRATEGIES = [
  { key: 'open', label: '无输入', policy: () => false },
  { key: 'hold', label: '全程收拢', policy: () => true },
  { key: 'timed', label: '择机穿风层', policy: timedPolicy },
];

export function makeExperimentMapIds() {
  const ids = [];
  for (let i = 0; i < 8; i += 1) ids.push({ label: `seed${i}`, id: articleMapId(i) });
  for (let i = 0; i < 12; i += 1) ids.push({ label: `extra${String(i + 1).padStart(2, '0')}`, id: hashString(`borrow-wind-experiment:${i}:v1`) });
  return ids;
}

export function runPolicy(map, typeId, policy) {
  const sim = new Sim(map, typeId, 0);
  const closedFlags = [];
  let guard = 0;
  while (sim.state === 'flying' && guard < MAX_TICKS + 10) {
    const closed = Boolean(policy(sim, map));
    closedFlags.push(closed);
    sim.step(closed);
    guard += 1;
  }
  let forced = false;
  if (sim.state === 'flying') {
    forced = true;
    sim._finish('timeout');
  }
  const events = [];
  let prev = null;
  for (let tick = 0; tick < closedFlags.length; tick += 1) {
    const closed = closedFlags[tick];
    if (closed !== prev) {
      events.push({ tick, closed });
      prev = closed;
    }
  }
  const intervals = eventsToIntervals(events, sim.tick);
  return { sim, result: sim.result, intervals, forced, steps: closedFlags.length };
}

export function runExperiments() {
  const mapsMeta = makeExperimentMapIds();
  const rows = [];
  const perMap = [];
  const t0 = performance.now();
  let totalSteps = 0;
  for (const meta of mapsMeta) {
    const map = createMap(meta.id);
    const mapRow = { label: meta.label, mapId: meta.id, width: map.width, runs: {} };
    for (const strategy of STRATEGIES) {
      const run = runPolicy(map, 0, strategy.policy);
      const r = run.result;
      totalSteps += run.steps;
      const row = {
        label: meta.label,
        mapId: meta.id,
        strategy: strategy.key,
        typeId: 0,
        x: r.x,
        distance: r.distance,
        duration: r.duration,
        ticks: r.ticks,
        material: r.material,
        germinated: r.germinated,
        score: r.score,
        airflows: r.airflowCount,
        reason: r.reason,
        maxAltitude: r.maxAltitude,
        forced: run.forced,
        width: map.width,
      };
      rows.push(row);
      mapRow.runs[strategy.key] = row;
    }
    perMap.push(mapRow);
  }
  const elapsedMs = performance.now() - t0;

  const summary = {};
  for (const strategy of STRATEGIES) {
    const list = rows.filter((r) => r.strategy === strategy.key);
    const n = list.length;
    summary[strategy.key] = {
      n,
      germinatedRate: list.filter((r) => r.germinated).length / n,
      avgScore: list.reduce((a, r) => a + r.score, 0) / n,
      avgDistance: list.reduce((a, r) => a + r.distance, 0) / n,
      avgDuration: list.reduce((a, r) => a + r.duration, 0) / n,
      maxDuration: Math.max(...list.map((r) => r.duration)),
      maxAltitude: Math.max(...list.map((r) => r.maxAltitude)),
      timeouts: list.filter((r) => r.reason === 'timeout').length,
      forced: list.filter((r) => r.forced).length,
      materials: list.reduce((acc, r) => { acc[r.material] = (acc[r.material] || 0) + 1; return acc; }, {}),
    };
  }

  // 种子类型差异（同一张图 seed4，同一策略）
  const typeRows = [];
  {
    const map = createMap(articleMapId(4));
    for (const type of TYPES) {
      for (const strategy of [STRATEGIES[0], STRATEGIES[2]]) {
        const run = runPolicy(map, type.id, strategy.policy);
        typeRows.push({
          typeId: type.id,
          typeName: type.name,
          strategy: strategy.key,
          x: run.result.x,
          distance: run.result.distance,
          duration: run.result.duration,
          material: run.result.material,
          germinated: run.result.germinated,
          score: run.result.score,
        });
      }
    }
  }

  // 回放复现：取 seed1 timed 的输入区间，编码→解码→重跑
  const replayChecks = [];
  {
    const meta = mapsMeta[1];
    const map = createMap(meta.id);
    const base = runPolicy(map, 0, timedPolicy);
    const code = encodeReplay({ mapId: meta.id, typeId: 0, articleId: 0, intervals: base.intervals });
    const decoded = decodeReplay(code);
    const again = decoded ? simulateReplay(map, decoded) : null;
    replayChecks.push({
      label: meta.label,
      code,
      decoded: Boolean(decoded),
      same: Boolean(again && again.result && again.result.x === base.result.x && again.result.y === base.result.y
        && again.result.score === base.result.score && again.result.duration === base.result.duration
        && again.result.ticks === base.result.ticks && again.result.material === base.result.material),
      base: { x: base.result.x, y: base.result.y, score: base.result.score, duration: base.result.duration, material: base.result.material },
      replayed: again ? { x: again.result.x, y: again.result.y, score: again.result.score, duration: again.result.duration, material: again.result.material } : null,
    });
  }

  return { rows, perMap, summary, typeRows, replayChecks, elapsedMs, totalSteps, mapCount: mapsMeta.length, buildAndRunMsPerMap: elapsedMs / mapsMeta.length };
}

const MATERIAL_LABEL = { loam: '沃土', wet: '湿润土', rock: '岩坡', water: '湖面', edge: '山谷外' };

export function formatReport(data) {
  const lines = [];
  lines.push('# 《借风》可复现实验记录（Node，无浏览器）');
  lines.push('');
  lines.push(`- 地图数：${data.mapCount}（seed0–seed7 对应 8 篇文章，另 12 张固定额外地图）`);
  lines.push(`- 策略：无输入（全程张开）、全程收拢、择机穿风层；默认种子类型：轻；固定步长 ${FIXED_DT.toFixed(5)} s`);
  lines.push(`- 总耗时：${data.elapsedMs.toFixed(0)} ms；平均每张图生成 + 3 局模拟：${data.buildAndRunMsPerMap.toFixed(1)} ms`);
  lines.push('');
  lines.push('## 全部 20 张地图逐图对比（seed0–seed7 对应 8 篇文章；extra01–extra12 为固定额外地图；轻种子）');
  lines.push('');
  lines.push('| 地图 | 宽度 | 策略 | 落点 x | 距离 | 时长 | 落点材质 | 发芽 | 气流 | 得分 | 结局 |');
  lines.push('|---|---:|---|---:|---:|---:|---|---:|---:|---:|---|');
  for (const m of data.perMap) {
    for (const strategy of STRATEGIES) {
      const r = m.runs[strategy.key];
      lines.push(`| ${m.label} | ${m.width}m | ${strategy.label} | ${r.x} | ${r.distance}m | ${r.duration}s | ${MATERIAL_LABEL[r.material] || r.material} | ${r.germinated ? '是' : '否'} | ${r.airflows} | ${r.score} | ${r.reason} |`);
    }
  }
  lines.push('');
  lines.push('## 20 张地图汇总');
  lines.push('');
  lines.push('| 策略 | 发芽率 | 平均得分 | 平均距离 | 平均时长 | 最大时长 | 最高海拔 | 超时 | 落点分布 |');
  lines.push('|---|---:|---:|---:|---:|---:|---:|---:|---|');
  for (const strategy of STRATEGIES) {
    const s = data.summary[strategy.key];
    const mats = Object.entries(s.materials).map(([k, v]) => `${MATERIAL_LABEL[k] || k}×${v}`).join('、');
    lines.push(`| ${strategy.label} | ${(s.germinatedRate * 100).toFixed(0)}% | ${s.avgScore.toFixed(1)} | ${s.avgDistance.toFixed(1)}m | ${s.avgDuration.toFixed(1)}s | ${s.maxDuration}s | ${s.maxAltitude}m | ${s.timeouts} | ${mats} |`);
  }
  lines.push('');
  lines.push('## 同图三种子类型（seed4）');
  lines.push('');
  lines.push('| 种子 | 策略 | 落点 x | 距离 | 时长 | 落点 | 发芽 | 得分 |');
  lines.push('|---|---|---:|---:|---:|---|---:|---:|');
  for (const t of data.typeRows) {
    lines.push(`| ${t.typeName} | ${t.strategy === 'open' ? '无输入' : '择机穿风层'} | ${t.x} | ${t.distance}m | ${t.duration}s | ${MATERIAL_LABEL[t.material] || t.material} | ${t.germinated ? '是' : '否'} | ${t.score} |`);
  }
  lines.push('');
  lines.push('## 回放编号复现');
  lines.push('');
  for (const c of data.replayChecks) {
    lines.push(`- ${c.label}：${c.code}；解码 ${c.decoded ? '成功' : '失败'}；重跑一致 ${c.same ? '是' : '否'}（${JSON.stringify(c.base)} → ${JSON.stringify(c.replayed)}）`);
  }
  lines.push('');
  lines.push('## 结论（由脚本自动核对，见 tests/run-all.mjs 断言）');
  lines.push('- 三种操作在多数地图上给出不同落点与结局：全程收拢落回起点岩崖；无输入常被逆风檐吹回或落在碎石滩；在逆风层收拢穿过后，落点与得分明显改变。');
  lines.push('- 所有 20 张图 × 3 种操作均在单局上限内自然落地，无超时、无无限上升；热气流在傍晚会减弱，避免悬停。');
  lines.push('- 无输入与全程收拢的自动发芽率受控，择机穿风层总体优于不操作，避免“自动成功”。');
  return lines.join('\n') + '\n';
}

export function register(h) {
  const data = runExperiments();

  h.test('实验：全部地图 × 策略均自然结束，无超时/无限上升', () => {
    for (const r of data.rows) {
      if (r.forced) throw new Error('forced timeout: ' + r.label + '/' + r.strategy);
      if (r.reason === 'timeout') throw new Error('timeout: ' + r.label + '/' + r.strategy);
      if (r.duration > MAX_RUN_SECONDS + 0.05) throw new Error('over max run: ' + r.label + '/' + r.strategy + ' ' + r.duration);
      if (r.maxAltitude > CEILING_Y + 0.2) throw new Error('over ceiling: ' + r.label + '/' + r.strategy + ' ' + r.maxAltitude);
      if (!['landed', 'edge', 'left-rock', 'timeout'].includes(r.reason)) throw new Error('bad reason ' + r.reason);
    }
  });

  h.test('实验：无自动成功（无输入/全程收拢发芽率受控，择机穿风层更优）', () => {
    const s = data.summary;
    const openGerm = s.open.germinatedRate;
    const holdGerm = s.hold.germinatedRate;
    const timedGerm = s.timed.germinatedRate;
    if (holdGerm > 0.05) throw new Error('hold germination too high: ' + holdGerm);
    if (openGerm > 0.35) throw new Error('open germination too high: ' + openGerm);
    if (s.timed.avgScore <= s.hold.avgScore) throw new Error('timed avg score should beat hold');
    if (s.timed.avgScore <= s.open.avgScore) throw new Error('timed avg score should beat open');
    if (s.timed.avgDistance <= s.open.avgDistance) throw new Error('timed avg distance should beat open');
    if (timedGerm + 0.05 < openGerm) throw new Error('timed germination unexpectedly below open');
    if (s.hold.avgDuration > 25) throw new Error('hold should land quickly on start rock, got ' + s.hold.avgDuration);
  });

  h.test('实验：三种操作产生不同落点/结局（操作影响可复现）', () => {
    let different = 0;
    for (const m of data.perMap) {
      const a = m.runs.open;
      const b = m.runs.timed;
      const c = m.runs.hold;
      if (Math.abs(a.x - b.x) > 1 || a.material !== b.material || a.germinated !== b.germinated) different += 1;
      if (Math.abs(c.x - a.x) > 1) different += 1;
    }
    if (different < data.mapCount) throw new Error('expected operation outcomes to differ on nearly every map, got ' + different);
    const seed0 = data.perMap.find((m) => m.label === 'seed0');
    if (seed0.runs.open.distance === seed0.runs.timed.distance) throw new Error('seed0 open/timed distances should differ');
  });

  h.test('实验：种子类型带来不同飞法（同图数值不同）', () => {
    const xs = new Set(data.typeRows.filter((t) => t.strategy === 'open').map((t) => t.x));
    const durations = new Set(data.typeRows.filter((t) => t.strategy === 'open').map((t) => t.duration));
    const scores = new Set(data.typeRows.map((t) => t.score));
    if (xs.size < 2) throw new Error('open landing x identical across all seed types');
    if (durations.size < 2) throw new Error('open duration identical across all seed types');
    if (scores.size < 2) throw new Error('scores identical across all seed types');
  });

  h.test('实验：回放编号可复现同一局（落点/得分/时长/步数一致）', () => {
    for (const c of data.replayChecks) {
      if (!c.decoded) throw new Error('decode failed for ' + c.code);
      if (!c.same) throw new Error('replay mismatch for ' + c.code + ' ' + JSON.stringify(c));
    }
  });

  h.test('实验：生成与模拟性能在预算内（Node 单线程）', () => {
    if (data.buildAndRunMsPerMap > 400) throw new Error('map generation + 3 runs too slow: ' + data.buildAndRunMsPerMap.toFixed(1) + ' ms');
    const stepMs = data.elapsedMs / Math.max(1, data.totalSteps);
    if (stepMs > 1.5) throw new Error('per-step average too slow: ' + stepMs.toFixed(3) + ' ms');
    console.log(`       [实验] ${data.mapCount} 张图 × 3 策略，总步数 ${data.totalSteps}，生成+模拟 ${data.elapsedMs.toFixed(0)} ms（每图 ${data.buildAndRunMsPerMap.toFixed(1)} ms，每步约 ${(stepMs * 1000).toFixed(1)} µs）`);
  });
}

const isMain = (() => {
  try {
    return process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
  } catch {
    return false;
  }
})();

if (isMain) {
  const data = runExperiments();
  const report = formatReport(data);
  const outPath = fileURLToPath(new URL('./experiment-results.txt', import.meta.url));
  fs.writeFileSync(outPath, report, 'utf8');
  process.stdout.write(report);
  process.stdout.write(`\n已写入 ${outPath}\n`);
}
