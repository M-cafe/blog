/**
 * Helo 博客普通页交互模块（/blog/interact.js，ES module，无依赖，注入即初始化）。
 *
 * 1. 响应式搜索：点击 [data-search] 或按 / 打开原生 <dialog>；首次打开时按需请求
 *    /blog/search.json（数组 [{url,title,date,category,tags,text}]）。
 * 2. 图片灯箱：点击或键盘 Enter/Space 触发 .prose img 与 img[data-zoom]。先显示页面里已有的
 *    预览图，再在后台换成 data-original 原图；点图放大到约 2.5 倍，可拖动平移。
 *    只加载同源图片。
 *
 * 样式变量（由站点在根元素定义，这里带浅色回退）：
 *   --paper  --ink  --muted  --accent  --rule  --yellow  --title
 * 所有动态文本均通过 textContent / createTextNode 插入，不拼接 HTML。
 */

const MODULE_URL = import.meta.url;
const BASE_URL = new URL('./', MODULE_URL);
const BASE_PATH = BASE_URL.pathname.endsWith('/') ? BASE_URL.pathname : BASE_URL.pathname + '/';
const SEARCH_INDEX_URL = new URL('search.json', BASE_URL).href;
const ARCHIVE_URL = BASE_PATH + 'archives/';
const MAX_RESULTS = 30;

/* ------------------------------------------------------------------ */
/* 纯函数区：不依赖 DOM，可在 Node 中单独测试                          */
/* ------------------------------------------------------------------ */

/** 把查询拆成小写词项（中文连续片段保持完整；空白分隔多词为 AND 关系）。 */
export function tokenizeQuery(query) {
  const raw = String(query ?? '').trim().toLowerCase();
  if (!raw) return [];
  return Array.from(new Set(raw.split(/\s+/).filter(Boolean)));
}

/** 转义正则元字符。 */
export function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 校验并解析搜索索引里的 URL：只接受同源且位于本站子路径（/blog/）下的地址。
 * 返回站内根相对路径（/blog/...），非法则返回 null。
 */
export function safeEntryUrl(raw, base = BASE_URL, basePath = BASE_PATH) {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  if (!value) return null;
  try {
    const url = new URL(value, base);
    if (url.origin !== base.origin) return null;
    if (!url.pathname.startsWith(basePath)) return null;
    return url.pathname + url.search + url.hash;
  } catch {
    return null;
  }
}

/** 把 search.json 的原始数组清洗成内部条目；丢弃非法 URL 或缺标题的项。 */
export function normalizeEntries(raw, base = BASE_URL, basePath = BASE_PATH) {
  if (!Array.isArray(raw)) return [];
  const entries = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const title = typeof item.title === 'string' ? item.title.trim() : '';
    const url = safeEntryUrl(item.url, base, basePath);
    if (!title || !url) continue;
    const text = typeof item.text === 'string' ? item.text : '';
    const date = typeof item.date === 'string' ? item.date.trim() : '';
    const category = typeof item.category === 'string' ? item.category.trim() : '';
    const tags = Array.isArray(item.tags)
      ? item.tags.filter((tag) => typeof tag === 'string' && tag.trim()).map((tag) => tag.trim())
      : [];
    entries.push({
      url,
      title,
      date,
      category,
      tags,
      text,
      _search: {
        title: title.toLowerCase(),
        text: text.toLowerCase(),
        meta: (category + ' ' + tags.join(' ')).toLowerCase(),
        all: (title + '\n' + text + '\n' + category + '\n' + tags.join(' ')).toLowerCase(),
      },
    });
  }
  return entries;
}

function countOccurrences(haystack, needle) {
  if (!needle) return 0;
  let count = 0;
  let index = 0;
  while (count < 50) {
    const found = haystack.indexOf(needle, index);
    if (found === -1) break;
    count += 1;
    index = found + needle.length;
  }
  return count;
}

/**
 * 在已归一化条目中搜索：标题、正文、分类、标签均参与；中文按连续子串匹配，
 * 空白分隔的多词要求全部命中（AND）。返回 { tokens, total, results }。
 */
export function searchEntries(entries, query, limit = MAX_RESULTS) {
  const tokens = tokenizeQuery(query);
  if (!tokens.length || !Array.isArray(entries)) return { tokens, total: 0, results: [] };
  const matched = [];
  entries.forEach((entry, order) => {
    const search = entry && entry._search
      ? entry._search
      : {
          title: String(entry?.title ?? '').toLowerCase(),
          text: String(entry?.text ?? '').toLowerCase(),
          meta: [entry?.category ?? '', ...(Array.isArray(entry?.tags) ? entry.tags : [])].join(' ').toLowerCase(),
          all: [entry?.title ?? '', entry?.text ?? '', entry?.category ?? '', ...(Array.isArray(entry?.tags) ? entry.tags : [])].join('\n').toLowerCase(),
        };
    let score = 0;
    for (const token of tokens) {
      if (!search.all.includes(token)) return;
      score += countOccurrences(search.title, token) * 12;
      score += countOccurrences(search.meta, token) * 5;
      score += Math.min(countOccurrences(search.text, token), 8);
    }
    const joined = tokens.join(' ');
    if (search.title === joined) score += 30;
    else if (tokens.every((token) => search.title.includes(token))) score += 8;
    matched.push({ entry, score, order });
  });
  matched.sort((a, b) => b.score - a.score || a.order - b.order);
  const max = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : MAX_RESULTS;
  return { tokens, total: matched.length, results: matched.slice(0, max).map((row) => row.entry) };
}

/** 摘要里不显示公式源码；搜索本身仍使用完整文本。 */
export function stripMath(text) {
  return String(text ?? '')
    .replace(/\$\$[\s\S]*?\$\$|\$[^$]*\$/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 取正文中首个命中附近的片段（命中词前留约 12 字）；无命中则取开头；超出长度加省略号。 */
export function makeSnippet(text, tokens, maxLength = 60) {
  const source = stripMath(text);
  if (!source) return '';
  const max = Number.isFinite(maxLength) && maxLength > 0 ? Math.floor(maxLength) : 60;
  if (source.length <= max) return source;
  const lower = source.toLowerCase();
  let hit = -1;
  for (const token of tokens || []) {
    if (!token) continue;
    const index = lower.indexOf(token);
    if (index >= 0 && (hit < 0 || index < hit)) hit = index;
  }
  const start = hit < 0 ? 0 : Math.max(0, Math.min(hit - 12, source.length - max));
  const end = start + max;
  return (start > 0 ? '…' : '') + source.slice(start, end).trim() + (end < source.length ? '…' : '');
}

/** 标题和可见正文都没有某个词、而标签里有时，返回这些标签，好让人看懂为什么会命中。 */
export function explainingTags(entry, tokens) {
  const visible = (String(entry?.title ?? '') + '\n' + stripMath(entry?.text)).toLowerCase();
  const missing = (tokens || []).filter((token) => token && !visible.includes(token));
  return (Array.isArray(entry?.tags) ? entry.tags : [])
    .filter((tag) => missing.some((token) => tag.toLowerCase().includes(token)));
}

/** 按首次出现顺序去重分类名，供无结果时列出分类入口。 */
export function uniqueCategories(entries) {
  const seen = new Set();
  const categories = [];
  for (const entry of entries || []) {
    const category = typeof entry?.category === 'string' ? entry.category.trim() : '';
    if (category && !seen.has(category)) {
      seen.add(category);
      categories.push(category);
    }
  }
  return categories;
}

/* ------------------------------------------------------------------ */
/* 浏览器端                                                           */
/* ------------------------------------------------------------------ */

/**
 * 把 text 安全地写入 parent，并用 <mark> 包住命中词项。
 * 只创建文本节点与 mark 元素，不使用 innerHTML。
 */
function appendHighlighted(parent, text, tokens) {
  const source = String(text ?? '');
  const terms = Array.from(new Set((tokens || []).filter((token) => typeof token === 'string' && token.length > 0)))
    .sort((a, b) => b.length - a.length);
  if (!source) return;
  if (!terms.length) {
    parent.appendChild(document.createTextNode(source));
    return;
  }
  const pattern = new RegExp('(' + terms.map(escapeRegExp).join('|') + ')', 'gi');
  let lastIndex = 0;
  let match;
  while ((match = pattern.exec(source)) !== null) {
    if (match[0] === '') {
      pattern.lastIndex += 1;
      continue;
    }
    if (match.index > lastIndex) {
      parent.appendChild(document.createTextNode(source.slice(lastIndex, match.index)));
    }
    const mark = document.createElement('mark');
    mark.textContent = match[0];
    parent.appendChild(mark);
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < source.length) {
    parent.appendChild(document.createTextNode(source.slice(lastIndex)));
  }
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

function restrictFocus(target) {
  try {
    target.focus({ preventScroll: true });
  } catch {
    try { target.focus(); } catch { /* ignore */ }
  }
}

function isEditableTarget(target) {
  if (!(target instanceof Element)) return false;
  if (target.isContentEditable) return true;
  return Boolean(target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="textbox"]'));
}

function injectStyles() {
  if (document.getElementById('helo-interact-style')) return;
  const style = document.createElement('style');
  style.id = 'helo-interact-style';
  style.textContent = `
dialog.helo-search,
dialog.helo-lightbox {
  --_hl-paper: var(--paper, #E9EDEA);
  --_hl-ink: var(--ink, #1D2B30);
  --_hl-muted: var(--muted, #4C5F65);
  --_hl-accent: var(--accent, #155B70);
  --_hl-rule: var(--rule, #B4C0BE);
  --_hl-yellow: var(--yellow, #E3AC1B);
  --_hl-title: var(--title, FangSong, STFangsong, serif);
  font: inherit;
  color: var(--_hl-ink);
  -webkit-tap-highlight-color: transparent;
}
dialog.helo-search *,
dialog.helo-lightbox * { box-sizing: border-box; }
dialog.helo-search [hidden],
dialog.helo-lightbox [hidden] { display: none !important; }
.helo-sr-only {
  position: absolute !important;
  width: 1px; height: 1px;
  padding: 0; margin: -1px;
  overflow: hidden; clip: rect(0 0 0 0); clip-path: inset(50%);
  white-space: nowrap; border: 0;
}
dialog.helo-search {
  /* --_top 与 --_vh 由脚本按可视视口更新，软键盘弹出时对话框仍留在可见区 */
  width: min(42rem, calc(100vw - 1.5rem));
  max-width: none;
  max-height: min(calc(var(--_vh, 100dvh) * .8), 44rem);
  margin: calc(var(--_top, 0px) + var(--_vh, 100dvh) * .12) auto auto;
  padding: 0;
  /* 一张裁过的纸，不是圆角卡片：边缘略有不齐，没有描边和投影 */
  border: 0;
  border-radius: 0;
  clip-path: polygon(.6% 1.4%, 99.2% 0%, 100% 3%, 99.6% 97.4%, 98% 100%, 1.2% 99%, 0% 96.2%, .3% 4%);
  background: var(--_hl-paper);
  color: var(--_hl-ink);
  overflow: hidden;
}
dialog.helo-search[open] { display: flex; flex-direction: column; }
dialog.helo-search::backdrop { background: rgba(9, 14, 18, .62); }
.helo-search__bar {
  display: flex; align-items: center; gap: .5rem;
  flex: 0 0 auto;
  padding: .7rem .8rem;
  border-bottom: 1px solid rgba(76, 95, 101, .28);
  border-bottom-color: color-mix(in srgb, var(--_hl-muted) 28%, transparent);
}
.helo-search__input {
  flex: 1 1 auto; min-width: 0;
  font: inherit; font-size: 16px; font-size: max(16px, 1rem); line-height: 1.5;
  padding: .55rem .1rem;
  color: var(--_hl-ink);
  background: transparent;
  border: 0;
  border-bottom: 1.5px solid rgba(76, 95, 101, .55);
  border-bottom-color: color-mix(in srgb, var(--_hl-muted) 60%, transparent);
  border-radius: 0;
  outline: none;
  -webkit-appearance: none; appearance: none;
}
.helo-search__input::-webkit-search-cancel-button { display: none; }
.helo-search__input::placeholder { color: var(--_hl-muted); opacity: .85; }
.helo-search__input:focus-visible {
  border-bottom-color: var(--_hl-accent);
  outline: 2px solid var(--_hl-accent);
  outline-offset: 3px;
}
.helo-search__close,
.helo-lightbox__btn {
  position: relative;
  z-index: 0;
  display: inline-flex; align-items: center; justify-content: center;
  flex: 0 0 auto;
  min-width: 44px; min-height: 44px;
  padding: 0 .7rem;
  font: inherit; font-size: 1rem; line-height: 1.4;
  color: inherit;
  background: transparent;
  border: 0;
  border-radius: 0;
  cursor: pointer;
}
/* 水彩底形放在伪元素上：按钮本体若被 clip-path 裁着，键盘焦点环会一起被剪掉 */
.helo-search__close::before,
.helo-lightbox__btn::before {
  content: ""; position: absolute; inset: 0; z-index: -1;
  background: transparent;
  clip-path: polygon(5% 9%, 95% 3%, 100% 42%, 96% 95%, 48% 100%, 3% 93%, 0% 44%, 4% 14%);
}
@media (hover: hover) {
.helo-search__close:hover::before,
.helo-lightbox__btn:hover::before {
  background: rgba(227, 172, 27, .34);
  background: color-mix(in srgb, var(--_hl-yellow) 34%, transparent);
}
}
.helo-search__close:focus-visible,
.helo-lightbox__btn:focus-visible {
  outline: 2px solid var(--_hl-accent);
  /* 弹层自身有裁边，焦点环画在内侧才不会被剪掉 */
  outline-offset: -3px;
}
.helo-search__link:focus-visible,
.helo-search__cat-link:focus-visible,
.helo-search__retry:focus-visible,
.helo-lightbox__original:focus-visible,
.helo-lightbox__link:focus-visible {
  outline: 2px solid var(--_hl-accent);
  outline-offset: 2px;
}
.helo-search__body {
  display: flex; flex-direction: column;
  flex: 1 1 auto; min-height: 0;
  overflow: hidden;
}
.helo-search__status {
  margin: 0;
  padding: .65rem .9rem .35rem;
  flex: 0 0 auto;
  font-size: .85rem; line-height: 1.6;
  color: var(--_hl-muted);
}
.helo-search__status:empty { display: none; }
.helo-search__results {
  flex: 1 1 auto; min-height: 0;
  margin: 0;
  padding: .25rem .5rem .6rem;
  overflow-y: auto;
  overscroll-behavior: contain;
}
.helo-search__link {
  display: block;
  padding: .6rem .65rem .6rem .85rem;
  color: inherit;
  text-decoration: none;
  border-radius: 0;
}
.helo-search__link:focus-visible { outline-offset: -2px; }
.helo-search__link.is-active,
.helo-search__link:focus-visible {
  box-shadow: inset 3px 0 0 var(--_hl-yellow);
  background: rgba(76, 95, 101, .08);
  background: color-mix(in srgb, var(--_hl-muted) 8%, transparent);
}
@media (hover: hover) {
  .helo-search__link:hover {
    background: rgba(76, 95, 101, .08);
    background: color-mix(in srgb, var(--_hl-muted) 8%, transparent);
  }
}
.helo-search__title {
  display: block;
  font-family: var(--_hl-title);
  font-size: 21px; font-weight: 400; line-height: 1.45;
  overflow-wrap: anywhere;
}
.helo-search__meta {
  display: block;
  margin-top: .12rem;
  font-size: .8rem; line-height: 1.5;
  color: var(--_hl-muted);
}
.helo-search__snippet {
  display: block;
  margin-top: .25rem;
  font-size: .88rem; line-height: 1.65;
  color: var(--_hl-muted);
  overflow-wrap: anywhere;
}
@media (max-width: 600px) {
  .helo-search__snippet {
    display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2;
    overflow: hidden;
  }
}
.helo-search mark {
  background: transparent;
  color: inherit;
  text-decoration: underline;
  text-decoration-color: var(--_hl-accent);
  text-decoration-thickness: 2px;
  text-underline-offset: .16em;
}
.helo-search__empty {
  flex: 1 1 auto; min-height: 0;
  padding: .3rem .9rem .9rem;
  overflow-y: auto;
  font-size: .9rem; line-height: 1.8;
  color: var(--_hl-muted);
}
.helo-search__empty p { margin: 0 0 .5rem; }
.helo-search__cats { display: block; }
.helo-search__cat-link {
  display: inline-flex; align-items: center;
  min-width: 44px; min-height: 44px;
  margin-right: 1.1rem;
  color: var(--_hl-ink);
  text-decoration: underline;
  text-decoration-color: var(--_hl-accent);
  text-decoration-thickness: 1px;
  text-underline-offset: .28em;
}
.helo-search__cat-link:hover { text-decoration-thickness: 2px; }
.helo-search__retry {
  position: relative;
  display: inline-flex; align-items: center;
  min-height: 44px;
  margin: .1rem .5rem .2rem 0;
  padding: .4rem .2rem .5rem;
  font: inherit; font-size: .86rem;
  color: var(--_hl-ink);
  background: transparent;
  border: 0;
  border-radius: 0;
  cursor: pointer;
  box-shadow: none;
}
/* 一道抖动的墨线代替描边 */
.helo-search__retry::after {
  content: ""; position: absolute; left: 0; right: 0; bottom: 7px; height: 6px;
  background: currentColor; opacity: .58;
  clip-path: polygon(0% 42%, 14% 18%, 38% 52%, 61% 22%, 82% 55%, 100% 30%, 99% 62%, 78% 84%, 55% 58%, 31% 88%, 9% 60%, 1% 74%);
}
.helo-search__retry:hover { color: var(--_hl-accent); }
.helo-search__retry:hover::after { opacity: .85; }
.helo-search__footer {
  flex: 0 0 auto;
  padding: .5rem .9rem;
  border-top: 1px solid rgba(76, 95, 101, .25);
  border-top-color: color-mix(in srgb, var(--_hl-muted) 25%, transparent);
  font-size: .78rem; line-height: 1.5;
  color: var(--_hl-muted);
}

dialog.helo-lightbox {
  width: 100vw;
  height: 100vh;
  height: 100dvh;
  max-width: none;
  max-height: none;
  margin: 0;
  padding: 0;
  border: 0;
  background: var(--_hl-paper);
  color: var(--_hl-ink);
  overflow: hidden;
}
dialog.helo-lightbox[open] { display: flex; flex-direction: column; }
dialog.helo-lightbox::backdrop { background: rgba(9, 14, 18, .85); }
.helo-lightbox__bar {
  display: flex; align-items: center; gap: .25rem;
  flex: 0 0 auto;
  padding: .3rem .4rem .3rem .9rem;
  padding-top: max(.3rem, env(safe-area-inset-top));
  border-bottom: 1px solid var(--_hl-rule);
}
.helo-lightbox__original {
  display: inline-flex; align-items: center;
  min-height: 44px;
  margin-right: auto;
  color: var(--_hl-accent);
  text-underline-offset: .28em;
}
.helo-lightbox__zoom { margin-left: auto; }
.helo-lightbox__stage {
  position: relative;
  flex: 1 1 auto; min-height: 0; min-width: 0;
  display: flex;
  overflow: hidden;
  background: rgba(0, 0, 0, .04);
  touch-action: pinch-zoom;
}
.helo-lightbox__stage.is-zoomed {
  overflow: auto;
  overscroll-behavior: contain;
  -webkit-overflow-scrolling: touch;
  touch-action: pan-x pan-y pinch-zoom;
}
.helo-lightbox__stage.is-dragging { cursor: grabbing; user-select: none; }
.helo-lightbox__stage:focus-visible { outline: 2px solid var(--_hl-accent); outline-offset: -2px; }
.helo-lightbox__img {
  display: block;
  flex: none;
  max-width: none;
  max-height: none;
  margin: auto;
  user-select: none;
  -webkit-user-drag: none;
}
.is-zoomable .helo-lightbox__img { cursor: zoom-in; }
.is-zoomed .helo-lightbox__img { cursor: zoom-out; }
.is-dragging .helo-lightbox__img { cursor: inherit; }
.helo-lightbox__error {
  margin: auto;
  padding: 1rem;
  max-width: 32rem;
  text-align: center;
  font-size: .95rem; line-height: 1.8;
  color: var(--_hl-muted);
}
.helo-lightbox__link {
  color: var(--_hl-ink);
  text-decoration: underline;
  text-decoration-color: var(--_hl-accent);
  text-underline-offset: .2em;
}
.helo-lightbox__foot {
  display: flex; align-items: center; gap: .25rem;
  flex: 0 0 auto;
  min-height: 56px;
  padding: .3rem .4rem;
  padding-bottom: max(.3rem, env(safe-area-inset-bottom));
  border-top: 1px solid var(--_hl-rule);
}
.helo-lightbox__info {
  flex: 1 1 auto; min-width: 0;
  max-height: 24vh;
  overflow-y: auto;
  text-align: center;
  font-size: .9rem; line-height: 1.5;
  color: var(--_hl-muted);
  overflow-wrap: anywhere;
}
.helo-lightbox__caption { margin: 0; color: var(--_hl-ink); }
.helo-lightbox__count { font-variant-numeric: tabular-nums; }
.helo-lightbox__status:not(:empty) { margin-left: .6em; }
.helo-search__input:focus-visible,
.helo-search__link:focus-visible {
  scroll-margin: 1rem;
}
img[data-zoom],
.prose img { cursor: zoom-in; }
img[data-zoom]:focus-visible,
.prose img:focus-visible {
  outline: 2px solid var(--accent, #155B70);
  outline-offset: 3px;
  border-radius: 2px;
}
@media (max-width: 600px) {
  dialog.helo-search {
    width: calc(100vw - 1rem);
    max-height: calc(var(--_vh, 100dvh) - 16px);
    margin-top: calc(var(--_top, 0px) + 8px);
  }
  .helo-search__bar { padding: .55rem .6rem; }
  .helo-search__footer { display: none; }
}
`;
  document.head.appendChild(style);
}

function initInteract() {
  let savedLock = null;

  function syncScrollLock() {
    const page = document.documentElement;
    const anyOpen = Boolean(document.querySelector('dialog.helo-search[open], dialog.helo-lightbox[open]'));
    if (anyOpen && !savedLock) {
      savedLock = { overflow: page.style.overflow, gutter: page.style.scrollbarGutter };
      // 桌面滚动条占位不消失，打开对话框时页面不会横向跳动
      if (window.innerWidth > page.clientWidth) page.style.scrollbarGutter = 'stable';
      page.style.overflow = 'hidden';
    } else if (!anyOpen && savedLock) {
      page.style.overflow = savedLock.overflow;
      page.style.scrollbarGutter = savedLock.gutter ?? '';
      savedLock = null;
    }
  }

  function restoreFocus(preferred, fallback) {
    let target = preferred && preferred.isConnected ? preferred : null;
    if (!target || target === document.body || target === document.documentElement) {
      target = fallback && fallback.isConnected ? fallback : null;
    }
    if (target && typeof target.focus === 'function') restrictFocus(target);
  }

  function isZoomable(img) {
    if (!(img instanceof Element) || img.tagName !== 'IMG') return false;
    if (img.closest('dialog.helo-lightbox, dialog.helo-search')) return false;
    return img.matches('.prose img, img[data-zoom]');
  }

  function enhanceImage(img) {
    if (!isZoomable(img)) return;
    if (!img.hasAttribute('tabindex')) img.setAttribute('tabindex', '0');
    if (!img.hasAttribute('role')) img.setAttribute('role', 'button');
    if (!img.hasAttribute('aria-label')) {
      const alt = (img.getAttribute('alt') || '').trim();
      img.setAttribute('aria-label', alt ? '放大查看图片：' + alt : '放大查看图片');
    }
  }

  function enhanceZoomableImages(root) {
    if (!root || typeof root.querySelectorAll !== 'function') return;
    if (root instanceof Element && isZoomable(root)) enhanceImage(root);
    root.querySelectorAll('.prose img, img[data-zoom]').forEach(enhanceImage);
  }

  function categoryHref(category) {
    // 与站点其余链接保持一致：中文不编码（仅转义会破坏 URL 结构的少数 ASCII 字符）。
    const safe = String(category)
      .replace(/%/g, '%25')
      .replace(/#/g, '%23')
      .replace(/\?/g, '%3F')
      .replace(/\//g, '%2F')
      .replace(/\s/g, (ch) => encodeURIComponent(ch));
    return BASE_PATH + 'categories/' + safe + '/';
  }

  /* ---------------------------- 搜索 ---------------------------- */

  const searchDialog = document.createElement('dialog');
  searchDialog.className = 'helo-search';
  searchDialog.setAttribute('aria-labelledby', 'helo-search-title');

  const searchBar = el('div', 'helo-search__bar');
  const searchHeading = el('h2', 'helo-sr-only', '搜索文章');
  searchHeading.id = 'helo-search-title';

  const searchInput = document.createElement('input');
  searchInput.type = 'search';
  searchInput.id = 'helo-search-input';
  searchInput.className = 'helo-search__input';
  searchInput.placeholder = '搜索标题、正文、分类或标签';
  searchInput.autocomplete = 'off';
  searchInput.spellcheck = false;
  searchInput.setAttribute('role', 'combobox');
  searchInput.setAttribute('aria-label', '搜索文章');
  searchInput.setAttribute('aria-expanded', 'false');
  searchInput.setAttribute('aria-controls', 'helo-search-results');
  searchInput.setAttribute('aria-autocomplete', 'list');

  const searchClose = el('button', 'helo-search__close', '关闭');
  searchClose.type = 'button';
  searchClose.setAttribute('aria-label', '关闭搜索');
  searchClose.dataset.searchClose = '';
  searchBar.append(searchHeading, searchInput, searchClose);

  const searchBody = el('div', 'helo-search__body');
  const searchStatus = el('p', 'helo-search__status');
  searchStatus.setAttribute('role', 'status');
  searchStatus.setAttribute('aria-live', 'polite');

  const searchResults = el('div', 'helo-search__results');
  searchResults.id = 'helo-search-results';
  searchResults.setAttribute('role', 'listbox');
  searchResults.setAttribute('aria-label', '搜索结果');
  searchResults.hidden = true;

  const searchEmpty = el('div', 'helo-search__empty');
  searchEmpty.hidden = true;

  searchBody.append(searchStatus, searchResults, searchEmpty);
  const searchFooter = el('div', 'helo-search__footer', 'Enter 打开 · ↑↓ 选择 · Esc 关闭');
  searchDialog.append(searchBar, searchBody, searchFooter);
  document.body.appendChild(searchDialog);

  let indexState = 'idle'; // idle | loading | ready | error
  let indexPromise = null;
  let entries = [];
  let categories = [];
  let resultsData = [];
  let activeIndex = -1;
  let searchOpener = null;
  let composing = false;

  function startLoad() {
    if (indexState === 'ready') return;
    if (indexPromise) return;
    indexState = 'loading';
    renderSearch();
    indexPromise = fetch(SEARCH_INDEX_URL, { credentials: 'same-origin', headers: { Accept: 'application/json' } })
      .then((response) => {
        if (!response.ok) throw new Error('HTTP ' + response.status);
        return response.json();
      })
      .then((raw) => {
        entries = normalizeEntries(raw);
        categories = uniqueCategories(entries);
        indexState = 'ready';
      })
      .catch(() => {
        indexState = 'error';
      })
      .finally(() => {
        indexPromise = null;
        if (searchDialog.open) renderSearch();
      });
  }

  function renderCategoryLinks(container, lead) {
    const wrap = el('p', 'helo-search__cats');
    wrap.appendChild(document.createTextNode(lead));
    if (categories.length) {
      categories.forEach((category) => {
        const link = el('a', 'helo-search__cat-link', category);
        link.href = categoryHref(category);
        wrap.appendChild(link);
      });
    } else {
      const archive = el('a', 'helo-search__cat-link', '浏览全部文章');
      archive.href = ARCHIVE_URL;
      wrap.appendChild(archive);
    }
    container.appendChild(wrap);
  }

  function renderEmptyCategories(lead) {
    searchEmpty.replaceChildren();
    searchEmpty.hidden = false;
    renderCategoryLinks(searchEmpty, lead);
  }

  function buildResultItem(entry, index, tokens) {
    const link = el('a', 'helo-search__link');
    link.href = entry.url;
    link.id = 'helo-search-option-' + index;
    link.dataset.resultIndex = String(index);
    link.setAttribute('role', 'option');
    link.setAttribute('aria-selected', 'false');

    const title = el('span', 'helo-search__title');
    appendHighlighted(title, entry.title, tokens);
    link.appendChild(title);

    const metaText = [entry.date, entry.category].filter(Boolean).join(' · ');
    const tags = explainingTags(entry, tokens);
    if (metaText || tags.length) {
      const meta = el('span', 'helo-search__meta', metaText);
      if (tags.length) {
        meta.append((metaText ? ' · ' : '') + '标签：');
        appendHighlighted(meta, tags.join('、'), tokens);
      }
      link.appendChild(meta);
    }

    const snippetText = makeSnippet(entry.text, tokens);
    if (snippetText) {
      const snippet = el('span', 'helo-search__snippet');
      appendHighlighted(snippet, snippetText, tokens);
      link.appendChild(snippet);
    }
    return link;
  }

  function updateActiveResult(shouldScroll, shouldFocusLink) {
    const options = searchResults.querySelectorAll('.helo-search__link');
    options.forEach((option, index) => {
      const active = index === activeIndex;
      option.classList.toggle('is-active', active);
      option.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    if (activeIndex >= 0 && options[activeIndex]) {
      searchInput.setAttribute('aria-activedescendant', options[activeIndex].id);
      if (shouldScroll) options[activeIndex].scrollIntoView({ block: 'nearest' });
      if (shouldFocusLink) restrictFocus(options[activeIndex]);
    } else {
      searchInput.removeAttribute('aria-activedescendant');
    }
  }

  function renderSearch() {
    const query = searchInput.value;
    activeIndex = -1;
    resultsData = [];
    searchResults.replaceChildren();
    searchEmpty.replaceChildren();
    searchResults.hidden = true;
    searchEmpty.hidden = true;
    searchInput.setAttribute('aria-expanded', 'false');
    searchInput.removeAttribute('aria-activedescendant');

    if (indexState === 'idle' || indexState === 'loading') {
      searchStatus.textContent = '正在加载搜索索引…';
      searchResults.setAttribute('aria-busy', 'true');
      return;
    }
    searchResults.removeAttribute('aria-busy');

    if (indexState === 'error') {
      searchStatus.textContent = '搜索索引加载失败，请重试。';
      searchEmpty.hidden = false;
      const retry = el('button', 'helo-search__retry', '重试');
      retry.type = 'button';
      retry.dataset.searchRetry = '';
      searchEmpty.appendChild(retry);
      renderCategoryLinks(searchEmpty, '按分类浏览：');
      return;
    }

    const { tokens, total, results: matches } = searchEntries(entries, query, MAX_RESULTS);
    if (!tokens.length) {
      searchStatus.textContent = '输入关键词，搜索标题、正文、分类和标签。';
      searchEmpty.hidden = false;
      renderCategoryLinks(searchEmpty, '按分类浏览：');
      return;
    }
    if (total === 0) {
      searchStatus.textContent = '没有找到“' + query.trim() + '”。';
      searchEmpty.hidden = false;
      renderCategoryLinks(searchEmpty, '按分类浏览：');
      return;
    }

    searchStatus.textContent = total > matches.length
      ? '找到 ' + total + ' 篇，显示前 ' + matches.length + ' 篇'
      : '找到 ' + total + ' 篇';
    resultsData = matches;
    searchResults.hidden = false;
    searchEmpty.hidden = true;
    searchResults.scrollTop = 0;
    searchInput.setAttribute('aria-expanded', 'true');
    matches.forEach((entry, index) => searchResults.appendChild(buildResultItem(entry, index, tokens)));
    // 不预选；按方向键后才高亮，直接按 Enter 仍打开第一条
  }

  // 软键盘会缩小可视视口，对话框的位置和高度跟着它走
  const viewport = window.visualViewport;
  function fitSearch() {
    if (!viewport || !searchDialog.open || viewport.scale > 1.05) return;
    searchDialog.style.setProperty('--_vh', Math.round(viewport.height) + 'px');
    searchDialog.style.setProperty('--_top', Math.max(0, Math.round(viewport.offsetTop)) + 'px');
  }
  viewport?.addEventListener('resize', fitSearch);
  viewport?.addEventListener('scroll', fitSearch);

  function closeSearch() {
    if (!searchDialog.open) return;
    searchDialog.close();
    syncScrollLock();
  }

  function openSearch(trigger) {
    searchOpener = trigger instanceof Element
      ? trigger
      : (document.activeElement instanceof Element ? document.activeElement : null);
    if (!searchDialog.open) {
      searchDialog.showModal();
      syncScrollLock();
      fitSearch();
    }
    searchInput.value = '';
    renderSearch();
    restrictFocus(searchInput);
    if (indexState === 'idle' || indexState === 'error') {
      indexState = 'idle';
      indexPromise = null;
      startLoad();
    }
  }

  searchInput.addEventListener('input', () => {
    if (!composing) renderSearch();
  });
  searchInput.addEventListener('compositionstart', () => { composing = true; });
  searchInput.addEventListener('compositionend', () => {
    composing = false;
    renderSearch();
  });

  searchDialog.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    if (target.closest('[data-search-close]')) {
      event.preventDefault();
      closeSearch();
      return;
    }
    const retry = target.closest('[data-search-retry]');
    if (retry) {
      event.preventDefault();
      if (indexState === 'error' || indexState === 'idle') {
        indexState = 'idle';
        indexPromise = null;
        startLoad();
      }
      return;
    }
    if (event.target === searchDialog) {
      const rect = searchDialog.getBoundingClientRect();
      const outside = event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom;
      if (outside) closeSearch();
    }
  });

  searchDialog.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      closeSearch();
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Enter') return;
    const target = event.target;
    const activeLink = target instanceof Element ? target.closest('.helo-search__link') : null;

    if (event.key === 'Enter') {
      if (target !== searchInput || !resultsData.length) return;
      event.preventDefault();
      const index = activeIndex >= 0 ? activeIndex : 0;
      const chosen = searchResults.querySelector('[data-result-index="' + index + '"]');
      if (chosen) chosen.click();
      return;
    }

    if (!resultsData.length) return;
    const down = event.key === 'ArrowDown';
    if (target === searchInput) {
      event.preventDefault();
      if (activeIndex < 0) activeIndex = down ? 0 : resultsData.length - 1;
      else activeIndex = (activeIndex + (down ? 1 : -1) + resultsData.length) % resultsData.length;
      updateActiveResult(true, false);
    } else if (activeLink) {
      event.preventDefault();
      const current = Number(activeLink.dataset.resultIndex);
      if (!down && current === 0) {
        activeIndex = 0;
        updateActiveResult(true, false);
        restrictFocus(searchInput);
        return;
      }
      const next = (current + (down ? 1 : -1) + resultsData.length) % resultsData.length;
      activeIndex = next;
      updateActiveResult(true, true);
    }
  });

  searchDialog.addEventListener('close', () => {
    syncScrollLock();
    searchInput.value = '';
    composing = false;
    activeIndex = -1;
    resultsData = [];
    const fallback = Array.from(document.querySelectorAll('[data-search]'))
      .find((node) => node.getClientRects().length > 0) || null;
    restoreFocus(searchOpener, fallback);
    searchOpener = null;
  });

  /* ---------------------------- 灯箱 ---------------------------- */

  const lightboxDialog = document.createElement('dialog');
  lightboxDialog.className = 'helo-lightbox';
  lightboxDialog.setAttribute('aria-label', '图片查看');

  const lightboxBar = el('div', 'helo-lightbox__bar');
  const originalLink = el('a', 'helo-lightbox__original', '查看原图 ↗');
  originalLink.target = '_blank';
  originalLink.rel = 'noopener noreferrer';
  const lightboxZoom = el('button', 'helo-lightbox__btn helo-lightbox__zoom', '放大');
  lightboxZoom.type = 'button';
  const lightboxClose = el('button', 'helo-lightbox__btn helo-lightbox__close', '关闭');
  lightboxClose.type = 'button';
  lightboxClose.setAttribute('aria-label', '关闭图片查看');
  lightboxBar.append(originalLink, lightboxZoom, lightboxClose);

  const lightboxStage = el('div', 'helo-lightbox__stage');
  const lightboxError = el('p', 'helo-lightbox__error', '图片暂时无法加载。');
  lightboxError.hidden = true;
  const lightboxErrorLink = el('a', 'helo-lightbox__link', '在新标签页打开原图');
  lightboxErrorLink.target = '_blank';
  lightboxErrorLink.rel = 'noopener noreferrer';
  lightboxError.append(' ', lightboxErrorLink);
  let lightboxImage = newLightboxImage();
  lightboxStage.append(lightboxImage, lightboxError);

  const lightboxFoot = el('div', 'helo-lightbox__foot');
  const lightboxPrev = el('button', 'helo-lightbox__btn helo-lightbox__prev', '上一张');
  lightboxPrev.type = 'button';
  lightboxPrev.setAttribute('aria-label', '上一张图片');
  const lightboxNext = el('button', 'helo-lightbox__btn helo-lightbox__next', '下一张');
  lightboxNext.type = 'button';
  lightboxNext.setAttribute('aria-label', '下一张图片');
  const lightboxInfo = el('div', 'helo-lightbox__info');
  const lightboxCaption = el('p', 'helo-lightbox__caption');
  const lightboxCount = el('span', 'helo-lightbox__count');
  const lightboxStatus = el('span', 'helo-lightbox__status');
  lightboxCount.setAttribute('aria-live', 'polite');
  lightboxStatus.setAttribute('role', 'status');
  lightboxInfo.append(lightboxCaption, lightboxCount, lightboxStatus);
  lightboxFoot.append(lightboxPrev, lightboxInfo, lightboxNext);
  lightboxDialog.append(lightboxBar, lightboxStage, lightboxFoot);
  document.body.appendChild(lightboxDialog);

  const ZOOM = 2.5;
  const STAGE_GAP = 16;
  let gallery = [];
  let galleryIndex = 0;
  let lightboxOpener = null;
  let loadToken = 0;
  let pendingOriginal = null;
  let fullSize = null; // 原图像素尺寸；预览图与原图共用它，换图时画面不跳
  let zoomed = false;

  function newLightboxImage() {
    const image = document.createElement('img');
    image.className = 'helo-lightbox__img';
    image.alt = '';
    image.decoding = 'sync';
    image.draggable = false;
    image.hidden = true;
    return image;
  }

  function isVisible(img) {
    if (!img.isConnected) return false;
    try {
      if (img.getClientRects().length === 0) return false;
      return getComputedStyle(img).visibility !== 'hidden';
    } catch {
      return true;
    }
  }

  // 正文图片自成一组；封面等其他图片单独打开，这样“原题1”就是第 1 张
  function collectGallery(source) {
    if (!source.closest('.prose')) return [source];
    return Array.from(document.querySelectorAll('.prose img'))
      .filter((img) => isZoomable(img) && isVisible(img));
  }

  /** 只接受同源图片地址，不加载外链。 */
  function sameOriginUrl(raw) {
    if (!raw) return '';
    try {
      const url = new URL(raw, document.baseURI);
      return /^https?:$/.test(url.protocol) && url.origin === location.origin ? url.href : '';
    } catch {
      return '';
    }
  }

  function closeLightbox() {
    if (!lightboxDialog.open) return;
    lightboxDialog.close();
    syncScrollLock();
  }

  function fitWidth() {
    const { width, height } = fullSize;
    return width * Math.min(1, Math.max(1, lightboxStage.clientWidth - STAGE_GAP) / width,
      Math.max(1, lightboxStage.clientHeight - STAGE_GAP) / height);
  }

  /** 放大后的宽度：适应宽度的 2.5 倍，但不超过原图像素。 */
  const zoomWidth = () => Math.min(fitWidth() * ZOOM, fullSize.width);

  function layoutImage() {
    if (!fullSize) {
      lightboxZoom.hidden = true;
      lightboxStage.classList.remove('is-zoomable', 'is-zoomed');
      return;
    }
    // 先按不放大的状态测量，避免滚动条影响适应尺寸
    lightboxStage.classList.remove('is-zoomed');
    const canZoom = zoomWidth() > fitWidth() * 1.15;
    if (!canZoom) zoomed = false;
    const width = zoomed ? zoomWidth() : fitWidth();
    lightboxImage.style.width = width + 'px';
    lightboxImage.style.height = width * fullSize.height / fullSize.width + 'px';
    lightboxStage.classList.toggle('is-zoomable', canZoom);
    lightboxStage.classList.toggle('is-zoomed', zoomed);
    lightboxZoom.hidden = !canZoom;
    lightboxZoom.textContent = zoomed ? '还原' : '放大';
    if (zoomed) {
      lightboxStage.tabIndex = 0;
      lightboxStage.setAttribute('role', 'region');
      lightboxStage.setAttribute('aria-label', '已放大的图片，可用方向键移动');
    } else {
      if (document.activeElement === lightboxStage) restrictFocus(lightboxZoom.hidden ? lightboxClose : lightboxZoom);
      lightboxStage.removeAttribute('tabindex');
      lightboxStage.removeAttribute('role');
      lightboxStage.removeAttribute('aria-label');
      lightboxStage.scrollTo(0, 0);
    }
  }

  /** point 为图片内 0–1 的相对位置，放大后移到画面中央。 */
  function setZoom(next, point = { x: .5, y: .5 }) {
    if (!fullSize || lightboxImage.hidden) return;
    zoomed = next;
    layoutImage();
    if (!zoomed) return;
    lightboxStage.scrollTo(
      lightboxImage.offsetLeft + lightboxImage.offsetWidth * point.x - lightboxStage.clientWidth / 2,
      lightboxImage.offsetTop + lightboxImage.offsetHeight * point.y - lightboxStage.clientHeight / 2,
    );
  }

  function cancelOriginal() {
    loadToken += 1;
    if (pendingOriginal) pendingOriginal.removeAttribute('src');
    pendingOriginal = null;
  }

  function placeImage(image, caption) {
    image.alt = caption;
    image.hidden = false;
    lightboxImage.replaceWith(image);
    lightboxImage = image;
    lightboxError.hidden = true;
    layoutImage();
  }

  function showLightboxImage(index) {
    if (!gallery.length) return;
    cancelOriginal();
    const token = loadToken;
    galleryIndex = ((index % gallery.length) + gallery.length) % gallery.length;
    const source = gallery[galleryIndex];
    const preview = sameOriginUrl(source.currentSrc || source.getAttribute('src'));
    const full = sameOriginUrl(source.dataset.original) || preview;
    const caption = (source.getAttribute('alt') || source.getAttribute('title') || '').trim();

    originalLink.hidden = !full;
    if (full) originalLink.href = full;
    else originalLink.removeAttribute('href');
    lightboxErrorLink.hidden = !full;
    if (full) lightboxErrorLink.href = full;
    else lightboxErrorLink.removeAttribute('href');
    lightboxCaption.textContent = caption;
    lightboxCaption.hidden = !caption;
    lightboxCount.textContent = gallery.length > 1 ? (galleryIndex + 1) + ' / ' + gallery.length : '';
    lightboxPrev.hidden = gallery.length <= 1;
    lightboxNext.hidden = gallery.length <= 1;
    lightboxStatus.textContent = '';
    lightboxError.hidden = true;
    lightboxImage.hidden = true;
    zoomed = false;

    // 构建时写在图片上的 width / height 就是原图尺寸
    const width = Number(source.getAttribute('width'));
    const height = Number(source.getAttribute('height'));
    fullSize = width > 0 && height > 0 ? { width, height } : null;
    if (!fullSize && source.naturalWidth) fullSize = { width: source.naturalWidth, height: source.naturalHeight };
    layoutImage();

    if (!full) {
      lightboxError.hidden = false;
      return;
    }

    let previewShown = false;
    if (preview && preview !== full) {
      const image = newLightboxImage();
      const show = () => {
        if (token !== loadToken || !pendingOriginal || previewShown) return;
        previewShown = true;
        if (!fullSize) fullSize = { width: image.naturalWidth, height: image.naturalHeight };
        placeImage(image, caption);
      };
      image.onload = show;
      image.src = preview;
      if (image.complete && image.naturalWidth) queueMicrotask(show);
    }

    lightboxStatus.textContent = '正在加载原图…';
    const original = newLightboxImage();
    pendingOriginal = original;
    original.src = full;
    original.decode().then(() => {
      if (token !== loadToken) return;
      pendingOriginal = null;
      lightboxStatus.textContent = '';
      if (!fullSize) fullSize = { width: original.naturalWidth, height: original.naturalHeight };
      // 换图时保留当前放大状态和滚动位置
      const { scrollLeft, scrollTop } = lightboxStage;
      placeImage(original, caption);
      if (zoomed) lightboxStage.scrollTo(scrollLeft, scrollTop);
    }).catch(() => {
      if (token !== loadToken) return;
      lightboxStatus.textContent = preview !== full ? '原图没有加载成功' : '';
      if (previewShown) {
        pendingOriginal = null;
        return;
      }
      const usable = source.complete && source.naturalWidth > 0 && preview && preview !== full;
      if (!usable) {
        // 预览图可能稍后才到，所以不清除 pendingOriginal；到了就会盖掉这条提示
        lightboxError.hidden = false;
      }
    });
  }

  function openLightbox(sourceImg) {
    gallery = collectGallery(sourceImg);
    let index = gallery.indexOf(sourceImg);
    if (index < 0) {
      gallery = [sourceImg];
      index = 0;
    }
    lightboxOpener = sourceImg;
    if (!lightboxDialog.open) {
      lightboxDialog.showModal();
      syncScrollLock();
    }
    showLightboxImage(index);
    restrictFocus(lightboxClose);
  }

  const stepImage = (delta) => { if (gallery.length > 1) showLightboxImage(galleryIndex + delta); };
  lightboxClose.addEventListener('click', closeLightbox);
  lightboxPrev.addEventListener('click', () => stepImage(-1));
  lightboxNext.addEventListener('click', () => stepImage(1));
  lightboxZoom.addEventListener('click', () => setZoom(!zoomed));

  // 触屏平移交给浏览器原生滚动；鼠标没有这个手势，这里补上拖动
  let drag = null;
  let dragged = false;
  lightboxStage.addEventListener('pointerdown', (event) => {
    dragged = false;
    if (event.pointerType !== 'mouse' || event.button !== 0 || !zoomed) return;
    drag = { x: event.clientX, y: event.clientY, left: lightboxStage.scrollLeft, top: lightboxStage.scrollTop };
  });
  window.addEventListener('pointermove', (event) => {
    if (!drag) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (!dragged && Math.hypot(dx, dy) < 5) return;
    dragged = true;
    lightboxStage.classList.add('is-dragging');
    lightboxStage.scrollTo(drag.left - dx, drag.top - dy);
  });
  const endDrag = () => {
    drag = null;
    lightboxStage.classList.remove('is-dragging');
  };
  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);

  lightboxStage.addEventListener('click', (event) => {
    if (dragged) {
      dragged = false;
      return;
    }
    if (event.target === lightboxImage) {
      const box = lightboxImage.getBoundingClientRect();
      setZoom(!zoomed, { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height });
    } else if (event.target === lightboxStage && !zoomed) {
      closeLightbox();
    }
  });

  if (typeof ResizeObserver === 'function') {
    let last = '';
    new ResizeObserver(() => {
      if (!lightboxDialog.open || !fullSize) return;
      const size = lightboxStage.offsetWidth + 'x' + lightboxStage.offsetHeight;
      if (size === last) return;
      last = size;
      const point = {
        x: (lightboxStage.scrollLeft + lightboxStage.clientWidth / 2 - lightboxImage.offsetLeft) / (lightboxImage.offsetWidth || 1),
        y: (lightboxStage.scrollTop + lightboxStage.clientHeight / 2 - lightboxImage.offsetTop) / (lightboxImage.offsetHeight || 1),
      };
      if (zoomed) setZoom(true, point);
      else layoutImage();
    }).observe(lightboxStage);
  }

  lightboxDialog.addEventListener('keydown', (event) => {
    if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
    const key = event.key;
    if (key === 'Escape') {
      event.preventDefault();
      closeLightbox();
    } else if (key === '+' || key === '=') {
      event.preventDefault();
      if (!zoomed) setZoom(true);
    } else if (key === '-' || key === '0') {
      event.preventDefault();
      if (zoomed) setZoom(false);
    } else if (key.startsWith('Arrow')) {
      const x = key === 'ArrowRight' ? 1 : key === 'ArrowLeft' ? -1 : 0;
      const y = key === 'ArrowDown' ? 1 : key === 'ArrowUp' ? -1 : 0;
      // 放大时方向键移动画面，未放大时左右键换图
      if (zoomed) {
        event.preventDefault();
        lightboxStage.scrollBy(x * 80, y * 80);
      } else if (x) {
        event.preventDefault();
        stepImage(x);
      }
    }
  });

  lightboxDialog.addEventListener('close', () => {
    cancelOriginal();
    endDrag();
    zoomed = false;
    fullSize = null;
    lightboxImage.hidden = true;
    lightboxImage.removeAttribute('src');
    layoutImage();
    lightboxStatus.textContent = '';
    gallery = [];
    galleryIndex = 0;
    syncScrollLock();
    restoreFocus(lightboxOpener, null);
    lightboxOpener = null;
  });

  /* ---------------------------- 全局委托 ---------------------------- */

  document.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.button !== 0) return;
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;

    const searchTrigger = target.closest('[data-search]');
    if (searchTrigger) {
      if (searchTrigger instanceof HTMLButtonElement && searchTrigger.disabled) return;
      if (searchTrigger.getAttribute('aria-disabled') === 'true') return;
      event.preventDefault();
      openSearch(searchTrigger);
      return;
    }

    const img = target.closest('img');
    if (img && isZoomable(img)) {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      lightboxOpenerFallback(img);
      openLightbox(img);
    }
  });

  function lightboxOpenerFallback(img) {
    if (!img.hasAttribute('tabindex')) img.setAttribute('tabindex', '0');
  }

  document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.isComposing || event.repeat) return;

    if (event.key === '/') {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (isEditableTarget(event.target)) return;
      if (document.querySelector('dialog[open]')) return;
      event.preventDefault();
      openSearch(document.activeElement instanceof Element ? document.activeElement : null);
      return;
    }

    if (event.key === 'Enter' || event.key === ' ') {
      const target = event.target;
      if (!(target instanceof Element) || target.tagName !== 'IMG') return;
      if (!isZoomable(target)) return;
      event.preventDefault();
      openLightbox(target);
    }
  });

  enhanceZoomableImages(document);
  if (typeof MutationObserver === 'function' && document.body) {
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of mutation.addedNodes) {
          if (node instanceof Element) enhanceZoomableImages(node);
        }
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const boot = () => {
    if (window.__heloInteractBooted) return;
    window.__heloInteractBooted = true;
    try {
      injectStyles();
      initInteract();
    } catch (error) {
      console.error('[helo-interact] 初始化失败', error);
    }
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
}
