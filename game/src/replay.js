/**
 * 飞行编号（回放码）编解码：
 *   BW1-<地图base36>-<种子类型0..2>-<文章0..7>-<收拢区间>
 * 区间形如 0.2f_3a.7c；end 用 ~ 表示直到落地；none 表示全程张开。
 * 编号只记录种子与输入，不记录坐标；给定同一版本与地图即可复现同一局。
 */

import { CODE_PREFIX, SEED_TYPES } from './constants.js';
import { ARTICLES } from './articles.js';
import { toBase36, fromBase36 } from './rng.js';
import { simulateRun, MAX_TICKS } from './physics.js';

const INF_SENTINEL = '~';
const MAX_INTERVALS = 240;

export function encodeReplay({ mapId, typeId, articleId, intervals }) {
  const map = toBase36(mapId >>> 0);
  const type = String(typeId);
  const art = String(Number.isInteger(articleId) ? articleId : 0);
  let iv = 'none';
  if (Array.isArray(intervals) && intervals.length) {
    iv = intervals.map((item) => {
      const start = Math.max(0, Math.floor(item.start));
      const end = item.end === Infinity ? INF_SENTINEL : toBase36(Math.max(0, Math.floor(item.end)));
      return `${toBase36(start)}.${end}`;
    }).join('_');
  }
  return `${CODE_PREFIX}-${map}-${type}-${art}-${iv}`;
}

export function decodeReplay(code) {
  if (typeof code !== 'string') return null;
  const text = code.trim();
  if (!text || text.length > 800) return null;
  const parts = text.split('-');
  if (parts.length !== 5) return null;
  const [prefix, mapPart, typePart, artPart, ivPart] = parts;
  if (prefix !== CODE_PREFIX) return null;
  const mapId = fromBase36(mapPart);
  if (mapId === null) return null;
  if (!/^[0-2]$/.test(typePart)) return null;
  const typeId = Number(typePart);
  if (typeId < 0 || typeId >= SEED_TYPES.length) return null;
  if (!/^[0-7]$/.test(artPart)) return null;
  const articleId = Number(artPart);
  if (articleId < 0 || articleId >= ARTICLES.length) return null;

  const intervals = [];
  if (ivPart !== 'none') {
    const chunks = ivPart.split('_');
    if (!chunks.length || chunks.length > MAX_INTERVALS) return null;
    for (const chunk of chunks) {
      const bits = chunk.split('.');
      if (bits.length !== 2) return null;
      const start = fromBase36(bits[0]);
      if (start === null || start > MAX_TICKS + 600) return null;
      let end;
      if (bits[1] === INF_SENTINEL) {
        end = Infinity;
      } else {
        end = fromBase36(bits[1]);
        if (end === null || end > MAX_TICKS + 600) return null;
      }
      if (end !== Infinity && end <= start) return null;
      intervals.push({ start, end });
    }
    intervals.sort((a, b) => a.start - b.start);
  }
  return { mapId, typeId, articleId, intervals };
}

/** 按编号直接跑完一局（Node 测试/校验用）。 */
export function simulateReplay(map, decoded) {
  if (!decoded) return null;
  return simulateRun(map, {
    typeId: decoded.typeId,
    articleId: decoded.articleId,
    intervals: decoded.intervals,
  });
}

export function stripCode(code) {
  return String(code || '').trim();
}
