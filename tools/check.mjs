import assert from 'node:assert/strict'
import {readFileSync, existsSync, globSync} from 'node:fs'
import {load} from 'cheerio'
import {base} from './content.mjs'

const parse = f => load(readFileSync(f))
const baseline = JSON.parse(readFileSync('tests/fixtures/baseline.json', 'utf8'))
const errors = []
const files = globSync('dist/**/*.html')
let links = 0, photos = 0, equations = 0
const plain = s => String(s).replace(/\s+/g, '')

function pathOf(u) {
  assert.equal(u.origin, base)
  assert.ok(u.pathname.startsWith('/blog/'), u.pathname)
  return 'dist/' + decodeURIComponent(u.pathname.slice(6)) + (u.pathname.endsWith('/') ? 'index.html' : '')
}

// 从 dist 里找出所有文章页（带 BlogPosting 结构化数据），新文章允许多出来
const articles = []
for (const file of files) {
  const $ = parse(file)
  const raw = $('script[type="application/ld+json"]').text()
  if (!raw) continue
  let ld
  try { ld = JSON.parse(raw) } catch { continue }
  if (ld['@type'] === 'BlogPosting') articles.push({file, $, ld})
}

// 1. 基线文章逐篇对比：标题、网址、日期、分类、标签、摘要、正文纯文本、公式 TeX、图片 data-original
for (const post of baseline.posts) {
  const file = pathOf(new URL(post.canonical))
  assert.ok(existsSync(file), '缺少基线文章：' + file)
  const $ = parse(file)
  assert.equal($('link[rel=canonical]').attr('href'), post.canonical, 'canonical 改变：' + file)
  assert.equal($('article h1').first().text().trim(), post.title, '标题改变：' + file)
  const ldRaw = $('script[type="application/ld+json"]').text()
  const ld = JSON.parse(ldRaw)
  assert.equal(ld['@type'], 'BlogPosting', file)
  assert.equal(ld.headline, post.title, '结构化标题改变：' + file)
  assert.equal(ld.datePublished, post.published, '发布日期改变：' + file)
  assert.equal(ld.dateModified, post.updated, '更新日期改变：' + file)
  assert.equal(ld.articleSection, post.category, '分类改变：' + file)
  assert.deepEqual(ld.keywords, post.tags, '标签改变：' + file)
  assert.equal($('meta[name="description"]').attr('content'), post.excerpt, '摘要改变：' + file)

  const root = $('.prose').clone()
  assert.equal(root.length, 1, '缺少正文：' + file)
  const postEquations = []
  root.find('[data-tex]').each((_, el) => {
    const node = $(el)
    const annotation = node.find('annotation').text()
    const source = node.attr('data-tex') || ''
    postEquations.push(plain(annotation || source))
    node.replaceWith(annotation || source)
  })
  assert.equal(plain(root.text()), post.text, '正文纯文本改变：' + file)
  assert.deepEqual(postEquations, post.equations, '公式 TeX 改变：' + file)

  const images = $('.prose img').toArray().map(el => {
    const attr = $(el).attr('data-original')
    assert.ok(attr, '正文图片缺少 data-original：' + file)
    const u = new URL(attr, post.canonical)
    assert.equal(u.origin, base, file)
    return decodeURIComponent(u.pathname)
  })
  assert.deepEqual(images, post.images, '正文图片 data-original 改变：' + file)
  assert.ok($('body').text().includes(post.title), file)
  assert.equal($('.katex-error').length, 0, '公式渲染失败：' + file)
}

// 2. 基线页面清单存在；新页面允许增加
for (const url of baseline.pages) {
  const file = pathOf(new URL(url, base))
  assert.ok(existsSync(file), '缺少基线页面：' + url)
}
// 注：baseline.pageTexts 保存的是迁移前的页面文字快照，用于人工核对迁移前后一致；
// 新文章会改变首页列表和数量，site.yml 也允许作者修改，所以这里不把整页文字写死。

// 3. 所有文章（含新文章）的图片、公式统计与原始图片文件检查
for (const {file, $} of articles) {
  const canonical = $('link[rel=canonical]').attr('href')
  photos += $('.prose img').length
  equations += $('.prose [data-tex]').length
  for (const el of $('.prose img, .cover img').toArray()) {
    const attr = $(el).attr('data-original')
    if (!attr) continue
    const u = new URL(attr, canonical)
    const distFile = pathOf(u)
    assert.ok(existsSync(distFile), '原图未输出：' + distFile + '（' + file + '）')
    const rel = decodeURIComponent(u.pathname).slice('/blog/'.length)
    assert.ok(existsSync('content/images/' + rel), 'content/images 缺少原图：' + rel)
  }
}

// 4. 站内链接、锚点、外部资源与游戏泄漏检查
for (const file of files) {
  const $ = parse(file)
  const url = base + '/blog/' + file.replaceAll('\\', '/').slice(5).replace(/index\.html$/, '')
  for (const el of $('a[href],img[src],link[href],script[src],source[src],image[href]').toArray()) {
    const ref = el.attribs.href || el.attribs.src
    if (!ref) continue
    const u = new URL(ref, url)
    if (u.origin !== base) {
      if (el.name !== 'a') errors.push('External resource ' + u.hostname)
      continue
    }
    links++
    const dest = pathOf(u)
    if (!existsSync(dest)) errors.push(file + ' -> ' + dest)
    else if (u.hash && dest.endsWith('.html')) {
      const id = decodeURIComponent(u.hash.slice(1))
      if (!parse(dest)('[id]').toArray().some(e => e.attribs.id === id)) errors.push(file + ' #' + id)
    }
    if (!url.includes('/vega/') && el.name !== 'a' && dest.startsWith('dist/vega/')) errors.push('Game leak ' + file)
  }
}

// 5. 订阅与搜索索引：数量跟随当前文章数（不少于基线）
const search = JSON.parse(readFileSync('dist/search.json'))
const feed = JSON.parse(readFileSync('dist/feed.json'))
assert.equal(search.length, articles.length, 'search.json 数量与文章数不一致')
assert.equal(feed.items.length, articles.length, 'feed.json 数量与文章数不一致')
for (const file of ['rss.xml', 'atom.xml']) {
  assert.equal(load(readFileSync('dist/' + file), {xml: true})('entry,item').length, articles.length, file + ' 数量与文章数不一致')
}
// 写作页静态资源：UMD 依赖 + 渲染模块 + 页面本身，且不进入搜索索引、订阅或站点地图
for (const file of ['dist/write/index.html', 'dist/write/markdown.mjs', 'dist/write/write.css', 'dist/write/write.js',
  'dist/write/vendor/markdown-it.min.js', 'dist/write/vendor/katex.min.js', 'dist/write/vendor/katex.min.css', 'dist/write/vendor/js-yaml.min.js', 'dist/write/vendor/fonts']) {
  assert.ok(existsSync(file), '缺少写作页资源：' + file)
}
// 写作页：noindex、自带 CSP、不引外部脚本/字体
{
  const w = parse('dist/write/index.html')
  assert.match(w('head meta[name="robots"]').attr('content') || '', /noindex/, '写作页缺少 noindex')
  const csp = w('head meta[http-equiv="Content-Security-Policy"]').attr('content') || ''
  const directives = Object.fromEntries(csp.split(';').map(s => s.trim()).filter(Boolean).map(s => {
    const i = s.indexOf(' ')
    return i < 0 ? [s, ''] : [s.slice(0, i), s.slice(i + 1).trim()]
  }))
  assert.equal(directives['default-src'], "'none'", '写作页 CSP 默认应为 none')
  assert.equal(directives['script-src'], "'self'", '写作页 CSP 脚本只应允许 self')
  assert.equal(directives['connect-src'], 'https://api.github.com', '写作页 CSP connect-src 只应允许 api.github.com')
  assert.equal(directives['frame-src'], "'self'", '写作页 CSP frame-src 只应允许 self')
  assert.equal(/unsafe-eval/.test(csp), false, '写作页 CSP 不应含 unsafe-eval')
  assert.equal(Object.entries(directives).some(([k, v]) => k !== 'style-src-attr' && /unsafe-inline/.test(v)), false, '写作页 CSP 只允许 style-src-attr 用 unsafe-inline（KaTeX 公式排版需要）')
  assert.equal(directives['style-src-attr'], "'unsafe-inline'", '写作页 CSP style-src-attr 只给公式排版用')
  assert.ok(directives['base-uri'] === "'none'" && directives['form-action'] === "'none'", '写作页 CSP 应限制 base-uri / form-action')
  assert.equal(directives['style-src'], "'self'", '写作页 CSP style-src 只应允许 self')
  assert.equal(directives['font-src'], "'self'", '写作页 CSP font-src 只应允许 self')
  assert.equal(directives['img-src'], "'self' data:", '写作页 CSP img-src 只应允许 self 与 data:')
  for (const el of w('script[src],link[href]').toArray()) {
    const ref = el.attribs.src || el.attribs.href
    assert.ok(!/^https?:/.test(ref) || ref.startsWith('https://m-cafe.github.io'), '写作页引用外部资源：' + ref)
  }
  // 写作页不能有可执行内联脚本（只允许 JSON 数据块）
  const writeHtml = readFileSync('dist/write/index.html', 'utf8')
  for (const m of writeHtml.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (/\bsrc=/.test(m[1])) continue
    assert.match(m[1], /type="application\/json"/, '写作页不应有内联脚本')
  }
  // 预览 iframe 必须 sandbox，且不能允许脚本或同源
  const frames = w('[data-preview]')
  assert.equal(frames.length, 1, '写作页缺少预览 iframe')
  const sandbox = frames.attr('sandbox')
  assert.notEqual(sandbox, undefined, '预览 iframe 必须设置 sandbox')
  assert.equal(/\ballow-scripts\b|\ballow-same-origin\b/.test(sandbox || ''), false, '预览 iframe 不能有 allow-scripts / allow-same-origin')
}
for (const file of ['search.json', 'feed.json', 'rss.xml', 'atom.xml', ...globSync('dist/*.xml').map(f => f.replace(/^dist[\\/]/, ''))]) {
  assert.equal(readFileSync('dist/' + file, 'utf8').includes('/blog/write'), false, file + ' 不应包含写作页')
}
// 写作页不出现在主导航里（只在页脚放一个安静入口）
for (const file of ['dist/index.html', 'dist/about/index.html']) {
  const nav = parse(file)('.menu').text()
  assert.equal(nav.includes('写'), false, '写作页不应出现在主导航：' + file)
}

// 6. 发布内容安全：site.yml 留空邮箱时页面不出现联系邮箱链接；无本机路径；开发用 API 开关与回环地址只允许出现在写作页
// 作者自己在文章或 site.yml 里写邮箱是允许的，所以只在 contact.email 为空时检查模板没有漏出 mailto 链接。
{
  const contactEmail = /^\s*email:\s*"?([^"\n#]*)"?/m.exec(readFileSync('content/site.yml', 'utf8').split(/^contact:/m)[1] || '')?.[1].trim()
  for (const file of globSync(['dist/**/*.{html,json,xml,js,mjs,css,txt}'])) {
    const norm = file.replaceAll('\\', '/')
    const text = readFileSync(file, 'utf8')
    if (!contactEmail && norm.endsWith('.html') && !norm.includes('/write/')) {
      assert.equal(/href="mailto:/i.test(text), false, 'contact.email 为空时不应出现邮箱链接：' + norm)
    }
    assert.equal(/C:\\Users|AppData[\\/]Local|helo-write-test|file:\/\/\//i.test(text), false, 'dist 不应含本机路径：' + norm)
    if (!norm.includes('/write/')) {
      assert.equal(/helo-write-api/.test(text), false, '开发 API 开关不应出现在写作页以外：' + norm)
      assert.equal(/127\.0\.0\.1|localhost/i.test(text), false, '本机地址不应出现在写作页以外：' + norm)
    }
  }
}

// 7. 发布工作流：只允许 source 分支、最小权限、不把令牌写进网址或日志
{
  const wf = readFileSync('.github/workflows/publish.yml', 'utf8')
  assert.equal(/\bpull_request\b/.test(wf), false, '发布工作流不应被 pull_request 触发')
  assert.match(wf, /branches:\s*\[\s*source\s*\]/, '发布工作流只应由 source 分支触发')
  assert.match(wf, /if:\s*github\.ref == 'refs\/heads\/source'/, '发布 job 应限制只从 source 分支发布')
  const writes = (wf.match(/^\s+[a-z-]+:\s*write\s*$/gm) || []).map(s => s.trim())
  assert.deepEqual(writes, ['contents: write'], '工作流权限应最小化（只给 contents: write）')
  assert.equal(/x-access-token:\$\{GITHUB_TOKEN\}@/.test(wf), false, '令牌不应拼进 git 远程网址')
  assert.match(wf, /http\.https:\/\/github\.com\/\.extraheader/, '推送应通过 git 请求头携带令牌')
  assert.equal(/set -x|echo[^\n]*GITHUB_TOKEN/.test(wf), false, '工作流不应打印令牌')
  for (const step of ['run: pnpm build', 'run: node tools/check.mjs', 'run: node tests/run-all.mjs']) {
    assert.ok(wf.includes(step), '工作流缺少步骤：' + step)
    assert.ok(wf.indexOf(step) < wf.indexOf('name: Publish dist to main'), '构建/检查/测试失败不应发布：' + step)
  }
}

assert.ok(articles.length >= baseline.counts.posts, '文章数少于基线')
assert.ok(equations >= baseline.counts.equations, '公式数少于基线')
assert.ok(photos >= baseline.counts.photos, '图片数少于基线')
assert.ok(files.length >= baseline.counts.pages, '页面数少于基线')
console.log({pages: files.length, posts: articles.length, photos, equations, links})
assert.deepEqual(errors, [])
