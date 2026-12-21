/**
 * 本地存储封装：成绩、上次痕迹、长成的花、设置与共享的主题键 helo-theme。
 * 任何 localStorage 异常（隐私模式/配额/禁用）都会降级为内存存储，游戏照常可玩。
 */

import {
  GAME_STORAGE_KEY,
  THEME_STORAGE_KEY,
  MAX_MAP_RECORDS,
  MAX_GARDEN,
  MAX_TRACE_POINTS,
  SEED_TYPES,
} from './constants.js';

export function createMemoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem(key) { return data.has(key) ? data.get(key) : null; },
    setItem(key, value) { data.set(String(key), String(value)); },
    removeItem(key) { data.delete(key); },
  };
}

function getBrowserStorage() {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const s = window.localStorage;
      const probe = '__helo_bw_probe__';
      s.setItem(probe, '1');
      s.removeItem(probe);
      return s;
    }
  } catch { /* ignore */ }
  return createMemoryStorage();
}

export function defaultSettings() {
  return { type: 0, muted: true, volume: 0.6, reduceMotion: null };
}

function cleanSettings(raw) {
  const base = defaultSettings();
  if (!raw || typeof raw !== 'object') return base;
  const type = Number.isInteger(raw.type) && raw.type >= 0 && raw.type < SEED_TYPES.length ? raw.type : base.type;
  const muted = typeof raw.muted === 'boolean' ? raw.muted : base.muted;
  const volume = Number.isFinite(raw.volume) ? Math.min(1, Math.max(0, raw.volume)) : base.volume;
  let reduceMotion = null;
  if (raw.reduceMotion === true || raw.reduceMotion === false) reduceMotion = raw.reduceMotion;
  return { type, muted, volume, reduceMotion };
}

function cleanTrace(trace) {
  if (!Array.isArray(trace)) return [];
  const out = [];
  for (const pt of trace) {
    if (!Array.isArray(pt) || pt.length < 2) continue;
    const x = Number(pt[0]);
    const y = Number(pt[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    out.push([Math.round(x * 10) / 10, Math.round(y * 10) / 10]);
    if (out.length >= MAX_TRACE_POINTS) break;
  }
  return out;
}

function emptyRecord() {
  return { best: null, bestDistance: null, last: null, trace: [], gardens: [] };
}

function cleanRecord(raw) {
  const rec = emptyRecord();
  if (!raw || typeof raw !== 'object') return rec;
  rec.best = Number.isFinite(raw.best) ? raw.best : null;
  rec.bestDistance = Number.isFinite(raw.bestDistance) ? raw.bestDistance : null;
  if (raw.last && typeof raw.last === 'object') {
    rec.last = {
      score: Number(raw.last.score) || 0,
      distance: Number(raw.last.distance) || 0,
      germinated: Boolean(raw.last.germinated),
      material: typeof raw.last.material === 'string' ? raw.last.material : 'rock',
      at: Number(raw.last.at) || 0,
      typeId: Number(raw.last.typeId) || 0,
      articleId: Number(raw.last.articleId) || 0,
    };
  }
  rec.trace = cleanTrace(raw.trace);
  if (Array.isArray(raw.gardens)) {
    for (const g of raw.gardens) {
      if (!g || typeof g !== 'object') continue;
      const x = Number(g.x);
      if (!Number.isFinite(x)) continue;
      rec.gardens.push({
        x: Math.round(x * 10) / 10,
        material: typeof g.material === 'string' ? g.material : 'loam',
        typeId: Number(g.typeId) || 0,
        articleId: Number(g.articleId) || 0,
        at: Number(g.at) || 0,
      });
      if (rec.gardens.length >= MAX_GARDEN) break;
    }
  }
  return rec;
}

export function createStore(storage = null) {
  const backend = storage || getBrowserStorage();
  let state = normalizeLoaded(loadRaw());
  let lastSaveOk = true;

  function loadRaw() {
    try {
      const raw = backend.getItem(GAME_STORAGE_KEY);
      if (raw) {
        const data = JSON.parse(raw);
        if (data && typeof data === 'object' && data.version === 1) return data;
      }
    } catch { /* ignore */ }
    return null;
  }

  function normalizeLoaded(raw) {
    const settings = cleanSettings(raw && raw.settings);
    const maps = {};
    const rawMaps = raw && raw.maps && typeof raw.maps === 'object' ? raw.maps : {};
    for (const key of Object.keys(rawMaps)) {
      maps[String(key)] = cleanRecord(rawMaps[key]);
    }
    return { version: 1, settings, maps };
  }

  function save() {
    try {
      backend.setItem(GAME_STORAGE_KEY, JSON.stringify(state));
      lastSaveOk = true;
    } catch {
      lastSaveOk = false;
    }
    return lastSaveOk;
  }

  function pruneMaps(keepMapKey) {
    const keys = Object.keys(state.maps);
    if (keys.length <= MAX_MAP_RECORDS) return;
    keys.sort((a, b) => {
      if (a === keepMapKey) return 1;
      if (b === keepMapKey) return -1;
      const ta = state.maps[a].last ? state.maps[a].last.at : 0;
      const tb = state.maps[b].last ? state.maps[b].last.at : 0;
      return ta - tb;
    });
    while (keys.length > MAX_MAP_RECORDS) {
      const key = keys.shift();
      delete state.maps[key];
    }
  }

  return {
    getSettings() {
      return { ...state.settings };
    },

    setSetting(key, value) {
      const next = { ...state.settings };
      if (key === 'type') next.type = Number.isInteger(value) && value >= 0 && value < SEED_TYPES.length ? value : next.type;
      else if (key === 'muted') next.muted = Boolean(value);
      else if (key === 'volume') next.volume = Math.min(1, Math.max(0, Number(value) || 0));
      else if (key === 'reduceMotion') next.reduceMotion = value === true || value === false ? value : null;
      else return { ...state.settings };
      state.settings = cleanSettings(next);
      save();
      return { ...state.settings };
    },

    getMapRecord(mapId) {
      const key = String(mapId >>> 0);
      return state.maps[key] ? cleanRecord(state.maps[key]) : emptyRecord();
    },

    /**
     * 记录一局结果；返回本次之前的记录（用于“与上次比较”）和保存是否成功。
     */
    recordRun({ mapId, result, trace = [], articleId = 0, now = Date.now() }) {
      const key = String(mapId >>> 0);
      const prev = state.maps[key] ? cleanRecord(state.maps[key]) : emptyRecord();
      const rec = cleanRecord(prev);
      const previous = {
        last: prev.last ? { ...prev.last } : null,
        best: prev.best,
        bestDistance: prev.bestDistance,
      };
      rec.last = {
        score: Math.round(result.score),
        distance: Math.round(result.distance),
        germinated: Boolean(result.germinated),
        material: result.material,
        at: now,
        typeId: result.typeId,
        articleId,
      };
      if (rec.best === null || result.score > rec.best) rec.best = Math.round(result.score);
      if (rec.bestDistance === null || result.distance > rec.bestDistance) rec.bestDistance = Math.round(result.distance);
      rec.trace = cleanTrace(trace);
      if (result.germinated) {
        rec.gardens.push({
          x: Math.round(result.x * 10) / 10,
          material: result.material,
          typeId: result.typeId,
          articleId,
          at: now,
        });
        if (rec.gardens.length > MAX_GARDEN) rec.gardens.splice(0, rec.gardens.length - MAX_GARDEN);
      }
      state.maps[key] = rec;
      pruneMaps(key);
      const persisted = save();
      return {
        previous,
        record: cleanRecord(rec),
        persisted,
        storageOk: lastSaveOk,
      };
    },

    /** 读取共享主题（helo-theme），失败返回 null。 */
    getTheme() {
      try {
        const raw = backend.getItem(THEME_STORAGE_KEY);
        if (raw === null || raw === undefined) return null;
        const value = String(raw).trim();
        if (value === 'dark' || value === 'light') return value;
        // 兼容站点若把值写成 JSON 字符串（"dark" / "light"）
        try {
          const parsed = JSON.parse(value);
          if (parsed === 'dark' || parsed === 'light') return parsed;
        } catch { /* ignore */ }
        return null;
      } catch {
        return null;
      }
    },

    setTheme(theme) {
      if (theme !== 'dark' && theme !== 'light') return false;
      try {
        backend.setItem(THEME_STORAGE_KEY, theme);
        return true;
      } catch {
        return false;
      }
    },

    _dump() {
      return JSON.parse(JSON.stringify(state));
    },
  };
}
