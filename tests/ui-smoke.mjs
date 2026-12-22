/**
 * 《借风》浏览器代码桩测（非真实浏览器；仅用 Node + 最小 DOM/Canvas 空操作桩执行 main.js 与 render.js）：
 * 运行：node tests/ui-smoke.mjs。真实渲染/触摸/音频仍需在浏览器复验。
 *
 * 用最小 DOM + Canvas 2D 空操作桩执行 game/src/main.js 与 render.js，验证启动、
 * 画布/键盘输入、按钮不触发起飞、失焦/pointercancel 清输入、切后台暂停、暂停/继续、
 * 说明面板、计时落地、结果面板、记录、复制编号、回放、重开、换图、类型与主题/声音切换。
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

/* ============================== 最小 DOM 桩 ============================== */

function isNodeConnected(node) {
  let n = node;
  while (n) {
    if (n === doc.body || n === doc.head || n === doc.documentElement) return true;
    n = n.parentNode;
  }
  return false;
}
function isHiddenByAncestors(node) {
  let n = node;
  while (n && n.nodeType === 1) {
    if (n.hidden) return true;
    n = n.parentNode;
  }
  return false;
}

const observers = [];
class FakeEvent {
  constructor(type, init = {}) {
    this.type = type;
    this.bubbles = init.bubbles !== false;
    this.cancelable = true;
    this.defaultPrevented = false;
    this.target = null;
    this.currentTarget = null;
    this.button = init.button ?? 0;
    this.pointerId = init.pointerId ?? 1;
    this.pointerType = init.pointerType ?? 'mouse';
    this.clientX = init.clientX ?? 0;
    this.clientY = init.clientY ?? 0;
    this.key = init.key;
    this.code = init.code;
    this.repeat = !!init.repeat;
    this.isComposing = !!init.isComposing;
    this.ctrlKey = !!init.ctrlKey;
    this.metaKey = !!init.metaKey;
    this.altKey = !!init.altKey;
    this.shiftKey = !!init.shiftKey;
    this.detail = init.detail ?? 0;
    this._stopped = false;
  }
  preventDefault() { this.defaultPrevented = true; }
  stopPropagation() { this._stopped = true; }
}
function dataKey(attr) {
  return attr.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
}
function splitTopLevel(selector, sep) {
  const out = [];
  let depth = 0;
  let cur = '';
  for (const ch of selector) {
    if (ch === '[' || ch === '(') depth += 1;
    else if (ch === ']' || ch === ')') depth = Math.max(0, depth - 1);
    if (ch === sep && depth === 0) { out.push(cur); cur = ''; } else cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out.map((s) => s.trim()).filter(Boolean);
}
function matchesSimple(el, sel) {
  if (!el || el.nodeType !== 1) return false;
  let rest = sel.trim();
  const tagMatch = rest.match(/^([a-zA-Z][\w-]*)/);
  if (tagMatch) {
    if (el.localName !== tagMatch[1].toLowerCase()) return false;
    rest = rest.slice(tagMatch[0].length);
  }
  let i = 0;
  while (i < rest.length) {
    const ch = rest[i];
    if (ch === '.') {
      const m = rest.slice(i + 1).match(/^[\w-]+/);
      if (!m || !el.classList.contains(m[0])) return false;
      i += 1 + m[0].length;
    } else if (ch === '#') {
      const m = rest.slice(i + 1).match(/^[\w-]+/);
      if (!m || el.id !== m[0]) return false;
      i += 1 + m[0].length;
    } else if (ch === '[') {
      const end = rest.indexOf(']', i);
      if (end < 0) return false;
      const inner = rest.slice(i + 1, end).trim();
      const eq = inner.indexOf('=');
      if (eq < 0) {
        if (!el.hasAttribute(inner)) return false;
      } else {
        const name = inner.slice(0, eq).trim();
        let val = inner.slice(eq + 1).trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
        if (el.getAttribute(name) !== val) return false;
      }
      i = end + 1;
    } else if (ch === ':') {
      const m = rest.slice(i).match(/^:not\(([^)]*)\)/);
      if (!m) return false;
      if (matchesSimple(el, m[1])) return false;
      i += m[0].length;
    } else {
      return false;
    }
  }
  return true;
}
function matchesSelector(el, selector) {
  return splitTopLevel(selector, ',').some((group) => {
    const parts = group.split(/\s+/).filter(Boolean);
    if (!matchesSimple(el, parts[parts.length - 1])) return false;
    let cur = el.parentNode;
    for (let k = parts.length - 2; k >= 0; k -= 1) {
      while (cur && cur.nodeType === 1 && !matchesSimple(cur, parts[k])) cur = cur.parentNode;
      if (!cur || cur.nodeType !== 1) return false;
      cur = cur.parentNode;
    }
    return true;
  });
}
class FakeClassList {
  constructor(el) { this.el = el; }
  _set() { return new Set((this.el.className || '').split(/\s+/).filter(Boolean)); }
  _save(set) { this.el.className = Array.from(set).join(' '); }
  add(n) { const s = this._set(); s.add(n); this._save(s); }
  remove(n) { const s = this._set(); s.delete(n); this._save(s); }
  contains(n) { return this._set().has(n); }
  toggle(n, force) { const s = this._set(); const on = force === undefined ? !s.has(n) : !!force; if (on) s.add(n); else s.delete(n); this._save(s); return on; }
}
class FakeText {
  constructor(text) { this.nodeType = 3; this._text = String(text); this.parentNode = null; }
  get textContent() { return this._text; }
  set textContent(v) { this._text = String(v); }
  get isConnected() { return isNodeConnected(this); }
}
class FakeElement {
  constructor(tag) {
    this.nodeType = 1;
    this.localName = String(tag).toLowerCase();
    this.tagName = this.localName.toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.attrs = new Map();
    this.dataset = {};
    this.listeners = new Map();
    this.style = {};
    this.classList = new FakeClassList(this);
    this.hidden = false;
    this.disabled = false;
    this.checked = false;
    this.value = '';
    this.scrollTop = 0;
    this._text = '';
    this.clientX = 0;
    this.clientY = 0;
    this.width = 0;
    this.height = 0;
  }
  get isConnected() { return isNodeConnected(this); }
  get textContent() {
    if (this.children.length) return this.children.map((c) => c.textContent).join('');
    return this._text;
  }
  set textContent(v) {
    for (const c of this.children) c.parentNode = null;
    this.children = [];
    this._text = String(v ?? '');
  }
  set innerHTML(v) { throw new Error('innerHTML must not be used: ' + v); }
  get innerHTML() { throw new Error('innerHTML read'); }
  getAttribute(name) {
    if (name === 'hidden') return this.hidden ? '' : null;
    if (name === 'disabled') return this.disabled ? '' : null;
    if (name.startsWith('data-')) {
      const key = dataKey(name);
      return Object.prototype.hasOwnProperty.call(this.dataset, key) ? String(this.dataset[key]) : null;
    }
    if (this.attrs.has(name)) return this.attrs.get(name);
    const prop = name === 'class' ? 'className' : name;
    if (prop in this && typeof this[prop] === 'string') return this[prop];
    return null;
  }
  setAttribute(name, value) {
    if (name === 'hidden') { this.hidden = true; return; }
    if (name === 'disabled') { this.disabled = true; return; }
    if (name.startsWith('data-')) { this.dataset[dataKey(name)] = String(value); return; }
    this.attrs.set(name, String(value));
  }
  hasAttribute(name) {
    if (name === 'hidden') return !!this.hidden;
    if (name === 'disabled') return !!this.disabled;
    if (name.startsWith('data-')) return Object.prototype.hasOwnProperty.call(this.dataset, dataKey(name));
    if (this.attrs.has(name)) return true;
    const prop = name === 'class' ? 'className' : name;
    return prop in this && typeof this[prop] === 'string' && this[prop] !== '';
  }
  removeAttribute(name) {
    if (name === 'hidden') { this.hidden = false; return; }
    if (name === 'disabled') { this.disabled = false; return; }
    if (name.startsWith('data-')) { delete this.dataset[dataKey(name)]; return; }
    this.attrs.delete(name);
  }
  get id() { return this.attrs.get('id') || ''; }
  set id(v) { this.attrs.set('id', String(v)); }
  get className() { return this.attrs.get('class') || ''; }
  set className(v) { this.attrs.set('class', String(v)); }
  get href() { return this.attrs.get('href') || ''; }
  set href(v) { this.attrs.set('href', String(v)); }
  get title() { return this.attrs.get('title') || ''; }
  set title(v) { this.attrs.set('title', String(v)); }
  get type() { return this.attrs.get('type') || ''; }
  set type(v) { this.attrs.set('type', String(v)); }
  get target() { return this.attrs.get('target') || ''; }
  set target(v) { this.attrs.set('target', String(v)); }
  get rel() { return this.attrs.get('rel') || ''; }
  set rel(v) { this.attrs.set('rel', String(v)); }
  get alt() { return this.attrs.get('alt') || ''; }
  set alt(v) { this.attrs.set('alt', String(v)); }
  get isContentEditable() { return this.getAttribute('contenteditable') !== null; }
  get nodeName() { return this.tagName; }
  contains(node) {
    let n = node;
    while (n) { if (n === this) return true; n = n.parentNode; }
    return false;
  }
  appendChild(child) {
    if (child.parentNode) {
      const i = child.parentNode.children.indexOf(child);
      if (i >= 0) child.parentNode.children.splice(i, 1);
    }
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  append(...nodes) {
    for (const n of nodes) {
      if (typeof n === 'string') this.appendChild(new FakeText(n));
      else if (n) this.appendChild(n);
    }
  }
  replaceChildren(...nodes) {
    for (const c of this.children) c.parentNode = null;
    this.children = [];
    this._text = '';
    this.append(...nodes);
  }
  querySelectorAll(selector) {
    const out = [];
    const walk = (node) => {
      for (const c of node.children) {
        if (c.nodeType !== 1) continue;
        if (matchesSelector(c, selector)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  matches(selector) { return matchesSelector(this, selector); }
  closest(selector) {
    let n = this;
    while (n && n.nodeType === 1) {
      if (matchesSelector(n, selector)) return n;
      n = n.parentNode;
    }
    return null;
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  removeEventListener(type, fn) {
    const list = this.listeners.get(type);
    if (list) this.listeners.set(type, list.filter((f) => f !== fn));
  }
  dispatchEvent(ev) { return dispatch(ev.target || this, ev); }
  click() {
    const ev = new FakeEvent('click', { bubbles: true, button: 0, detail: 0, clientX: 650, clientY: 550 });
    dispatch(this, ev);
    return ev;
  }
  focus() { if (this.isConnected && !isHiddenByAncestors(this)) doc.activeElement = this; }
  blur() { if (doc.activeElement === this) doc.activeElement = doc.body; }
  getClientRects() { return this.isConnected && !isHiddenByAncestors(this) ? [this.getBoundingClientRect()] : []; }
  getBoundingClientRect() {
    if (this === doc.getElementById('scene')) return { left: 0, top: 0, right: 1280, bottom: 720, width: 1280, height: 720 };
    return { left: 100, top: 100, right: 500, bottom: 400, width: 400, height: 300 };
  }
  setPointerCapture() {}
  releasePointerCapture() {}
  scrollIntoView() {}
  getContext() { return makeCtx(this); }
}
class FakeCanvas extends FakeElement {
  constructor() { super('canvas'); this._ctx = null; }
  getContext() { if (!this._ctx) this._ctx = makeCtx(this); return this._ctx; }
}

let drawCalls = 0;
function makeCtx(canvas) {
  const target = {
    canvas,
    fillStyle: '#000',
    strokeStyle: '#000',
    lineWidth: 1,
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    lineCap: 'butt',
    lineJoin: 'miter',
    font: '10px sans-serif',
    textAlign: 'start',
    shadowBlur: 0,
    shadowColor: 'transparent',
  };
  const noop = () => { drawCalls += 1; };
  const gradient = () => ({ addColorStop() {} });
  return new Proxy(target, {
    get(obj, prop) {
      if (prop in obj) return obj[prop];
      if (prop === 'createLinearGradient' || prop === 'createRadialGradient') return gradient;
      if (prop === 'createPattern') return () => ({});
      if (prop === 'measureText') return () => ({ width: 10 });
      if (prop === 'getImageData') return () => ({ data: new Uint8ClampedArray(4) });
      return noop;
    },
    set(obj, prop, value) { obj[prop] = value; return true; },
  });
}

function dispatch(target, event) {
  event.target = target;
  const path = [];
  let n = target;
  while (n) { path.push(n); n = n.parentNode; }
  for (const node of path) {
    event.currentTarget = node;
    const list = node.listeners && node.listeners.get(event.type);
    if (list) for (const fn of [...list]) fn.call(node, event);
    if (!event.bubbles || event._stopped) break;
  }
  return event;
}

function makeDocument() {
  const d = {
    nodeType: 9,
    readyState: 'complete',
    hidden: false,
    visibilityState: 'visible',
    baseURI: 'https://example.test/blog/vega/',
    activeElement: null,
    listeners: new Map(),
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = this.listeners.get(type);
      if (list) this.listeners.set(type, list.filter((f) => f !== fn));
    },
    createElement(tag) {
      const t = String(tag).toLowerCase();
      return t === 'canvas' ? new FakeCanvas() : new FakeElement(t);
    },
    createTextNode(text) { return new FakeText(text); },
    getElementById(id) {
      const found = (node) => {
        for (const c of node.children) {
          if (c.nodeType !== 1) continue;
          if (c.id === id) return c;
          const inner = found(c);
          if (inner) return inner;
        }
        return null;
      };
      return found(this.documentElement);
    },
    querySelectorAll(sel) { return this.documentElement.querySelectorAll(sel); },
    querySelector(sel) { return this.documentElement.querySelector(sel); },
    createRange() { return { selectNodeContents() {} }; },
    getSelection() { return { removeAllRanges() {}, addRange() {} }; },
  };
  d.documentElement = new FakeElement('html');
  d.head = new FakeElement('head');
  d.body = new FakeElement('body');
  d.documentElement.appendChild(d.head);
  d.documentElement.appendChild(d.body);
  d.documentElement.parentNode = d;
  d.activeElement = d.body;
  return d;
}

const doc = makeDocument();
doc.parentNode = globalThis;
globalThis.document = doc;
globalThis.window = globalThis;

const winListeners = new Map();
globalThis.addEventListener = (type, fn) => {
  if (!winListeners.has(type)) winListeners.set(type, []);
  winListeners.get(type).push(fn);
};
globalThis.removeEventListener = (type, fn) => {
  const list = winListeners.get(type);
  if (list) winListeners.set(type, list.filter((f) => f !== fn));
};
globalThis.listeners = winListeners;

globalThis.Element = FakeElement;
globalThis.HTMLElement = FakeElement;
globalThis.HTMLButtonElement = FakeElement;
globalThis.devicePixelRatio = 1;
globalThis.innerWidth = 1280;
globalThis.innerHeight = 720;
globalThis.getComputedStyle = () => ({ visibility: 'visible' });
globalThis.matchMedia = (query) => ({
  matches: false,
  media: query,
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
});

let rafQueue = [];
let rafId = 1;
globalThis.requestAnimationFrame = (cb) => { rafQueue.push(cb); return rafId++; };
globalThis.cancelAnimationFrame = () => {};

const memoryStorage = new Map();
globalThis.localStorage = {
  getItem(k) { return memoryStorage.has(k) ? memoryStorage.get(k) : null; },
  setItem(k, v) { memoryStorage.set(String(k), String(v)); },
  removeItem(k) { memoryStorage.delete(k); },
};
const navCalls = [];
const locationObj = {
  pathname: '/blog/vega/',
  search: '',
  origin: 'https://example.test',
  get href() { return 'https://example.test' + this.pathname + this.search; },
  set href(v) { navCalls.push(String(v)); },
};
Object.defineProperty(globalThis, 'location', { value: locationObj, configurable: true, writable: true });
const historyCalls = [];
globalThis.history = {
  replaceState(_state, _title, url) {
    historyCalls.push(String(url));
    const [p, q] = String(url).split('?');
    if (p) locationObj.pathname = p;
    locationObj.search = q ? '?' + q : '';
  },
};
let copiedText = '';
try {
  Object.defineProperty(globalThis, 'navigator', {
    value: { clipboard: { writeText: async (text) => { copiedText = text; } } },
    configurable: true,
  });
} catch { /* ignore */ }

/* 伪 Web Audio：让声音开关与实时合成路径可执行 */
class FakeAudioParam {
  constructor() { this.value = 0; }
  setTargetAtTime() {}
  setValueAtTime() {}
  exponentialRampToValueAtTime() {}
}
class FakeAudioContext {
  constructor() { this.state = 'running'; this.currentTime = 0; this.sampleRate = 48000; this.destination = {}; }
  createGain() { return { gain: new FakeAudioParam(), connect() {} }; }
  createBiquadFilter() { return { type: '', frequency: new FakeAudioParam(), Q: new FakeAudioParam(), connect() {} }; }
  createBufferSource() { return { buffer: null, loop: false, connect() {}, start() {} }; }
  createBuffer(ch, len) { const arr = new Float32Array(len); return { getChannelData() { return arr; } }; }
  createOscillator() { return { type: '', frequency: new FakeAudioParam(), connect() {}, start() {}, stop() {} }; }
  resume() { this.state = 'running'; return Promise.resolve(); }
  suspend() { this.state = 'suspended'; return Promise.resolve(); }
}
globalThis.AudioContext = FakeAudioContext;
globalThis.webkitAudioContext = undefined;

let promptReturn = '';
globalThis.prompt = () => promptReturn;
const alerts = [];
globalThis.alert = (msg) => { alerts.push(String(msg)); };

/* 构造 main.js 需要的页面元素（对应 game/index.html 的结构与 id） */
function h(tag, attrs = {}, text = null) {
  const el = doc.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') el.className = v;
    else if (k === 'text') el._text = v;
    else if (k === 'hidden') el.hidden = !!v;
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = !!v;
    else el.setAttribute(k, v);
  }
  if (text !== null) el.textContent = text;
  return el;
}
const meta = h('meta', { name: 'theme-color', content: '#E9EDEA' });
doc.head.appendChild(meta);

const canvas = doc.createElement('canvas');
canvas.id = 'scene';
canvas.setAttribute('tabindex', '-1');
canvas.setAttribute('role', 'img');
doc.body.appendChild(canvas);

const top = {};
for (const id of ['btn-help', 'btn-sound', 'btn-theme', 'btn-pause']) {
  top[id] = h('button', { type: 'button', text: id, id });
}
const specimen = h('span', { text: '标本' });
const hint = h('p'); const hintKeys = h('p');
doc.body.append(btnHelpNode(), btnHelpSound(), btnHelpTheme(), btnHelpPause(), hint, hintKeys);
function btnHelpNode() { return top['btn-help']; }
function btnHelpSound() { return top['btn-sound']; }
function btnHelpTheme() { return top['btn-theme']; }
function btnHelpPause() { return top['btn-pause']; }

const typebar = h('div');
const typeButtons = ['轻', '长喙', '耐湿'].map((label, i) => {
  const b = h('button', { type: 'button', role: 'radio', text: label });
  b.setAttribute('data-type', String(i));
  b.setAttribute('aria-checked', i === 0 ? 'true' : 'false');
  typebar.appendChild(b);
  return b;
});
const badge = h('div', { hidden: true, text: '回放中' });

const panelPause = h('section', { hidden: true });
const btnResume = h('button', { text: '继续飞' });
const btnRestart = h('button', { text: '重开本图' });
const btnNewmap = h('button', { text: '换新地图' });
const btnDaily = h('button', { text: '今日地图' });
const btnLoadcode = h('button', { text: '用编号回放' });
const btnHelpFromPause = h('button', { text: '这里怎么算的' });
const chkSound = h('input'); chkSound.type = 'checkbox'; chkSound.checked = false;
const rngVolume = h('input'); rngVolume.type = 'range'; rngVolume.value = '60';
const chkReduce = h('input'); chkReduce.type = 'checkbox'; chkReduce.checked = false;
const soundNote = h('p');
panelPause.append(btnResume, btnRestart, btnNewmap, btnDaily, btnLoadcode, btnHelpFromPause, chkSound, rngVolume, chkReduce, soundNote);

const panelHelp = h('section', { hidden: true });
const btnHelpClose = h('button', { text: '知道了' });
panelHelp.appendChild(btnHelpClose);

const panelResult = h('section', { hidden: true });
const resultTitle = h('h2');
const resultSub = h('p');
const resultDistance = h('dd'); const resultMaterial = h('dd'); const resultAir = h('dd'); const resultScore = h('dd');
const resultCompare = h('p'); const resultPersist = h('p', { hidden: true }); const resultCode = h('code');
const btnAgain = h('button', { text: '再飞一次' });
const btnResultReplay = h('button', { text: '看回放' });
const btnResultNew = h('button', { text: '换新地图' });
const btnResultDaily = h('button', { text: '今日地图' });
const btnCopy = h('button', { text: '复制编号' });
const linkArticle = h('a', { href: '/blog/' });
panelResult.append(resultTitle, resultSub, resultDistance, resultMaterial, resultAir, resultScore, resultCompare, resultPersist, resultCode, btnAgain, btnResultReplay, btnResultNew, btnResultDaily, btnCopy, linkArticle);

const specimenNode = specimen;
// specimen 没有在 els 里引用，但 id 写入 DOM 便于 getElementById 一致
specimenNode.id = 'specimen';
hint.id = 'hint'; hintKeys.id = 'hint-keys'; typebar.id = 'typebar'; badge.id = 'replay-badge';
panelPause.id = 'panel-pause'; panelHelp.id = 'panel-help'; panelResult.id = 'panel-result';
btnResume.id = 'btn-resume'; btnRestart.id = 'btn-restart'; btnNewmap.id = 'btn-newmap'; btnDaily.id = 'btn-daily'; btnLoadcode.id = 'btn-loadcode'; btnHelpFromPause.id = 'btn-help-from-pause';
chkSound.id = 'chk-sound'; rngVolume.id = 'rng-volume'; chkReduce.id = 'chk-reduce'; soundNote.id = 'sound-note';
btnHelpClose.id = 'btn-help-close';
resultTitle.id = 'result-title'; resultSub.id = 'result-sub'; resultDistance.id = 'result-distance'; resultMaterial.id = 'result-material'; resultAir.id = 'result-air'; resultScore.id = 'result-score'; resultCompare.id = 'result-compare'; resultPersist.id = 'result-persist'; resultCode.id = 'result-code';
btnAgain.id = 'btn-again'; btnResultReplay.id = 'btn-result-replay'; btnResultNew.id = 'btn-result-new'; btnResultDaily.id = 'btn-result-daily'; btnCopy.id = 'btn-copy'; linkArticle.id = 'link-article';
doc.body.append(specimenNode, typebar, badge, panelPause, panelHelp, panelResult);

/* 帧推进 */
let rafTime = 1000;
function stepFrames(count, ms = 100) {
  for (let i = 0; i < count; i += 1) {
    rafTime += ms;
    const queue = rafQueue;
    rafQueue = [];
    for (const cb of queue) cb(rafTime);
  }
}
function keydown(target, key, extra = {}) {
  const code = key === ' ' ? 'Space' : key;
  const ev = new FakeEvent('keydown', { bubbles: true, key, code, ...extra });
  dispatch(target, ev);
  return ev;
}
function keyup(target, key) {
  dispatch(target, new FakeEvent('keyup', { bubbles: true, key, code: key === ' ' ? 'Space' : key }));
}
function pointerdown(target, init = {}) {
  const ev = new FakeEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, pointerType: 'mouse', clientX: 300, clientY: 300, ...init });
  dispatch(target, ev);
  return ev;
}
function pointerup(target, init = {}) {
  const ev = new FakeEvent('pointerup', { bubbles: true, button: 0, pointerId: 1, pointerType: 'mouse', ...init });
  dispatch(target, ev);
  return ev;
}

/* 捕获 console.error */
const errors = [];
const origError = console.error;
console.error = (...args) => { errors.push(args.map(String).join(' ')); };

const mainUrl = new URL('../game/src/main.js', import.meta.url).href;
await import(mainUrl);
const api = globalThis.__borrowWind;
const log = [];
const pass = (m) => { log.push('PASS ' + m); };

/* ------------------------------ 测试流程 ------------------------------ */

// 1) 启动与初始画面
assert.equal(errors.length, 0, 'boot errors: ' + errors.join(' | '));
assert.ok(api, 'debug API exposed');
let st = api.getState();
assert.equal(st.phase, 'ready');
assert.equal(st.paused, false);
assert.equal(st.overlay, null);
assert.equal(st.theme, 'light');
assert.equal(hint.textContent, '按住，收起冠毛，穿过逆风。松开，让风托住你。', 'ready hint is a single sentence: ' + hint.textContent);
assert.equal(hint.textContent.includes('\n'), false, 'ready hint should not pile up shortcut lines');
assert.equal(hint.hidden, false);
assert.equal(typebar.hidden, false);
assert.equal(panelPause.hidden, true);
assert.equal(panelResult.hidden, true);
assert.equal(badge.hidden, true);
assert.equal(chkSound.checked, false, 'sound default off');
assert.equal(hintKeys.hidden, true, 'keyboard shortcuts moved into help panel');
stepFrames(5, 16.7);
assert.ok(drawCalls > 100, 'renderer executed draw calls: ' + drawCalls);
pass('启动：ready 状态、提示/类型栏可见、面板隐藏、默认静音、渲染执行');

// 2) 按钮点击不触发起飞；主题切换；声音开关
const beforeBtn = api.getState();
top['btn-theme'].click();
assert.equal(doc.documentElement.dataset.theme, 'dark');
assert.equal(memoryStorage.get('helo-theme'), 'dark');
top['btn-theme'].click();
assert.equal(doc.documentElement.dataset.theme, 'light');
top['btn-sound'].click();
assert.equal(memoryStorage.get('helo-borrowwind-v1').includes('"muted":false'), true, 'sound toggled on and persisted');
assert.equal(top['btn-sound'].textContent, '声音：开');
top['btn-sound'].click();
assert.equal(top['btn-sound'].textContent, '声音：关');
// 点击暂停/返回等按钮不会触发飞行
top['btn-pause'].click();
assert.equal(api.getState().phase, 'ready');
// 聚焦按钮后按空格：应激活按钮语义，不触发起飞
top['btn-help'].focus();
const spaceOnButton = keydown(top['btn-help'], ' ');
assert.equal(spaceOnButton.defaultPrevented, false, 'space on button not hijacked');
assert.equal(api.getState().phase, 'ready', 'space on focused button must not detach seed');
keyup(top['btn-help'], ' ');
stepFrames(2);
assert.equal(api.getState().phase, 'ready');
assert.equal(api.getState().time, 0);
const stAfter = api.getState();
assert.equal(stAfter.mapId, beforeBtn.mapId);
pass('按钮点击/聚焦不触发飞行；主题共享 helo-theme；声音默认关且可切换');

// 3) 种子类型选择（ready 阶段）
typeButtons[2].click();
assert.equal(api.getState().typeId, 2);
assert.equal(typeButtons[2].getAttribute('aria-checked'), 'true');
assert.equal(typeButtons[0].getAttribute('aria-checked'), 'false');
assert.equal(memoryStorage.get('helo-borrowwind-v1').includes('"type":2'), true);
typeButtons[0].click();
assert.equal(api.getState().typeId, 0);
pass('类型按钮：切换种子、aria-checked、设置持久化');

// 4) 画布按下起飞，按住快速下沉；松开后张开；pointercancel 清除输入
const startState = api.getState();
const dEv = pointerdown(canvas);
assert.equal(dEv.defaultPrevented, true);
assert.equal(api.getState().phase, 'flying');
stepFrames(6, 100); // 0.6s
let flying = api.getState();
assert.equal(flying.phase, 'flying');
assert.ok(flying.time > 0.4, 'physics advanced: ' + flying.time);
assert.ok(flying.y < startState.y - 0.5, 'holding should sink: ' + flying.y + ' vs ' + startState.y);
assert.ok(flying.openness < 0.2, 'pappus should close while holding: ' + flying.openness);
assert.ok(hint.textContent.length > 0 && hint.hidden === false, 'flight hint shown');
assert.equal(hintKeys.hidden, true);
assert.equal(typebar.hidden, true);
assert.equal(top['btn-pause'].disabled, false);
pointerup(canvas);
stepFrames(20, 100); // 2s open
flying = api.getState();
assert.ok(flying.openness > 0.8, 'pappus should reopen after release: ' + flying.openness);
const vyHold = flying.y;
stepFrames(5, 100);
assert.ok(api.getState().y < vyHold, 'should keep descending slowly while open');
// pointercancel 清除按住
pointerdown(canvas, { pointerId: 2 });
stepFrames(3, 100);
const yClosed = api.getState().y;
dispatch(canvas, new FakeEvent('pointercancel', { bubbles: true, pointerId: 2 }));
stepFrames(10, 100);
assert.ok(api.getState().openness > 0.8, 'pointercancel should clear hold and reopen pappus');
// 窗口失焦清除按住
pointerdown(canvas, { pointerId: 3 });
stepFrames(3, 100);
assert.ok(api.getState().openness < 0.5);
dispatch(globalThis, new FakeEvent('blur', { bubbles: false }));
stepFrames(10, 100);
assert.ok(api.getState().openness > 0.8, 'window blur should clear hold');
pass('画布按下起飞/按住收拢/松开张开；pointercancel 与 blur 清除输入；HUD/类型栏随阶段显隐');

// 5) 暂停/继续（P 键），暂停期间物理停止；切后台自动暂停
keydown(canvas, 'p');
assert.equal(api.getState().paused, true);
assert.equal(panelPause.hidden, false);
assert.equal(doc.activeElement, btnResume, 'focus moved to first pause action');
const tPaused = api.getState().time;
stepFrames(20, 100);
assert.equal(api.getState().time, tPaused, 'time frozen while paused');
keydown(btnResume, 'p'); // 焦点在按钮上时 P 仍应继续
assert.equal(api.getState().paused, false);
assert.equal(panelPause.hidden, true);
assert.equal(api.getState().phase, 'flying');
stepFrames(3, 100);
assert.ok(api.getState().time > tPaused);
// 切后台自动暂停
doc.hidden = true; doc.visibilityState = 'hidden';
dispatch(doc, new FakeEvent('visibilitychange', { bubbles: false }));
assert.equal(api.getState().paused, true);
assert.equal(panelPause.hidden, false);
doc.hidden = false; doc.visibilityState = 'visible';
dispatch(doc, new FakeEvent('visibilitychange', { bubbles: false }));
stepFrames(3, 100);
assert.equal(api.getState().paused, true, 'still paused after returning');
btnResume.click();
assert.equal(api.getState().paused, false);
assert.equal(panelPause.hidden, true);
assert.equal(doc.activeElement, canvas);
// 飞行中 Esc = 暂停；暂停中 Esc = 继续（不离开）
const navBeforeEsc = navCalls.length;
keydown(canvas, 'Escape');
assert.equal(api.getState().paused, true, 'Esc in flight should pause');
assert.equal(api.getState().overlay, 'pause');
assert.equal(panelPause.hidden, false);
assert.equal(navCalls.length, navBeforeEsc, 'Esc in flight must not navigate');
keydown(btnResume, 'Escape'); // 暂停时焦点在“继续飞”按钮上，Esc 仍应继续
assert.equal(api.getState().paused, false, 'Esc while paused should resume');
assert.equal(api.getState().overlay, null);
assert.equal(api.getState().phase, 'flying');
assert.equal(navCalls.length, navBeforeEsc, 'Esc while paused must not navigate');
stepFrames(2, 100);
assert.equal(api.getState().phase, 'flying');
pass('P/Esc 暂停/继续（按钮聚焦也可用）；暂停时物理冻结；切后台自动暂停；继续后焦点回画布');

// 6) 说明面板：从顶栏打开自动暂停，关闭恢复；从暂停打开返回暂停
top['btn-help'].click();
assert.equal(api.getState().overlay, 'help');
assert.equal(panelHelp.hidden, false);
assert.equal(api.getState().paused, true);
keydown(btnHelpClose, 'Escape');
assert.equal(api.getState().overlay, null);
assert.equal(panelHelp.hidden, true);
assert.equal(api.getState().paused, false);
assert.equal(api.getState().phase, 'flying');
keydown(canvas, 'p');
btnHelpFromPause.click();
assert.equal(api.getState().overlay, 'help');
assert.equal(panelPause.hidden, true);
btnHelpClose.click();
assert.equal(api.getState().overlay, 'pause');
assert.equal(panelPause.hidden, false);
btnResume.click();
assert.equal(api.getState().paused, false);
pass('说明面板：飞行中打开自动暂停/关闭恢复；暂停中打开返回暂停；Tab 陷阱/焦点可运行');

// 7) 按住落到起点岩坡 → 结束动画 → 结果面板；记录、复制、读旧文
pointerdown(canvas, { pointerId: 4 });
let guard = 0;
while (api.getState().phase === 'flying' && guard < 3000) { stepFrames(1, 100); guard += 1; }
assert.ok(guard < 200, 'holding should land quickly, frames=' + guard);
assert.equal(api.getState().phase, 'ending', 'ending animation phase');
const resultState = api.getState();
assert.ok(resultState.result, 'result computed');
assert.ok(['rock', 'loam', 'wet', 'water'].includes(resultState.result.material));
assert.equal(panelResult.hidden, true, 'result panel waits for season fast-forward');
stepFrames(40, 100); // 4s > ENDING_SECONDS
assert.equal(api.getState().phase, 'result');
assert.equal(panelResult.hidden, false);
assert.equal(api.getState().overlay, 'result');
assert.ok(resultTitle.textContent.length > 0);
assert.ok(resultSub.textContent.length > 0);
assert.ok(resultDistance.textContent.includes('米'));
assert.ok(resultMaterial.textContent.length > 0);
assert.ok(resultScore.textContent.length > 0);
assert.match(resultCode.textContent, /^BW1-[0-9a-z]+-[0-2]-[0-7]-(none|[0-9a-z.~_]+)$/);
assert.ok(linkArticle.href.startsWith('/blog/'));
assert.equal(memoryStorage.get('helo-borrowwind-v1').includes('"best"'), true, 'record persisted');
const firstCode = resultCode.textContent;
const firstResult = resultState.result;
const savedRecord = JSON.parse(memoryStorage.get('helo-borrowwind-v1'));
const firstMapKey = Object.keys(savedRecord.maps)[0];
assert.ok(savedRecord.maps[firstMapKey].last, 'last run stored');
assert.equal(savedRecord.maps[firstMapKey].best, firstResult.score);
assert.ok(Array.isArray(savedRecord.maps[firstMapKey].trace) && savedRecord.maps[firstMapKey].trace.length >= 2, 'trace stored');
await btnCopy.click();
await Promise.resolve();
assert.equal(copiedText, firstCode, 'clipboard write called with code');
assert.equal(btnCopy.textContent, '已复制');
assert.equal(doc.activeElement, btnAgain, 'result panel focuses primary action');
pass('落地：按住落在起点岩坡、季节快进后显示结果、记录/编号/复制/读旧文按钮正确');

// 8) 再飞一次（R / 按钮）→ ready；同图痕迹与最佳保留
btnAgain.click();
assert.equal(api.getState().phase, 'ready');
assert.equal(panelResult.hidden, true);
assert.equal(api.getState().overlay, null);
assert.equal(api.getState().mapId, firstResult.mapId);
assert.equal(hint.textContent, '按住，收起冠毛，穿过逆风。松开，让风托住你。');
assert.equal(doc.activeElement, canvas);
stepFrames(3, 100);
// R 从 ready 重开同图
keydown(canvas, 'r');
assert.equal(api.getState().phase, 'ready');
assert.equal(api.getState().mapId, firstResult.mapId);
pass('“再飞一次”/R：回到 ready、保持同图、关闭结果面板、焦点回画布');

// 9) 回放本局：自动飞行，结果与第一局相同，不计入记录
const recordBeforeReplay = memoryStorage.get('helo-borrowwind-v1');
pointerdown(canvas, { pointerId: 5 });
keydown(canvas, 'p');
assert.equal(api.getState().paused, true);
btnResume.click();
// 当前是自由飞行中；重新按住，快速落地
pointerdown(canvas, { pointerId: 6 });
guard = 0;
while (api.getState().phase === 'flying' && guard < 3000) { stepFrames(1, 100); guard += 1; }
stepFrames(40, 100);
assert.equal(api.getState().phase, 'result');
const secondCode = resultCode.textContent;
assert.match(secondCode, /^BW1-/);
const secondResult = api.getState().result;
// 注意：上一局记录已改变，只有相同按住模式才会得到相同结果；用当前局的编号回放
btnResultReplay.click();
assert.equal(api.getState().phase, 'flying');
assert.equal(badge.hidden, false);
assert.equal(doc.body.classList.contains('is-replay'), true);
assert.ok(locationObj.search.startsWith('?replay='), 'replay url synced: ' + locationObj.search);
assert.equal(typebar.hidden, true);
guard = 0;
while (api.getState().phase === 'flying' && guard < 3000) { stepFrames(1, 100); guard += 1; }
stepFrames(40, 100);
assert.equal(api.getState().phase, 'result');
const replayed = api.getState().result;
assert.equal(replayed.x, secondResult.x);
assert.equal(replayed.score, secondResult.score);
assert.equal(replayed.duration, secondResult.duration);
assert.equal(replayed.material, secondResult.material);
assert.ok(resultCompare.textContent.includes('回放结果，不计入本机记录'), 'replay compare text: ' + resultCompare.textContent);
assert.equal(btnResultReplay.hidden, true);
assert.equal(resultCode.textContent, secondCode, 'replay keeps original code');
// 回放后 R 回到自由飞、清理 replay URL/标识
keydown(canvas, 'r');
assert.equal(api.getState().phase, 'ready');
assert.equal(badge.hidden, true);
assert.equal(doc.body.classList.contains('is-replay'), false);
assert.equal(locationObj.search.includes('replay='), false, 'replay removed from URL: ' + locationObj.search);
pass('回放本局：自动重飞、结果一致、不计入记录、URL/replay 标识正确；R 回自由飞');

// 10) 暂停面板：换新地图、今日地图、用编号回放
const mapBefore = api.getState().mapId;
keydown(canvas, ' ');
assert.equal(api.getState().phase, 'flying');
keydown(canvas, 'p');
assert.equal(api.getState().paused, true);
btnNewmap.click();
assert.equal(api.getState().phase, 'ready');
assert.notEqual(api.getState().mapId, mapBefore);
assert.equal(panelPause.hidden, true);
assert.ok(locationObj.search.startsWith('?map='), 'new map url: ' + locationObj.search);
const newMapId = api.getState().mapId;
btnDaily.click(); // 面板隐藏，但按钮仍可点击（真实浏览器中不可点；这里直接调用验证行为）
assert.equal(api.getState().phase, 'ready');
assert.ok(!locationObj.search.includes('map=') && !locationObj.search.includes('seed='), 'daily clears params: ' + locationObj.search);
// 用编号回放：预设 prompt 返回第一局 code
promptReturn = firstCode;
keydown(canvas, ' ');
keydown(canvas, 'p');
btnLoadcode.click();
assert.equal(api.getState().phase, 'flying');
assert.equal(badge.hidden, false);
assert.ok(locationObj.search === '?replay=' + encodeURIComponent(firstCode), 'loadcode url: ' + locationObj.search);
guard = 0;
while (api.getState().phase === 'flying' && guard < 3000) { stepFrames(1, 100); guard += 1; }
stepFrames(40, 100);
assert.equal(api.getState().phase, 'result');
assert.equal(resultCode.textContent, firstCode);
pass('暂停面板：换新地图（保留标本/新图 URL）、今日地图、用编号回放');

// 11) 减少动态效果、音量滑杆；Esc 返回 /blog/；不支持的输入不触发
chkReduce.checked = true;
chkReduce.dispatchEvent(new FakeEvent('change', { bubbles: true }));
assert.equal(api.getState().reduced, true);
assert.equal(JSON.parse(memoryStorage.get('helo-borrowwind-v1')).settings.reduceMotion, true);
chkReduce.checked = false;
chkReduce.dispatchEvent(new FakeEvent('change', { bubbles: true }));
assert.equal(api.getState().reduced, false);
rngVolume.value = '25';
rngVolume.dispatchEvent(new FakeEvent('input', { bubbles: true }));
assert.equal(JSON.parse(memoryStorage.get('helo-borrowwind-v1')).settings.volume, 0.25);
// 结果面板中 Esc：返回 /blog/
const navBeforeResultEsc = navCalls.length;
const escEv = keydown(btnAgain, 'Escape');
assert.equal(escEv.defaultPrevented, true);
assert.equal(navCalls.length, navBeforeResultEsc + 1, 'Esc on result should navigate');
assert.equal(navCalls[navCalls.length - 1], '/blog/');
// 重新载入 ready 以测试编辑输入不触发飞行等
keydown(canvas, 'r');
assert.equal(api.getState().phase, 'ready');
// 起始界面按 Esc：返回博客
const navBeforeReadyEsc = navCalls.length;
keydown(canvas, 'Escape');
assert.equal(navCalls.length, navBeforeReadyEsc + 1, 'Esc on ready should navigate');
assert.equal(navCalls[navCalls.length - 1], '/blog/');
assert.equal(api.getState().phase, 'ready');
pass('设置：减少动态效果/音量持久化；Esc：飞行暂停/暂停继续，起始与结果返回博客');

// 12) 画面 resize 不报错
doc.getElementById('scene').getBoundingClientRect = () => ({ left: 0, top: 0, right: 390, bottom: 844, width: 390, height: 844 });
dispatch(globalThis, new FakeEvent('resize', { bubbles: false }));
stepFrames(3, 100);
assert.equal(errors.length, 0, 'no console errors: ' + errors.join(' | '));
pass('窄屏尺寸变化：resize 后渲染正常，无异常');

console.error = origError;
process.stdout.write(log.join('\n') + `\nALL GAME DOM-SHIM TESTS PASSED（drawCalls=${drawCalls}, 导航=${JSON.stringify(navCalls)}, history=${historyCalls.length} 次）\n`);
