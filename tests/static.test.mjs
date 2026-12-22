/** 《借风》静态自检：文件完整性、无外部依赖、无网络 API、路径约束、可访问性/移动端标记、体积预算。 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const GAME = path.join(ROOT, 'game');
const SRC = path.join(GAME, 'src');

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

const GAME_FILES = [
  'game/index.html',
  'game/fonts.css',
  'game/style.css',
  'game/package.json',
  'game/src/constants.js',
  'game/src/rng.js',
  'game/src/articles.js',
  'game/src/maps.js',
  'game/src/physics.js',
  'game/src/replay.js',
  'game/src/storage.js',
  'game/src/audio.js',
  'game/src/render.js',
  'game/src/main.js',
];

const JS_FILES = GAME_FILES.filter((f) => f.endsWith('.js'));

export function register(h) {
  h.test('静态：游戏文件齐全且在 game/ 目录内', () => {
    for (const rel of GAME_FILES) {
      assert.ok(fs.existsSync(path.join(ROOT, rel)), 'missing ' + rel);
    }
    for (const rel of ['tests/run-all.mjs', 'tests/harness.mjs', 'tests/unit.test.mjs', 'tests/experiments.mjs', 'tests/render-geometry.test.mjs', 'tests/static.test.mjs', 'tests/ui-smoke.mjs']) {
      assert.ok(fs.existsSync(path.join(ROOT, rel)), 'missing ' + rel);
    }
    const pkg = JSON.parse(read('game/package.json'));
    assert.equal(pkg.type, 'module');
    assert.equal(pkg.private, true);
    assert.equal(pkg.dependencies, undefined, 'game must not declare npm dependencies');
  });

  h.test('静态：index.html 为独立完整中文页面，返回 /blog/，模块为相对路径', () => {
    const html = read('game/index.html');
    assert.match(html, /<html lang="zh-CN"/);
    assert.match(html, /<meta name="viewport" content="width=device-width, initial-scale=1/);
    assert.match(html, /<title>[^<]*借风[^<]*<\/title>/);
    assert.match(html, /<script type="module" src="\.\/src\/main\.js"><\/script>/);
    assert.match(html, /<link rel="stylesheet" href="\.\/style\.css">/);
    assert.equal((html.match(/<h1\b/g) || []).length, 1, 'exactly one h1');
    assert.match(html, /<noscript>/);
    // 返回博客的链接
    assert.ok((html.match(/href="\/blog\/"/g) || []).length >= 4, 'return links to /blog/');
    // 本页没有外链与内联脚本
    assert.equal(/<script(?![^>]*\bsrc=)[^>]*>/i.test(html), false, 'no inline scripts');
    assert.equal(/\son[a-z]+\s*=/i.test(html), false, 'no inline event handlers');
    const hrefs = [...html.matchAll(/\b(?:href|src)="([^"]+)"/g)].map((m) => m[1]);
    for (const href of hrefs) {
      assert.ok(/^(\/blog\/|\.\/|#)/.test(href), 'unexpected href/src: ' + href);
    }
    // 关键操作元素与面板
    for (const id of ['scene', 'btn-pause', 'btn-sound', 'btn-theme', 'btn-help', 'btn-again', 'btn-restart', 'btn-newmap', 'btn-daily', 'btn-resume', 'btn-copy', 'panel-pause', 'panel-help', 'panel-result', 'typebar', 'hint', 'replay-badge']) {
      assert.ok(html.includes(`id="${id}"`), 'missing element #' + id);
    }
    assert.equal((html.match(/role="dialog"/g) || []).length, 3);
    assert.equal((html.match(/aria-modal="true"/g) || []).length, 3);
    assert.ok(html.includes('id="btn-loadcode"'), 'replay code entry available');
    assert.ok(html.includes('aria-live="polite"'), 'live region for hints');
  });

  h.test('静态：全部游戏资源本地化，无外链/远程依赖/网络 API', () => {
    for (const rel of GAME_FILES) {
      const text = read(rel);
      assert.equal(/https?:\/\//i.test(text), false, 'absolute URL found in ' + rel);
      assert.equal(/["'(]\/\/[a-z0-9]/i.test(text), false, 'protocol-relative URL found in ' + rel);
      assert.equal(/@import\b/i.test(text), false, '@import found in ' + rel);
    }
    for (const rel of ['tests/run-all.mjs', 'tests/unit.test.mjs', 'tests/experiments.mjs']) {
      const text = read(rel);
      assert.equal(/https?:\/\//i.test(text), false, 'absolute URL found in ' + rel);
      assert.equal(/["'(]\/\/[a-z0-9]/i.test(text), false, 'protocol-relative URL found in ' + rel);
    }
    for (const rel of JS_FILES) {
      const text = read(rel);
      assert.equal(/\bfetch\s*\(/.test(text), false, 'fetch() found in ' + rel);
      assert.equal(/XMLHttpRequest|WebSocket|EventSource|sendBeacon/.test(text), false, 'network API found in ' + rel);
      assert.equal(/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(text), false, 'unsafe HTML insertion found in ' + rel);
      assert.equal(/\bMath\.random\s*\(/.test(text), false, 'Math.random found in ' + rel);
      assert.equal(/\beval\s*\(|new Function\b/.test(text), false, 'dynamic code evaluation found in ' + rel);
      assert.equal(/import\s*\(/.test(text), false, 'dynamic import found in ' + rel);
    }
    const css = read('game/style.css');
    assert.equal(/url\s*\(/i.test(css), false, 'CSS url() found in style.css');
    assert.equal(/@font-face/i.test(css), false, 'external font-face in style.css');
    assert.equal(/@import/i.test(css), false, '@import in style.css');
    // 只允许 game/fonts.css 引用本站唯一的标题字体文件，且不得有其它资源
    const fonts = read('game/fonts.css');
    assert.match(fonts, /@font-face/);
    assert.match(fonts, /font-family:\s*"Helo Fangsong"/);
    const fontUrls = [...fonts.matchAll(/url\s*\(\s*["']?([^"')]+)["']?\s*\)/gi)].map((m) => m[1]);
    assert.deepEqual(fontUrls, ['/blog/theme/fonts/zhuque-fangsong-helo.woff2'], 'fonts.css may only reference the one site font');
    assert.equal(/@import/i.test(fonts), false, '@import in fonts.css');
    // localStorage 只在 storage.js 中出现（由该模块统一容错）
    for (const rel of JS_FILES) {
      if (rel === 'game/src/storage.js') continue;
      assert.equal(/localStorage/.test(read(rel)), false, 'direct localStorage use in ' + rel);
    }
    // 普通页交互模块不加载游戏
    const interact = read('interact.js');
    assert.equal(/vega\/|game\/src|BorrowWind|借风/.test(interact), false, 'interact.js should not reference the game');
  });

  h.test('静态：游戏内联资源预算（Gzip 目标 ≤ 80 KB）', () => {
    const firstLoad = ['game/index.html', 'game/fonts.css', 'game/style.css', ...JS_FILES];
    let raw = 0;
    let gz = 0;
    const rows = [];
    for (const rel of firstLoad) {
      const buf = fs.readFileSync(path.join(ROOT, rel));
      const z = zlib.gzipSync(buf, { level: 9 }).length;
      raw += buf.length;
      gz += z;
      rows.push(`${rel.replace('game/', '')}: ${(buf.length / 1024).toFixed(1)} KB raw / ${(z / 1024).toFixed(1)} KB gz`);
    }
    console.log('       [体积] ' + rows.join('；'));
    console.log(`       [体积] 首屏全部本地资源合计 ${(raw / 1024).toFixed(1)} KB raw / ${(gz / 1024).toFixed(1)} KB gzip（仅引用本站朱雀仿宋子集，无外部图片、无第三方库）`);
    assert.ok(raw < 420 * 1024, 'raw size too large: ' + raw);
    assert.ok(gz < 80 * 1024, 'gzip size over 80 KB target: ' + gz);
  });

  h.test('静态：交互/生命周期/无障碍关键实现存在', () => {
    const main = read('game/src/main.js');
    for (const needle of [
      'pointerdown', 'pointerup', 'pointercancel', 'lostpointercapture', 'setPointerCapture',
      'visibilitychange', "addEventListener('blur'", 'requestAnimationFrame', 'FIXED_DT', 'MAX_STEPS_PER_FRAME',
      'MAX_FRAME_DT', "event.key === 'Escape'", "event.key === 'p'", "event.key === 'r'",
      'prefers-reduced-motion', 'THEME_STORAGE_KEY', 'isTypingTarget', 'isInteractiveTarget',
      'replay', 'reduced', 'muted',
    ]) {
      assert.ok(main.includes(needle), 'main.js missing ' + needle);
    }
    const storage = read('game/src/storage.js');
    assert.ok(storage.includes('try') && storage.includes('catch'), 'storage must be guarded');
    assert.ok(storage.includes('GAME_STORAGE_KEY') && storage.includes('THEME_STORAGE_KEY'));
    assert.ok(read('game/src/constants.js').includes("THEME_STORAGE_KEY = 'helo-theme'"));
    assert.ok(read('game/index.html').includes('tabindex="-1"'));
    const render = read('game/src/render.js');
    assert.ok(render.includes('createRadialGradient') && render.includes('createLinearGradient'));
    assert.ok(render.includes('vortex') || render.includes('涡环'), 'vortex ring visual present');
    assert.ok(render.includes('drawSeed') || render.includes('_drawSeed'));
    assert.ok(render.includes('_drawEnding') || render.includes('stem') || render.includes('发芽'));
    const css = read('game/style.css');
    assert.ok(css.includes('prefers-reduced-motion'));
    assert.ok(css.includes('max-width: 700px'));
    assert.ok(css.includes('env(safe-area-inset-top)'));
    assert.ok(css.includes('min-height: 44px'));
    assert.ok(css.includes('touch-action: none'));
    assert.ok(css.includes('data-theme="dark"'));
    assert.ok(css.includes('--paper') && css.includes('--ink') && css.includes('--muted') && css.includes('--accent'));
    const html = read('game/index.html');
    assert.ok(html.includes('这里怎么算的'));
    assert.ok(html.includes('减少动态效果'));
    assert.ok(html.includes('声音'));
    assert.ok(html.includes('sound-note'));
  });

  h.test('静态：游戏页面不引入任何图片/字体/音频等外部资产文件', () => {
    // 游戏目录中除 HTML/CSS/JS/JSON 外不应有二进制资源（画面全部程序化绘制，标题字体由站点 theme/fonts 提供）
    const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const p = path.join(dir, e.name);
      return e.isDirectory() ? walk(p) : [p];
    });
    const files = walk(GAME);
    for (const f of files) {
      const ext = path.extname(f).toLowerCase();
      assert.ok(['.html', '.css', '.js', '.json', '.md'].includes(ext), 'unexpected asset in game/: ' + path.relative(ROOT, f));
    }
    assert.ok(files.some((f) => path.basename(f) === 'fonts.css'), 'game/fonts.css should be present');
    assert.ok(files.length >= 13);
  });
}
