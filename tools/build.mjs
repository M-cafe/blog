import {cpSync, existsSync, mkdirSync, writeFileSync, readdirSync, readFileSync, globSync} from 'node:fs'
import {dirname, resolve, sep} from 'node:path'
import subsetFont from 'subset-font'
import {base, esc, content, pages} from './content.mjs'
import {feeds} from './feeds.mjs'
import {render} from '../theme/render.mjs'

function document(page, site) {
  const C = site.config
  const p = page.post
  const title = page.kind === 'home' ? C.site.homeTitle : page.title + (p ? ' - ' + p.category : '') + ' | ' + C.site.name
  const url = p?.canonical || base + encodeURI(page.url)
  const desc = p?.excerpt || page.title + ' · ' + C.site.description
  const share = base + (p?.original || '/blog/images/avatar.jpg')
  const article = p ? { '@context': 'https://schema.org', '@type': 'BlogPosting', headline: p.title, description: desc,
    author: { '@type': 'Person', name: C.site.author }, datePublished: p.published, dateModified: p.updated, mainEntityOfPage: url, image: share, articleSection: p.category, keywords: p.tags } : null
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<meta name="author" content="${esc(C.site.author)}">
${page.kind === '404' ? '<meta name="robots" content="noindex">' : '<link rel="canonical" href="' + esc(url) + '">'}
<meta property="og:type" content="${p ? 'article' : 'website'}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:image" content="${esc(share)}">
<meta property="og:url" content="${esc(url)}">
<meta property="og:description" content="${esc(desc)}">
${article ? '<script type="application/ld+json">' + JSON.stringify(article).replaceAll('<', '\\u003c') + '</script>' : ''}
<link rel="icon" href="/blog/images/favicon.ico">
<link rel="apple-touch-icon" href="/blog/images/apple-touch-icon.png">
<link rel="alternate" type="application/rss+xml" href="/blog/rss.xml" title="RSS">
<link rel="alternate" type="application/atom+xml" href="/blog/atom.xml" title="Atom">
<link rel="alternate" type="application/feed+json" href="/blog/feed.json" title="JSON Feed">
<script>
{let theme=matchMedia('(prefers-color-scheme:dark)').matches?'dark':'light'
try{const t=localStorage.getItem('helo-theme');if(t==='dark'||t==='light')theme=t}catch{}
document.documentElement.dataset.theme=theme}
// 入场与滚动动画都挂在 .js 下：脚本没跑起来时内容一律直接可见
document.documentElement.classList.add('js')
// 跨文档过渡按能力开启。
// 原因：Firefox 162 的实现在导航提交时把文档误判为 hidden——实测 document.visibilityState
// 为 visible、document.hidden 为 false，但每次跨文档导航（普通点菜单、返回键都算）
// 都在控制台抛 InvalidStateError: Skipped ViewTransition due to document being hidden。
// 'onpagereveal' in window、CSS.supports('view-transition-name','none')、CSSOM 能否解析
// 该规则这三项在 Firefox 里全部为 true，区分不出来，只有 -moz- 前缀探针能定位到这个内核。
// 删除条件：Firefox 修掉该误判后（跨文档导航不再抛这个错），删掉 !CSS.supports('-moz-orient','inline')
// 这一句即可，前两项能力检测保留。
{let on=false
try{on=CSS.supports('view-transition-name','none')&&'onpagereveal' in window&&!CSS.supports('-moz-orient','inline')}catch{}
if(on)document.head.insertAdjacentHTML('beforeend','<style>@view-transition{navigation:auto}</style>')}
</script>
${p?.html.includes('data-tex') ? '<link rel="stylesheet" href="/blog/math/katex.min.css">' : ''}
<link rel="stylesheet" href="/blog/theme/site.css">
<script type="module" src="/blog/theme/site.js"></script>
<script type="module" src="/blog/interact.js"></script>
</head>
<body>
<script type="application/json" id="permalinks">${JSON.stringify(site.posts.map(p => p.url)).replaceAll('<', '\\u003c')}</script>
<script type="application/json" id="readings">${JSON.stringify(site.posts.filter(p => p.title.trim().toLowerCase() !== 'test').map(p => p.url)).replaceAll('<', '\\u003c')}</script>
${render(page, site)}
</body></html>\n`
}

// 每次构建按 dist 里实际出现的文字和 game 里的文案重新生成朱雀仿宋子集，
// 这样作者新写的字也能用站点字体显示。
async function subsetFontForSite() {
  const files = globSync(['dist/**/*.html', 'dist/search.json', 'game/**/*.{html,js}', 'theme/render.mjs', 'theme/public/site.js', 'interact.js'])
  const chars = new Set()
  for (const file of files) {
    for (const ch of readFileSync(file, 'utf8')) if (ch >= ' ') chars.add(ch)
  }
  for (let i = 32; i < 127; i++) chars.add(String.fromCharCode(i))
  const out = await subsetFont(
    readFileSync('theme/fonts-src/ZhuqueFangsong-Regular.ttf'),
    [...chars].join(''),
    {targetFormat: 'woff2'},
  )
  writeFileSync('theme/public/fonts/zhuque-fangsong-helo.woff2', out)
  return {files: files.length, chars: chars.size, bytes: out.length}
}

const blogOnly = process.argv.includes('--blog-only')
const site = await content()

// 文章原图按 /blog/ 下的原路径从 content/images/ 复制到 dist（例如 content/images/2025/... -> dist/2025/...）
if (existsSync('content/images')) {
  for (const entry of readdirSync('content/images')) {
    cpSync('content/images/' + entry, 'dist/' + entry, {recursive: true})
  }
}
for (const [src, dest] of [['interact.js', 'interact.js'],
  ['node_modules/katex/dist/katex.min.css', 'math/katex.min.css'], ['node_modules/katex/dist/fonts', 'math/fonts'], ['node_modules/katex/LICENSE', 'math/LICENSE'],
  ['node_modules/markdown-it/dist/markdown-it.min.js', 'write/vendor/markdown-it.min.js'],
  ['node_modules/katex/dist/katex.min.js', 'write/vendor/katex.min.js'],
  ['node_modules/katex/dist/katex.min.css', 'write/vendor/katex.min.css'],
  ['node_modules/katex/dist/fonts', 'write/vendor/fonts'],
  ['node_modules/js-yaml/dist/js-yaml.min.js', 'write/vendor/js-yaml.min.js'],
  ['theme/markdown.mjs', 'write/markdown.mjs'],
  ['theme/write/write.css', 'write/write.css'],
  ['theme/write/write.js', 'write/write.js']]) {
  cpSync(src, 'dist/' + dest, {recursive: true})
}
if (!blogOnly) cpSync('game', 'dist/vega', {recursive: true})

// 写作页：由模板生成 dist/write/index.html（noindex，不进导航/搜索/订阅/站点地图）
{
  const tpl = readFileSync('theme/write/index.html', 'utf8')
  const wcfg = JSON.stringify({
    owner: 'M-cafe', repo: 'blog', branch: 'source',
    postsDir: 'content/posts', imagesDir: 'content/images', siteFile: 'content/site.yml',
    siteUrl: base + '/blog/',
  }).replaceAll('<', '\\u003c')
  const html = tpl
    .replaceAll('@CONFIG@', wcfg)
    .replaceAll('@SITENAME@', site.config.site.name)
    .replaceAll('@REPO@', 'M-cafe/blog')
  mkdirSync('dist/write', {recursive: true})
  writeFileSync('dist/write/index.html', html)
}

const all = pages(site)
const distRoot = resolve('dist')
for (const page of all) {
  const file = resolve('dist/' + page.url.slice(6) + (page.url.endsWith('/') ? 'index.html' : ''))
  if (!file.startsWith(distRoot + sep)) throw new Error('页面路径越界：' + page.url)
  mkdirSync(dirname(file), {recursive: true})
  writeFileSync(file, document(page, site))
}
feeds(site.posts, site.config)

const font = await subsetFontForSite()
cpSync('theme/public', 'dist/theme', {recursive: true})

if (!blogOnly && !existsSync('dist/vega/index.html')) throw Error('Missing game')
console.log('Built', all.length, 'blog pages', blogOnly ? 'without game' : '+ game', site.posts.length, 'articles in dist/')
console.log('Font subset', font.chars, 'chars,', font.bytes, 'bytes')
