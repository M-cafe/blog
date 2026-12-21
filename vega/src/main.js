/**
 * 《借风》游戏入口：状态机、输入、固定步长循环、界面与本地记录。
 * 所有资源均在游戏目录内；没有网络请求、没有第三方库。
 */

import {
  FIXED_DT,
  MAX_FRAME_DT,
  MAX_STEPS_PER_FRAME,
  SEED_TYPES,
  MATERIAL_NAMES,
  ENDING_SECONDS,
  ENDING_SECONDS_REDUCED,
  MAX_TRACE_POINTS,
  THEME_STORAGE_KEY,
} from './constants.js';
import { clamp } from './rng.js';
import { ARTICLES, getArticle, defaultArticleId, SHAPE_NAMES } from './articles.js';
import {
  createMap,
  dailyMapId,
  articleMapId,
  randomMapId,
  mapCode,
  sampleWind,
  surfaceAt,
  materialAt,
  inThermal,
  inCloud,
  inShelf,
  skyPhase,
} from './maps.js';
import { Sim, eventsToIntervals, isClosedAt } from './physics.js';
import { encodeReplay, decodeReplay, stripCode } from './replay.js';
import { createStore } from './storage.js';
import { Renderer } from './render.js';
import { AudioEngine } from './audio.js';
import { fromBase36 } from './rng.js';
import { describeAirflows } from './physics.js';

const $ = (id) => document.getElementById(id);
const round1 = (v) => Math.round(v * 10) / 10;
const round2 = (v) => Math.round(v * 100) / 100;
const READY_HINT = '按住，收起冠毛，穿过逆风。松开，让风托住你。';

const els = {
  canvas: $('scene'),
  specimen: $('specimen'),
  btnHelp: $('btn-help'),
  btnSound: $('btn-sound'),
  btnTheme: $('btn-theme'),
  btnPause: $('btn-pause'),
  hint: $('hint'),
  hintKeys: $('hint-keys'),
  typebar: $('typebar'),
  badge: $('replay-badge'),
  panelPause: $('panel-pause'),
  panelHelp: $('panel-help'),
  panelResult: $('panel-result'),
  btnResume: $('btn-resume'),
  btnRestart: $('btn-restart'),
  btnNewmap: $('btn-newmap'),
  btnDaily: $('btn-daily'),
  btnLoadcode: $('btn-loadcode'),
  btnHelpFromPause: $('btn-help-from-pause'),
  chkSound: $('chk-sound'),
  rngVolume: $('rng-volume'),
  chkReduce: $('chk-reduce'),
  soundNote: $('sound-note'),
  btnHelpClose: $('btn-help-close'),
  resultTitle: $('result-title'),
  resultSub: $('result-sub'),
  resultDistance: $('result-distance'),
  resultMaterial: $('result-material'),
  resultAir: $('result-air'),
  resultScore: $('result-score'),
  resultCompare: $('result-compare'),
  resultPersist: $('result-persist'),
  resultCode: $('result-code'),
  btnAgain: $('btn-again'),
  btnResultReplay: $('btn-result-replay'),
  btnResultNew: $('btn-result-new'),
  btnResultDaily: $('btn-result-daily'),
  btnCopy: $('btn-copy'),
  linkArticle: $('link-article'),
  panelFoot: null,
};

if (!els.canvas || !els.panelPause) {
  throw new Error('借风：界面元素缺失');
}

const app = {
  store: null,
  settings: null,
  theme: 'light',
  darkMix: 0,
  reduced: false,
  sysReduced: false,
  audio: null,
  renderer: null,
  map: null,
  mapId: 0,
  articleId: 0,
  article: ARTICLES[0],
  typeId: 0,
  source: 'daily',
  sim: null,
  phase: 'ready',
  paused: false,
  overlay: null,
  helpOpen: false,
  helpReturn: null,
  pausedByHelp: false,
  endingProgress: 0,
  result: null,
  resultCode: '',
  resultIntervals: null,
  record: { best: null, bestDistance: null, last: null, trace: [], gardens: [] },
  recordBefore: null,
  recordAfter: null,
  persistOk: true,
  runAt: 0,
  trace: [],
  replay: null,
  replayCode: null,
  input: { pointerId: null, pointerActive: false, keys: new Set() },
  recordedEvents: [],
  lastRecordedClosed: null,
  accumulator: 0,
  lastTs: 0,
  clock: 0,
  hintAccum: 0,
  lastHint: '',
  copyTimer: 0,
  takeoffTimer: 0,
  lastSkyState: '',
  perfAcc: 0,
  perfN: 0,
  tmpWind: { x: 0, y: 0 },
};

/* ------------------------------ 主题 ------------------------------ */

function applyTheme(theme) {
  const next = theme === 'dark' ? 'dark' : 'light';
  app.theme = next;
  document.documentElement.dataset.theme = next;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', next === 'dark' ? '#111C27' : '#E9EDEA');
  if (els.btnTheme) {
    els.btnTheme.setAttribute('aria-label', next === 'dark' ? '当前为夜色，点击切到浅色（同步博客主题）' : '当前为浅色，点击切到夜色（同步博客主题）');
  }
}

function toggleTheme() {
  const next = app.theme === 'dark' ? 'light' : 'dark';
  applyTheme(next);
  app.store.setTheme(next);
}

/* ------------------------------ 声音 ------------------------------ */

function resolveReduced(settings) {
  if (settings.reduceMotion === true) return true;
  if (settings.reduceMotion === false) return false;
  return app.sysReduced;
}

function syncSoundUI() {
  const supported = app.audio.supported;
  const on = !app.settings.muted && supported;
  els.btnSound.disabled = !supported;
  els.btnSound.textContent = supported ? (on ? '声音：开' : '声音：关') : '声音：不可用';
  els.btnSound.setAttribute('aria-pressed', String(on));
  els.chkSound.checked = on;
  els.chkSound.disabled = !supported;
  els.rngVolume.disabled = !supported;
  els.rngVolume.value = String(Math.round((app.settings.volume ?? 0.6) * 100));
  els.soundNote.textContent = supported
    ? '风声随相对风速变化；挂到电线时有拨弦声。所有声音都由浏览器实时合成，不加载音频文件。'
    : '当前浏览器不支持 Web Audio，本局将保持静音。';
}

function setSoundOn(on) {
  if (!app.audio.supported) return;
  app.settings = app.store.setSetting('muted', !on);
  app.audio.setEnabled(on);
  if (on) {
    app.audio.setVolume(app.settings.volume);
    app.audio.resume();
  }
  syncSoundUI();
}

function ensureAudioOnGesture() {
  if (!app.audio || !app.audio.supported) return;
  if (!app.settings.muted && !app.audio.enabled) {
    app.audio.setEnabled(true);
    app.audio.setVolume(app.settings.volume);
  }
}

function syncReduceUI() {
  els.chkReduce.checked = app.reduced;
  if (document.documentElement && document.documentElement.classList) {
    document.documentElement.classList.toggle('reduce-motion', Boolean(app.reduced));
  }
}

/* ------------------------------ 输入 ------------------------------ */

function clearInputState() {
  app.input.pointerId = null;
  app.input.pointerActive = false;
  app.input.keys.clear();
}

function inputIsClosed() {
  return app.input.pointerActive || app.input.keys.size > 0;
}

function isInteractiveTarget(target) {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest('button, a[href], input, select, textarea, summary, [role="button"], [contenteditable="true"]'));
}

function isTypingTarget(target) {
  if (!(target instanceof Element)) return false;
  if (target.isContentEditable) return true;
  return Boolean(target.closest('input, textarea, select, [contenteditable="true"]'));
}

function normalizeHoldKey(event) {
  if (event.code === 'Space' || event.key === ' ' || event.key === 'Spacebar') return 'Space';
  if (event.code === 'ArrowDown' || event.key === 'ArrowDown') return 'ArrowDown';
  return null;
}

/* ------------------------------ 界面辅助 ------------------------------ */

function overlayElement() {
  if (app.overlay === 'pause') return els.panelPause;
  if (app.overlay === 'help') return els.panelHelp;
  if (app.overlay === 'result') return els.panelResult;
  return null;
}

function getFocusables(root) {
  if (!root) return [];
  return Array.from(root.querySelectorAll('button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])'))
    .filter((node) => !node.disabled && node.getClientRects().length > 0);
}

function clearAutoFocus() {
  const marked = document.querySelectorAll('.is-auto-focus');
  for (let i = 0; i < marked.length; i += 1) marked[i].classList.remove('is-auto-focus');
}

function focusFirst(root) {
  const list = getFocusables(root);
  if (list.length) {
    clearAutoFocus();
    const target = list[0];
    try { target.focus({ preventScroll: true }); } catch { target.focus(); }
    target.classList.add('is-auto-focus');
  }
}

function focusCanvas() {
  try { els.canvas.focus({ preventScroll: true }); } catch { /* ignore */ }
}

function closeAllPanels() {
  els.panelPause.hidden = true;
  els.panelHelp.hidden = true;
  els.panelResult.hidden = true;
  app.overlay = null;
  app.helpOpen = false;
  app.helpReturn = null;
  app.pausedByHelp = false;
}

function setPhase(phase) {
  app.phase = phase;
  document.body.dataset.phase = phase;
}

function updateSpecimenUI() {
  const art = app.article;
  const num = String(art.id + 1).padStart(2, '0');
  let tag;
  if (app.replay) tag = '回放';
  else if (app.source === 'daily') tag = '今日';
  else if (app.source === 'article') tag = '文章 ' + num;
  else tag = '图 ' + mapCode(app.mapId);
  els.specimen.textContent = `${tag} · 标本 ${num} · ${art.title}`;
  els.specimen.title = `${art.category} · ${SHAPE_NAMES[art.shape] || ''} · 地图 ${mapCode(app.mapId)} · 外形不改数值`;
}

function updateTypeUI() {
  const activeType = app.replay ? app.sim.typeId : app.typeId;
  els.typebar.querySelectorAll('[data-type]').forEach((btn) => {
    btn.setAttribute('aria-checked', String(Number(btn.dataset.type) === activeType));
    btn.disabled = Boolean(app.replay);
  });
}

function updatePauseUI() {
  els.btnPause.disabled = app.phase !== 'flying';
  els.btnPause.textContent = app.paused ? '继续' : '暂停';
}

function updateHint(force = false) {
  let text = '';
  if (app.phase === 'ready') {
    // 首屏只留一句题字；种子的特点写在种子旁的名字与说明里
    text = READY_HINT;
  } else if (app.phase === 'flying') {
    text = flightHint();
  } else if (app.phase === 'ending') {
    text = app.result && app.result.germinated ? '落地了，季节在快进…' : '落地了…';
  }
  if (force || text !== app.lastHint) {
    app.lastHint = text;
    els.hint.textContent = text;
  }
  els.hint.hidden = !text || app.phase === 'ending' || app.phase === 'result';
  if (els.hintKeys) els.hintKeys.hidden = true;
  els.typebar.hidden = app.phase !== 'ready' || Boolean(app.replay) || Boolean(app.overlay);
  document.body.classList.toggle('has-overlay', Boolean(app.overlay));
  document.body.dataset.overlay = app.overlay || '';
}

function flightHint() {
  const sim = app.sim;
  const map = app.map;
  const w = sampleWind(map, sim.x, sim.y, sim.time, app.tmpWind);
  const parts = [];
  if (sim.wireIndex >= 0) {
    parts.push('停在电线上：按住收拢落下去');
    return parts.join(' · ');
  }
  const cloud = inCloud(map, sim.x, sim.y);
  const thermal = inThermal(map, sim.x, sim.y);
  const shelf = inShelf(map, sim.x, sim.y);
  if (cloud >= 0) {
    parts.push(`云中：上升、冠毛沾湿 ${Math.round(sim.wetness * 100)}%`);
  } else if (thermal >= 0) {
    parts.push(`热气流：上升 ${w.y.toFixed(1)} m/s，张开借力`);
  } else if (shelf < 0) {
    parts.push(`逆风檐：${Math.abs(w.x).toFixed(1)} m/s，按住收拢穿过去`);
  } else if (sim.y < 13.5) {
    parts.push(`低空顺风：${w.x.toFixed(1)} m/s`);
  } else if (sim.y < 34) {
    parts.push(w.x < 0 ? `中层逆风：${Math.abs(w.x).toFixed(1)} m/s，按住穿过去` : `中层顺风：${w.x.toFixed(1)} m/s`);
  } else {
    parts.push(`高空顺风：${w.x.toFixed(1)} m/s`);
  }
  if (cloud < 0 && sim.wetness > 0.08) parts.push(`晾干中 ${Math.round(sim.wetness * 100)}%`);
  const above = sim.y - surfaceAt(map, sim.x);
  if (above < 5.5) {
    const m = materialAt(map, sim.x);
    let effect = '';
    if (m === 'loam') effect = '会发芽';
    else if (m === 'wet') effect = sim.typeId === 2 ? '耐湿会发芽' : '难发芽';
    else effect = '不发芽';
    parts.push(`下方：${MATERIAL_NAMES[m]}（${effect}）`);
  }
  return parts.join(' · ');
}

/* ------------------------------ 面板与焦点 ------------------------------ */

function pauseGame() {
  if (app.phase !== 'flying' || app.paused) return;
  app.paused = true;
  clearInputState();
  app.audio.pause();
  app.overlay = 'pause';
  els.panelPause.hidden = false;
  updatePauseUI();
  updateHint(true);
  focusFirst(els.panelPause);
}

function resumeGame() {
  if (app.overlay === 'pause') {
    els.panelPause.hidden = true;
    app.overlay = null;
  }
  app.paused = false;
  app.pausedByHelp = false;
  app.accumulator = 0;
  app.lastTs = performance.now();
  app.audio.resume();
  updatePauseUI();
  updateHint(true);
  focusCanvas();
}

function togglePause() {
  if (app.helpOpen) return;
  if (app.phase !== 'flying') return;
  if (app.paused) resumeGame();
  else pauseGame();
}

function openHelp(fromPause = false) {
  if (app.helpOpen) return;
  app.helpReturn = fromPause && app.overlay === 'pause' ? 'pause' : null;
  if (app.overlay === 'pause') {
    els.panelPause.hidden = true;
  } else if (app.phase === 'flying' && !app.paused) {
    app.paused = true;
    clearInputState();
    app.audio.pause();
    app.pausedByHelp = true;
    updatePauseUI();
  }
  app.helpOpen = true;
  app.overlay = 'help';
  els.panelHelp.hidden = false;
  updateHint(true);
  focusFirst(els.panelHelp);
}

function closeHelp() {
  if (!app.helpOpen) return;
  app.helpOpen = false;
  els.panelHelp.hidden = true;
  if (app.helpReturn === 'pause') {
    app.helpReturn = null;
    app.overlay = 'pause';
    els.panelPause.hidden = false;
    updateHint(true);
    focusFirst(els.panelPause);
    return;
  }
  app.helpReturn = null;
  if (app.pausedByHelp) {
    app.pausedByHelp = false;
    app.overlay = null;
    app.paused = false;
    app.accumulator = 0;
    app.lastTs = performance.now();
    app.audio.resume();
    updatePauseUI();
    updateHint(true);
    focusCanvas();
    return;
  }
  if (app.overlay === 'help') app.overlay = null;
  updateHint(true);
  focusCanvas();
}

function trapTab(event) {
  const panel = overlayElement();
  if (!panel) return;
  const list = getFocusables(panel);
  if (!list.length) {
    event.preventDefault();
    return;
  }
  const first = list[0];
  const last = list[list.length - 1];
  const active = document.activeElement;
  if (!panel.contains(active)) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
    return;
  }
  if (event.shiftKey && active === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus();
  }
}

/* ------------------------------ 运行装载 ------------------------------ */

function syncUrlFor(source) {
  if (typeof history === 'undefined' || !history.replaceState) return;
  const path = location.pathname;
  if (source === 'daily') {
    history.replaceState(null, '', path);
    return;
  }
  const sp = new URLSearchParams();
  if (source === 'article') {
    sp.set('seed', String(app.articleId));
  } else {
    sp.set('map', mapCode(app.mapId));
    sp.set('seed', String(app.articleId));
  }
  history.replaceState(null, '', path + '?' + sp.toString());
}

function parseLocation() {
  const sp = new URLSearchParams(location.search);
  const replayRaw = sp.get('replay');
  if (replayRaw) {
    const decoded = decodeReplay(replayRaw);
    if (decoded) {
      return {
        mode: 'replay',
        replay: decoded,
        replayCode: stripCode(replayRaw),
        mapId: decoded.mapId,
        typeId: decoded.typeId,
        articleId: decoded.articleId,
        source: 'replay',
      };
    }
  }
  const seedRaw = sp.get('seed');
  let articleId = null;
  if (seedRaw !== null && /^[0-7]$/.test(seedRaw)) articleId = Number(seedRaw);
  const mapRaw = sp.get('map');
  let mapId = null;
  let source = 'daily';
  if (mapRaw) {
    const parsed = fromBase36(mapRaw);
    if (parsed !== null) {
      mapId = parsed;
      source = 'map';
    }
  }
  if (mapId === null && articleId !== null) {
    mapId = articleMapId(articleId);
    source = 'article';
  }
  if (mapId === null) {
    mapId = dailyMapId();
    source = 'daily';
  }
  if (articleId === null) articleId = defaultArticleId(mapId);
  return { mode: 'normal', replay: null, replayCode: null, mapId, typeId: null, articleId, source };
}

function loadRun({ mapId, articleId, typeId, source = 'daily', replay = null, replayCode = null, syncUrl = true }) {
  closeAllPanels();
  app.paused = false;
  app.helpOpen = false;
  app.helpReturn = null;
  app.pausedByHelp = false;
  clearInputState();

  app.mapId = mapId >>> 0;
  app.map = createMap(app.mapId);
  app.articleId = clamp(Number.isInteger(articleId) ? articleId : 0, 0, ARTICLES.length - 1);
  app.article = getArticle(app.articleId) || ARTICLES[0];
  app.typeId = clamp(Number.isInteger(typeId) ? typeId : 0, 0, SEED_TYPES.length - 1);
  app.source = source === 'replay' ? 'map' : source;
  app.sim = new Sim(app.map, app.typeId, app.articleId);
  app.record = app.store.getMapRecord(app.mapId);
  app.replay = replay ? { mapId: replay.mapId, typeId: replay.typeId, articleId: replay.articleId, intervals: replay.intervals || [] } : null;
  app.replayCode = replayCode || null;
  app.result = null;
  app.resultCode = '';
  app.resultIntervals = null;
  app.endingProgress = 0;
  app.recordBefore = null;
  app.recordAfter = null;
  app.persistOk = true;
  app.runAt = 0;
  app.recordedEvents = [];
  app.lastRecordedClosed = null;
  app.accumulator = 0;
  app.clock = 0;
  app.hintAccum = 0;
  app.lastHint = '';
  app.trace = [];
  app.perfAcc = 0;
  app.perfN = 0;

  app.renderer.setMap(app.map);
  document.body.classList.toggle('is-replay', Boolean(app.replay));
  els.badge.hidden = !app.replay;
  setPhase('ready');
  updateSpecimenUI();
  updateTypeUI();
  updatePauseUI();
  updateHint(true);
  app.renderer.snapCamera({ map: app.map, sim: app.sim, phase: 'ready', result: null });
  if (syncUrl && !app.replay) syncUrlFor(app.source);

  if (app.replay) {
    setPhase('flying');
    app.lastTs = performance.now();
    app.trace = [[round1(app.sim.x), round1(app.sim.y)]];
    updateHint(true);
    updatePauseUI();
  } else {
    focusCanvas();
  }
  // 若之前开启声音，保持设置不变，但需要新一次手势再恢复上下文
  syncSoundUI();
}

function initialLoad() {
  const spec = parseLocation();
  const typeId = spec.typeId !== null ? spec.typeId : app.settings.type;
  loadRun({
    mapId: spec.mapId,
    articleId: spec.articleId,
    typeId,
    source: spec.source,
    replay: spec.replay,
    replayCode: spec.replayCode,
    syncUrl: spec.mode !== 'replay',
  });
  if (spec.mode === 'replay' && history.replaceState) {
    history.replaceState(null, '', location.pathname + '?replay=' + encodeURIComponent(spec.replayCode));
  }
}

function restartRun() {
  loadRun({
    mapId: app.mapId,
    articleId: app.articleId,
    typeId: app.typeId,
    source: app.source,
    replay: null,
    syncUrl: true,
  });
}

function newMap() {
  let id = app.mapId;
  for (let i = 0; i < 8 && id === app.mapId; i += 1) id = randomMapId();
  if (id === app.mapId) id = (app.mapId + 1) >>> 0;
  loadRun({ mapId: id, articleId: app.articleId, typeId: app.typeId, source: 'map', replay: null, syncUrl: true });
}

function dailyMap() {
  const id = dailyMapId();
  const articleId = defaultArticleId(id);
  loadRun({ mapId: id, articleId, typeId: app.typeId, source: 'daily', replay: null, syncUrl: true });
}

function selectType(typeId) {
  if (app.replay) return;
  if (app.phase !== 'ready') return;
  const id = clamp(typeId, 0, SEED_TYPES.length - 1);
  app.typeId = id;
  app.settings = app.store.setSetting('type', id);
  app.sim = new Sim(app.map, app.typeId, app.articleId);
  clearInputState();
  app.accumulator = 0;
  app.renderer.snapCamera({ map: app.map, sim: app.sim, phase: 'ready', result: null });
  updateTypeUI();
  updateHint(true);
  focusCanvas();
}

/* ------------------------------ 起飞与结束 ------------------------------ */

function beginFlight() {
  if (app.phase !== 'ready' || app.replay) return;
  setPhase('flying');
  document.body.classList.remove('taking-off');
  if (!app.reduced) {
    // 读一次布局以重新触发起飞过渡：只做一次，随后由 CSS 动画完成，不阻塞输入
    void document.body.offsetWidth;
    document.body.classList.add('taking-off');
    clearTimeout(app.takeoffTimer);
    app.takeoffTimer = setTimeout(() => {
      document.body.classList.remove('taking-off');
    }, 600);
  }
  app.accumulator = 0;
  app.lastRecordedClosed = null;
  app.recordedEvents = [];
  app.trace = [[round1(app.sim.x), round1(app.sim.y)]];
  app.lastTs = performance.now();
  updateHint(true);
  updatePauseUI();
  if (app.audio.enabled) app.audio.resume();
  focusCanvas();
}

function onSimEnded() {
  const sim = app.sim;
  const result = sim.result;
  if (!result) return;
  app.result = result;
  setPhase('ending');
  app.endingProgress = 0;
  clearInputState();
  app.audio.updateWind({ active: false });
  const intervals = app.replay ? app.replay.intervals : eventsToIntervals(app.recordedEvents, sim.tick);
  const code = app.replay
    ? (app.replayCode || encodeReplay({ mapId: app.mapId, typeId: sim.typeId, articleId: app.articleId, intervals }))
    : encodeReplay({ mapId: app.mapId, typeId: sim.typeId, articleId: app.articleId, intervals });
  app.resultCode = code;
  app.resultIntervals = intervals;

  const trace = app.trace.slice();
  const last = trace[trace.length - 1];
  if (!last || Math.abs(last[0] - result.x) > 0.25 || Math.abs(last[1] - result.y) > 0.25) {
    if (trace.length < MAX_TRACE_POINTS) trace.push([round1(result.x), round1(result.y)]);
  }
  if (trace.length > MAX_TRACE_POINTS) trace.length = MAX_TRACE_POINTS;

  if (app.replay) {
    app.recordBefore = {
      last: app.record.last ? { ...app.record.last } : null,
      best: app.record.best,
      bestDistance: app.record.bestDistance,
    };
    app.recordAfter = app.record;
    app.persistOk = true;
    app.runAt = 0;
  } else {
    const now = Date.now();
    app.runAt = now;
    const stored = app.store.recordRun({ mapId: app.mapId, result, trace, articleId: app.articleId, now });
    app.recordBefore = stored.previous;
    app.recordAfter = stored.record;
    app.persistOk = stored.persisted;
    app.record = stored.record;
  }
  if (app.audio.enabled) {
    app.audio.chime(result.germinated ? 'sprout' : result.material === 'water' ? 'drop' : 'dry');
  }
  updateHint(true);
  updatePauseUI();
  focusCanvas();
}

function skipEnding() {
  if (app.phase !== 'ending') return;
  app.endingProgress = 1;
  showResultPanel();
}

function showResultPanel() {
  if (app.phase === 'result' || !app.result) return;
  setPhase('result');
  app.endingProgress = 1;
  fillResultPanel();
  app.overlay = 'result';
  els.panelResult.hidden = false;
  updateHint(true);
  focusFirst(els.panelResult);
}

function fillResultPanel() {
  const r = app.result;
  if (!r) return;
  const isReplay = Boolean(app.replay);
  let title = '';
  let sub = '';
  if (r.material === 'loam') {
    title = '落在沃土，发芽了';
    sub = '松软的土接住了种子。等一场雨，它会在这里长成一株新的蒲公英。';
  } else if (r.material === 'wet') {
    if (r.germinated) {
      title = '落在湿润土，也发了芽';
      sub = '湿润土吸饱了水，耐湿的种子照样发了芽；只是这里要更久才能站稳。';
    } else {
      title = '湿润土里，没能发芽';
      sub = '湿润土水汽重，轻和长喙种子容易在这里发霉；换耐湿种子，或去找一块浅绿的沃土。';
    }
  } else if (r.material === 'water') {
    title = '落进湖里，随波漂走了';
    sub = '湖面只接住了影子。下次避开蓝色水面，落到岸上的草地里。';
  } else if (r.material === 'edge') {
    title = r.reason === 'timeout' ? '风停了，飘出了山谷' : '飘出了山谷';
    sub = '你被风吹出了山谷外。试试在逆风层收拢，沉到低空顺风带再张开。';
  } else {
    title = '落在岩坡，没能扎根';
    sub = r.reason === 'left-rock'
      ? '风把你送回了起点崖脚。岩坡接住了种子，却没有泥土可以扎根。'
      : '岩坡太硬，种子滚了两圈，没找到泥土。试着在到达灰色石坡前收拢落点，或落向浅绿草地。';
  }
  els.resultTitle.textContent = title;
  els.resultSub.textContent = sub;
  els.resultDistance.textContent = r.distance + ' 米';
  els.resultMaterial.textContent = r.materialName;
  els.resultAir.textContent = String(r.airflowCount || 0);
  els.resultAir.title = describeAirflows(r.airflows).join('、') || '未经过热气流、云中上升或电线';
  els.resultScore.textContent = String(r.score);
  els.resultScore.title = '距离 + 落点 + 气流 + 发芽';

  const prev = app.recordBefore || { last: null, best: null };
  const bestNow = app.recordAfter ? app.recordAfter.best : prev.best;
  let compare = '';
  if (isReplay) {
    compare = '回放结果，不计入本机记录。';
    if (bestNow !== null && bestNow !== undefined) compare += `本图最佳 ${bestNow} 分。`;
  } else if (prev.last) {
    const diff = r.score - prev.last.score;
    const diffText = diff === 0 ? '与上次同分' : diff > 0 ? `比上次多 ${diff} 分` : `比上次少 ${-diff} 分`;
    compare = `${diffText}（上次 ${prev.last.distance} m / ${prev.last.score} 分）`;
    if (bestNow !== null && r.score >= bestNow) compare += ' · 本图新纪录';
    else if (bestNow !== null) compare += ` · 本图最佳 ${bestNow} 分`;
  } else {
    compare = `这是这张图的第一局${bestNow !== null ? ` · 本图最佳 ${bestNow} 分` : ''}。`;
  }
  els.resultCompare.textContent = compare;
  els.resultPersist.hidden = app.persistOk;
  els.resultPersist.textContent = app.persistOk ? '' : '本机存储不可用（可能处于隐私模式），成绩只保留在当前页面中。';
  els.resultCode.textContent = app.resultCode;
  els.btnCopy.textContent = '复制编号';
  els.btnResultReplay.hidden = isReplay;
  els.linkArticle.href = app.article.url;
  els.linkArticle.textContent = `读《${app.article.title}》`;
  els.linkArticle.title = `${app.article.category} · ${SHAPE_NAMES[app.article.shape] || ''}`;
}

async function copyResultCode() {
  const code = app.resultCode || '';
  if (!code) return;
  let ok = false;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(code);
      ok = true;
    }
  } catch { ok = false; }
  if (!ok) {
    try {
      els.resultCode.parentElement.classList.add('is-needed');
      const range = document.createRange();
      range.selectNodeContents(els.resultCode);
      const sel = window.getSelection();
      if (sel) {
        sel.removeAllRanges();
        sel.addRange(range);
      }
    } catch { /* ignore */ }
  }
  els.btnCopy.textContent = ok ? '已复制' : '请手动复制';
  clearTimeout(app.copyTimer);
  app.copyTimer = setTimeout(() => { els.btnCopy.textContent = '复制编号'; }, 1900);
  if (ok && app.audio.enabled) app.audio.tap();
}

function loadReplayFromCode(codeText) {
  const raw = stripCode(codeText || '');
  if (!raw) return false;
  const decoded = decodeReplay(raw);
  if (!decoded) return false;
  loadRun({
    mapId: decoded.mapId,
    articleId: decoded.articleId,
    typeId: decoded.typeId,
    source: 'replay',
    replay: decoded,
    replayCode: raw,
    syncUrl: false,
  });
  if (history.replaceState) history.replaceState(null, '', location.pathname + '?replay=' + encodeURIComponent(raw));
  return true;
}

function askCode() {
  let input = null;
  try { input = window.prompt('输入回放编号（形如 BW1-…）', ''); } catch { input = null; }
  if (input === null) return;
  if (!loadReplayFromCode(input)) {
    try { window.alert('这个编号无法识别，请检查是否完整。'); } catch { /* ignore */ }
  }
}

function replayCurrentRun() {
  if (!app.resultIntervals || !app.result) return;
  const code = app.resultCode || encodeReplay({ mapId: app.mapId, typeId: app.sim.typeId, articleId: app.articleId, intervals: app.resultIntervals });
  loadRun({
    mapId: app.mapId,
    articleId: app.articleId,
    typeId: app.sim.typeId,
    source: 'replay',
    replay: { mapId: app.mapId, typeId: app.sim.typeId, articleId: app.articleId, intervals: app.resultIntervals },
    replayCode: code,
    syncUrl: false,
  });
  if (history.replaceState) history.replaceState(null, '', location.pathname + '?replay=' + encodeURIComponent(code));
}

function goBackToBlog() {
  window.location.href = '/blog/';
}

function visibleGardens() {
  const list = (app.record && app.record.gardens) || [];
  if ((app.phase === 'ending' || app.phase === 'result') && app.result && app.result.germinated && app.runAt) {
    return list.filter((g) => g.at !== app.runAt);
  }
  return list;
}

/* ------------------------------ 帧循环 ------------------------------ */

function stepFrame(dt) {
  if (app.phase === 'flying' && !app.paused) {
    app.accumulator += dt;
    let steps = 0;
    while (app.accumulator >= FIXED_DT && steps < MAX_STEPS_PER_FRAME && app.phase === 'flying') {
      const closed = app.replay ? isClosedAt(app.replay.intervals, app.sim.tick) : inputIsClosed();
      if (!app.replay) {
        if (app.lastRecordedClosed === null || closed !== app.lastRecordedClosed) {
          app.recordedEvents.push({ tick: app.sim.tick, closed });
          app.lastRecordedClosed = closed;
        }
      }
      app.sim.step(closed);
      steps += 1;
      app.accumulator -= FIXED_DT;
      if (app.phase === 'flying' && app.sim.tick % 45 === 0 && app.trace.length < MAX_TRACE_POINTS) {
        app.trace.push([round1(app.sim.x), round1(app.sim.y)]);
      }
      while (app.sim.events.length) {
        const ev = app.sim.events.shift();
        if (ev.type === 'pluck' && app.audio.enabled) app.audio.pluck(ev.tension, ev.strength);
      }
      if (app.sim.state !== 'flying') {
        onSimEnded();
        break;
      }
    }
    if (steps >= MAX_STEPS_PER_FRAME) app.accumulator = 0;
    if (app.phase === 'flying') {
      app.hintAccum += dt;
      if (app.hintAccum >= 0.16) {
        app.hintAccum = 0;
        updateHint(false);
      }
      const w = app.sim.windNow();
      const rel = Math.hypot(app.sim.vx - w.x, app.sim.vy - w.y);
      app.audio.updateWind({ relSpeed: rel, active: true, phase: skyPhase(app.sim.time) });
    }
  } else if (app.phase === 'ending' && !app.paused) {
    const seconds = app.reduced ? ENDING_SECONDS_REDUCED : ENDING_SECONDS;
    app.endingProgress += dt / seconds;
    if (app.endingProgress >= 1) {
      app.endingProgress = 1;
      showResultPanel();
    }
  } else if (app.phase === 'ready' || app.phase === 'result') {
    app.audio.updateWind({ active: false });
  }
}

function drawFrame(dt) {
  const frame = {
    map: app.map,
    sim: app.sim,
    phase: app.phase,
    result: app.result,
    endingProgress: app.endingProgress,
    dt: app.paused ? 0 : dt,
    clock: app.clock,
    paused: app.paused,
    reduced: app.reduced,
    theme: app.theme,
    darkMix: app.darkMix,
    article: app.article,
    trace: app.record ? app.record.trace : [],
    gardens: visibleGardens(),
    quality: app.renderer.quality,
  };
  app.renderer.updateCamera(app.paused ? 0 : dt, frame);
  app.renderer.render(frame);
}

function loop(ts) {
  requestAnimationFrame(loop);
  if (!app.lastTs) app.lastTs = ts;
  let dt = (ts - app.lastTs) / 1000;
  app.lastTs = ts;
  if (!(dt > 0)) dt = 0;
  if (dt > MAX_FRAME_DT) dt = MAX_FRAME_DT;
  if (document.hidden) return;
  app.clock = app.paused ? app.clock : app.clock + dt;
  // 明暗主题切换：用约 500ms 把绘制天色平滑过渡到夜色
  const targetDark = app.theme === 'dark' ? 1 : 0;
  if (app.darkMix !== targetDark) {
    const step = dt / 0.5;
    if (targetDark > app.darkMix) app.darkMix = Math.min(targetDark, app.darkMix + step);
    else app.darkMix = Math.max(targetDark, app.darkMix - step);
  }

  // 画面天色变化时同步界面墨色：白天深墨，暮色后顶部转浅墨，入夜后底部也转浅墨
  if (app.sim && app.map) {
    const seasonShift = (app.phase === 'ending' || app.phase === 'result')
      ? 46 * clamp(app.endingProgress ?? 1, 0, 1)
      : 0;
    const skyP = skyPhase(app.sim.time + seasonShift);
    const skyState = skyP >= 0.66 ? 'night' : skyP >= 0.5 ? 'dusk' : 'day';
    if (skyState !== app.lastSkyState) {
      app.lastSkyState = skyState;
      document.body.dataset.sky = skyState;
    }
  }

  // 性能自适应：连续帧时间偏高时只降一档画质（降低 DPR 与流线数量）
  if (app.phase === 'flying' && !app.paused) {
    app.perfAcc += dt;
    app.perfN += 1;
    if (app.perfN >= 100) {
      const avg = app.perfAcc / app.perfN;
      app.perfAcc = 0;
      app.perfN = 0;
      if (avg > 0.032 && app.renderer.quality > 0.7) {
        app.renderer.setQuality(0.7);
        app.renderer.resize();
      }
    }
  }

  stepFrame(dt);
  drawFrame(dt);
}

/* ------------------------------ 事件绑定 ------------------------------ */

function bindEvents() {
  // 真实键盘/指针操作时清除“自动聚焦”标记，键盘聚焦才显示墨线与小种子
  window.addEventListener('keydown', clearAutoFocus, { capture: true });
  window.addEventListener('pointerdown', clearAutoFocus, { capture: true });
  // 首次手势解锁音频（若设置里已开声音）
  window.addEventListener('pointerdown', ensureAudioOnGesture, { capture: true, passive: true });
  window.addEventListener('keydown', ensureAudioOnGesture, { capture: true });

  // 画布：只在这里开始/收拢，按钮不会触发飞行
  els.canvas.addEventListener('pointerdown', (event) => {
    if (app.overlay || app.paused) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (app.phase === 'ending') {
      event.preventDefault();
      skipEnding();
      return;
    }
    if (app.phase === 'ready') {
      event.preventDefault();
      if (app.replay) return;
      app.input.pointerId = event.pointerId;
      app.input.pointerActive = true;
      try { els.canvas.setPointerCapture(event.pointerId); } catch { /* ignore */ }
      beginFlight();
      return;
    }
    if (app.phase === 'flying') {
      if (app.replay) return;
      if (app.input.pointerId !== null) return;
      event.preventDefault();
      app.input.pointerId = event.pointerId;
      app.input.pointerActive = true;
      try { els.canvas.setPointerCapture(event.pointerId); } catch { /* ignore */ }
    }
  }, { passive: false });

  const releasePointer = (event) => {
    if (app.input.pointerId === null) return;
    if (event && event.pointerId !== undefined && event.pointerId !== app.input.pointerId) return;
    app.input.pointerId = null;
    app.input.pointerActive = false;
  };
  els.canvas.addEventListener('pointerup', releasePointer);
  els.canvas.addEventListener('pointercancel', releasePointer);
  els.canvas.addEventListener('lostpointercapture', releasePointer);
  window.addEventListener('pointerup', releasePointer);
  window.addEventListener('pointercancel', releasePointer);
  els.canvas.addEventListener('contextmenu', (event) => event.preventDefault());

  window.addEventListener('blur', () => {
    // 失焦时清除按住状态，但不自动暂停
    clearInputState();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      clearInputState();
      if (app.phase === 'flying' && !app.paused && !app.overlay) {
        pauseGame();
      } else {
        app.audio.pause();
      }
      app.lastTs = 0;
    } else {
      app.lastTs = performance.now();
      app.accumulator = 0;
      if (app.audio.enabled && !app.paused) app.audio.resume();
      if (app.overlay === 'pause') focusFirst(els.panelPause);
    }
  });

  window.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    if (event.repeat && (event.key === 'p' || event.key === 'P' || event.key === 'r' || event.key === 'R' || event.key === 'Escape')) return;
    if (event.key === 'Tab' && app.overlay) {
      trapTab(event);
      return;
    }
    if (event.key === 'Escape') {
      if (app.helpOpen) {
        event.preventDefault();
        closeHelp();
        return;
      }
      event.preventDefault();
      if (app.phase === 'flying') {
        // 飞行中 Esc = 暂停；暂停中 Esc = 继续
        if (app.paused) resumeGame();
        else pauseGame();
        return;
      }
      if (app.phase === 'ending') {
        skipEnding();
        return;
      }
      // 只有起始（ready）与结果界面按 Esc 才返回博客
      if (app.phase === 'ready' || app.phase === 'result') goBackToBlog();
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (!isTypingTarget(event.target)) {
      if (event.key === 'p' || event.key === 'P') {
        event.preventDefault();
        togglePause();
        return;
      }
      if (event.key === 'r' || event.key === 'R') {
        event.preventDefault();
        restartRun();
        return;
      }
    }
    if (isInteractiveTarget(event.target)) return;
    const holdKey = normalizeHoldKey(event);
    if (holdKey) {
      if (app.overlay || app.paused) return;
      if (app.phase === 'ready') {
        event.preventDefault();
        if (event.repeat) return;
        if (app.replay) return;
        app.input.keys.add(holdKey);
        beginFlight();
        return;
      }
      if (app.phase === 'flying') {
        if (app.replay) return;
        event.preventDefault();
        app.input.keys.add(holdKey);
        return;
      }
      if (app.phase === 'ending') {
        event.preventDefault();
        if (!event.repeat) skipEnding();
      }
      return;
    }
    if (event.key === 'Enter' && app.phase === 'ending') {
      event.preventDefault();
      skipEnding();
    }
  });

  window.addEventListener('keyup', (event) => {
    const holdKey = normalizeHoldKey(event);
    if (holdKey) app.input.keys.delete(holdKey);
  });

  // 顶栏
  els.btnTheme.addEventListener('click', toggleTheme);
  els.btnSound.addEventListener('click', () => {
    setSoundOn(Boolean(app.settings.muted));
  });
  els.btnPause.addEventListener('click', togglePause);
  els.btnHelp.addEventListener('click', () => openHelp(false));

  // 暂停面板
  els.btnResume.addEventListener('click', resumeGame);
  els.btnRestart.addEventListener('click', restartRun);
  els.btnNewmap.addEventListener('click', newMap);
  els.btnDaily.addEventListener('click', dailyMap);
  els.btnLoadcode.addEventListener('click', askCode);
  els.btnHelpFromPause.addEventListener('click', () => openHelp(true));
  els.chkSound.addEventListener('change', () => setSoundOn(els.chkSound.checked));
  els.rngVolume.addEventListener('input', () => {
    const v = clamp(Number(els.rngVolume.value) / 100, 0, 1);
    app.settings = app.store.setSetting('volume', v);
    app.audio.setVolume(v);
  });
  els.chkReduce.addEventListener('change', () => {
    app.settings = app.store.setSetting('reduceMotion', els.chkReduce.checked);
    app.reduced = resolveReduced(app.settings);
    if (app.reduced) app.renderer.tracers = [];
    syncReduceUI();
  });

  // 说明面板
  els.btnHelpClose.addEventListener('click', closeHelp);

  // 结果面板
  els.btnAgain.addEventListener('click', restartRun);
  els.btnResultReplay.addEventListener('click', replayCurrentRun);
  els.btnResultNew.addEventListener('click', newMap);
  els.btnResultDaily.addEventListener('click', dailyMap);
  els.btnCopy.addEventListener('click', copyResultCode);
  els.linkArticle.addEventListener('click', () => {
    if (app.audio.enabled) app.audio.tap();
  });

  // 点击遮罩关闭暂停/说明（结果面板不因误点遮罩消失）
  els.panelPause.addEventListener('click', (event) => {
    if (event.target === els.panelPause) resumeGame();
  });
  els.panelHelp.addEventListener('click', (event) => {
    if (event.target === els.panelHelp) closeHelp();
  });

  // 种子类型
  els.typebar.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target.closest('[data-type]') : null;
    if (!target || target.disabled) return;
    selectType(Number(target.dataset.type));
  });
  els.typebar.addEventListener('keydown', (event) => {
    const keys = ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'Home', 'End'];
    if (!keys.includes(event.key)) return;
    const buttons = Array.from(els.typebar.querySelectorAll('[data-type]'));
    const current = event.target instanceof Element ? event.target.closest('[data-type]') : null;
    const idx = current ? buttons.indexOf(current) : -1;
    if (idx < 0 || !buttons.length) return;
    event.preventDefault();
    if (app.replay) return;
    let next = idx;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (idx + 1) % buttons.length;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (idx - 1 + buttons.length) % buttons.length;
    else if (event.key === 'Home') next = 0;
    else next = buttons.length - 1;
    selectType(Number(buttons[next].dataset.type));
    try { buttons[next].focus({ preventScroll: true }); } catch { buttons[next].focus(); }
  });

  // 跨标签页主题同步
  window.addEventListener('storage', (event) => {
    if (event.key === THEME_STORAGE_KEY) {
      const next = event.newValue === 'dark' ? 'dark' : event.newValue === 'light' ? 'light' : app.theme;
      applyTheme(next);
    }
  });

  // 系统“减少动态效果”变化
  if (window.matchMedia) {
    try {
      const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
      const onChange = () => {
        app.sysReduced = mq.matches;
        if (app.settings.reduceMotion === null) {
          app.reduced = app.sysReduced;
          if (app.reduced) app.renderer.tracers = [];
          syncReduceUI();
        }
      };
      if (mq.addEventListener) mq.addEventListener('change', onChange);
      else if (mq.addListener) mq.addListener(onChange);
    } catch { /* ignore */ }
  }

  window.addEventListener('resize', () => {
    app.renderer.resize();
  });
  window.addEventListener('orientationchange', () => {
    app.renderer.resize();
  });
}

/* ------------------------------ 启动 ------------------------------ */

function boot() {
  app.store = createStore();
  app.settings = app.store.getSettings();
  app.sysReduced = Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  app.reduced = resolveReduced(app.settings);

  const storedTheme = app.store.getTheme();
  const sysDark = Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  applyTheme(storedTheme || (sysDark ? 'dark' : 'light'));
  app.darkMix = app.theme === 'dark' ? 1 : 0;

  app.renderer = new Renderer(els.canvas);
  app.renderer.setQuality(1);
  app.renderer.resize();
  app.audio = new AudioEngine();
  app.audio.enabled = false;
  app.audio.setVolume(app.settings.volume);
  syncSoundUI();
  syncReduceUI();

  bindEvents();
  initialLoad();
  // 进入游戏：从纸色淡入画面与题字，不阻塞输入
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      document.body.classList.remove('booting');
    });
  });

  window.__borrowWind = {
    getState() {
      return {
        phase: app.phase,
        paused: app.paused,
        overlay: app.overlay,
        mapId: app.mapId,
        typeId: app.typeId,
        articleId: app.articleId,
        x: round2(app.sim.x),
        y: round2(app.sim.y),
        time: round2(app.sim.time),
        openness: round2(app.sim.openness),
        wetness: round2(app.sim.wetness),
        result: app.result ? { ...app.result } : null,
        reduced: app.reduced,
        theme: app.theme,
      };
    },
  };

  requestAnimationFrame(loop);
}

try {
  boot();
} catch (error) {
  console.error('[借风] 启动失败', error);
}
