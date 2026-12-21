/** 确定性随机与数学小工具：不使用 Math.random，保证地图与回放可复现。 */

export function clamp(value, min, max) {
  return value < min ? min : value > max ? max : value;
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

/** 0..1 平滑阶跃（输入会被夹紧）。 */
export function smooth01(t) {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

/** FNV-1a 32 位字符串哈希。 */
export function hashString(str, seed = 0x811c9dc5) {
  let h = seed >>> 0;
  const text = String(str);
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** 混合两个 32 位整数（murmur3 finalizer 风格）。 */
export function mix32(a, b = 0) {
  let h = (a ^ Math.imul(b | 0, 0x9e3779b1)) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}

/** mulberry32 PRNG：返回 [0,1) 的确定性随机函数。 */
export function createRng(seed) {
  let state = (seed >>> 0) || 0x9e3779b9;
  return function rng() {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function rngRange(rng, min, max) {
  return min + (max - min) * rng();
}

export function rngInt(rng, min, maxInclusive) {
  return min + Math.floor(rng() * (maxInclusive - min + 1));
}

/** 基于整数坐标的确定性伪随机（用于程序化装饰）。 */
export function hash2(x, y, seed = 0) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ (seed | 0);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** 32 位无符号整数转 base36 小写字符串。 */
export function toBase36(value) {
  return (value >>> 0).toString(36);
}

/** 解析 base36 的 uint32；非法返回 null。 */
export function fromBase36(text) {
  if (typeof text !== 'string' || !/^[0-9a-z]{1,7}$/i.test(text)) return null;
  const value = parseInt(text, 36);
  if (!Number.isFinite(value) || value < 0 || value > 0xffffffff) return null;
  return value >>> 0;
}
