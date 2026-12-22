// 写作页端到端测试：本地假 GitHub API（tests/write-fake-github.mjs）+ Playwright。
// 不联网、不用真令牌。先运行 node tools/build.mjs，再运行 node tests/write-e2e.mjs。
// 覆盖：连接令牌、列表、新建带公式与图片的文章、实时预览（图片可见）、发布提交内容、
// 冲突重试、令牌错误、草稿恢复、删除文章、改已有文章不改 slug、带引号冒号的标题往返、
// 站点文字（注释/顺序保留）、CSP 实际生效、预览 iframe 沙箱与 XSS、线上忽略开发用 API 开关。
import assert from 'node:assert/strict'
import {existsSync, readFileSync, readdirSync} from 'node:fs'
import {join, dirname, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {deflateSync} from 'node:zlib'
import yaml from 'js-yaml'
import {chromium} from 'playwright'
import {startFakeGithub} from './write-fake-github.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const TOKEN = 'gh_ok'
// 文章数按 content/posts 实际文件数算，作者增删文章后测试不用改
const POSTS = readdirSync(join(ROOT, 'content', 'posts')).filter(f => f.endsWith('.md')).length

if (!existsSync(join(ROOT, 'dist', 'write', 'index.html'))) {
  console.error('缺少 dist/write/index.html，请先运行 node tools/build.mjs 再运行本测试。')
  process.exit(1)
}

function makePng(w = 32, h = 24) {
  const CRC_T = Array.from({length: 256}, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
  const crc32 = b => { let c = 0xFFFFFFFF; for (const x of b) c = CRC_T[(c ^ x) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0 }
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type, 'ascii'), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]) }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2
  const raw = Buffer.alloc(h * (1 + w * 3))
  for (let y = 0; y < h; y++) {
    const row = y * (1 + w * 3); raw[row] = 0
    for (let x = 0; x < w; x++) { const o = row + 1 + x * 3; raw[o] = 200; raw[o + 1] = 90; raw[o + 2] = 40 }
  }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}
const PNG = makePng()
const parseFm = text => {
  const m = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(text)
  assert.ok(m, '文章缺少 front matter')
  return {fm: yaml.load(m[1], {schema: yaml.CORE_SCHEMA}), body: text.slice(m[0].length)}
}
const parseAnyPost = path => parseFm(path)

const results = []
const pass = n => { results.push(['PASS', n]); console.log('  ✓', n) }
const fail = (n, e) => { results.push(['FAIL', n]); console.log('  ✗', n, '\n     ', (e && e.stack) || e) }

const server = await startFakeGithub({root: ROOT})
const WRITE = server.url + '/blog/write/'

let browser = null
try { browser = await chromium.launch({channel: 'msedge'}) }
catch (e1) {
  try { browser = await chromium.launch() }
  catch (e2) {
    console.log('跳过：当前环境无法启动浏览器（Playwright/msedge）。')
    console.log('  msedge:', String(e1.message).split('\n')[0])
    console.log('  chromium:', String(e2.message).split('\n')[0])
    await server.close()
    process.exit(0)
  }
}

async function stripCsp(page) {
  await page.route(url => url.origin === server.url && url.pathname === '/blog/write/', async route => {
    if (route.request().resourceType() !== 'document') return route.continue()
    try {
      const r = await route.fetch()
      const body = (await r.text()).replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/i, '')
      await route.fulfill({response: r, body})
    } catch { await route.continue() }
  })
}

async function newPage({token = TOKEN, apiOverride = true, strip = true, viewport = {width: 1440, height: 900}} = {}) {
  const ctx = await browser.newContext({viewport, locale: 'zh-CN'})
  const page = await ctx.newPage()
  page.setDefaultTimeout(15000)
  const logs = []
  page.on('console', m => logs.push(m.text()))
  page.on('pageerror', e => logs.push(String(e.message)))
  if (strip) await stripCsp(page)
  await page.addInitScript(([t, api, useApi]) => {
    localStorage.setItem('helo-theme', 'light')
    if (useApi) localStorage.setItem('helo-write-api', api)
    if (t) localStorage.setItem('helo-gh-token', t)
  }, [token, server.url, apiOverride])
  return {ctx, page, logs}
}

async function gotoWrite(page) {
  await page.goto(WRITE)
  await page.locator('#w-app:not([hidden])').waitFor()
  await page.locator('.w-art').first().waitFor()
}
const waitDraftSaved = page => page.waitForFunction(() => /草稿已存/.test(document.querySelector('[data-draft-state]').textContent), {timeout: 6000})
const waitPublished = page => page.waitForFunction(() => /已上线/.test(document.querySelector('[data-publish-state]').textContent), {timeout: 30000})
async function publishAndWait(page) {
  await page.click('[data-publish]')
  await page.waitForFunction(() => /正在上线|已上线/.test(document.querySelector('[data-publish-state]').textContent), {timeout: 15000})
  await waitPublished(page)
}
async function previewImageWidth(page) {
  const img = page.frameLocator('[data-preview]').locator('.prose img').first()
  await img.waitFor({timeout: 8000})
  let nw = 0
  for (let i = 0; i < 40 && !nw; i++) {
    nw = await img.evaluate(el => (el.complete ? el.naturalWidth : 0)).catch(() => 0)
    if (!nw) await page.waitForTimeout(150)
  }
  return nw
}

try {
  /* ── A：连接令牌 → 列表 → 新建带公式/图片 → 预览 → 发布 → 提交内容 → 退出清理 ── */
  try {
    server.reset()
    const {ctx, page, logs} = await newPage({token: '', strip: true})
    await page.goto(WRITE)
    await page.locator('#w-auth:not([hidden])').waitFor()
    await page.fill('[data-key]', TOKEN)
    await page.click('[data-save-key]')
    await page.locator('#w-app:not([hidden])').waitFor()
    await page.locator('.w-art').first().waitFor()
    assert.equal(await page.locator('.w-art').count(), POSTS, '列表应为 ' + POSTS + ' 篇')
    const afterConnect = await page.evaluate(() => ({
      stored: localStorage.getItem('helo-gh-token'),
      keyValue: document.querySelector('[data-key]').value,
      htmlHasToken: document.documentElement.outerHTML.includes('gh_ok'),
    }))
    assert.equal(afterConnect.stored, TOKEN, '令牌应存在 localStorage')
    assert.equal(afterConnect.keyValue, '', '连接成功后输入框应清空令牌')
    assert.equal(afterConnect.htmlHasToken, false, '页面 DOM 不应残留令牌')
    pass('连接令牌后加载文章列表（' + POSTS + ' 篇），令牌只存 localStorage 且输入框清空')

    await page.click('[data-new-post]')
    await page.locator('#w-edit:not([hidden])').waitFor()
    const COLON = '冒号: 带引号"号：标题'
    await page.fill('[data-title]', COLON)
    await page.fill('[data-category]', '测试类')
    await page.fill('[data-tags]', '电路'); await page.press('[data-tags]', 'Enter')
    await page.fill('[data-tags]', '计划'); await page.press('[data-tags]', 'Enter')
    await page.fill('[data-body]', '开场**粗体**文字。\n\n行内公式 $E=mc^2$ 结束。\n\n块级公式：\n\n$$\nV_A = \\frac{E1}{2}\n$$\n')
    await page.setInputFiles('input[data-image-file]', {name: 'shot.png', mimeType: 'image/png', buffer: PNG})
    await page.waitForFunction(() => /!\[[^\]]*\]\(\/blog\/\d{4}\/\d{2}\/\d{2}\/[^)]+\)/.test(document.querySelector('[data-body]').value), {timeout: 8000})
    assert.match(await page.inputValue('[data-body]'), /\/blog\/\d{4}\/\d{2}\/\d{2}\/[\w-]+\.(webp|jpg)/)
    await waitDraftSaved(page)
    pass('新建：填字段、加标签、插公式与图片，图片压缩后写入正文路径')

    assert.ok(await page.isVisible('.w-fields'), '宽屏编辑区应可见')
    assert.ok(await page.isVisible('[data-previewwrap]'), '宽屏预览应同时可见')
    assert.ok(!(await page.isVisible('.w-seg')), '宽屏应隐藏编写/预览切换')
    await page.waitForFunction(() => {
      const s = (document.querySelector('[data-preview]') || {}).srcdoc || ''
      return /class="katex"/.test(s) && /data:image\//.test(s)
    }, {timeout: 8000})
    const srcdoc = await page.getAttribute('[data-preview]', 'srcdoc')
    assert.match(srcdoc, /class="katex"/, '预览应有 KaTeX')
    assert.match(srcdoc, /data-tex=/, '预览应有 data-tex')
    assert.match(srcdoc, /<strong>粗体<\/strong>/, '预览应有加粗')
    assert.match(srcdoc, /<img[^>]+src="data:image\//, '预览图片应为 data URL')
    assert.match(srcdoc, /class="post-body"[\s\S]*class="stem"/, '预览应复刻文章页结构')
    assert.match(srcdoc, /post-foot[\s\S]*taglist/, '预览标签应走文章页 taglist 结构')
    assert.equal(srcdoc.includes(TOKEN), false, '预览 iframe 不应包含令牌')
    const nw = await previewImageWidth(page)
    assert.ok(nw > 0, '沙箱预览里图片应实际渲染（naturalWidth>0），实际 ' + nw)
    pass('实时预览：公式、加粗、图片（data URL，naturalWidth>0）、结构对齐文章页')

    await publishAndWait(page)
    assert.match(await page.textContent('[data-publish-state]'), /已上线/)
    const head = server.getHeadCommit()
    assert.equal(head.author?.name, 'helo', 'commit author.name 应为 helo')
    assert.equal(head.author?.email, '198033060+M-cafe@users.noreply.github.com', 'commit author.email 应为公开匿名邮箱')
    assert.equal(head.committer?.name, 'helo', 'commit committer.name 应为 helo')
    assert.equal(head.committer?.email, '198033060+M-cafe@users.noreply.github.com', 'commit committer.email 应为公开匿名邮箱')
    assert.match(head.message, /^写作页：/, '提交信息应为中文“写作页：…”')
    pass('发布：Git Data API 提交 → Actions 轮询 → “已上线”，提交带 author/committer')

    const tree = server.getTree()
    const postPaths = tree.filter(p => p.startsWith('content/posts/'))
    assert.ok(postPaths.length >= POSTS + 1, '新文章应加入 posts 目录')
    let newPath = null, newContent = ''
    for (const p of postPaths) {
      const c = server.getFile(p).content
      if (parseAnyPost(c).fm.title === COLON) { newPath = p; newContent = c; break }
    }
    assert.ok(newPath, '提交里应找到带冒号引号标题的文章（标题往返不坏）')
    const {fm, body} = parseFm(newContent)
    assert.equal(fm.title, COLON, '带引号冒号的标题应原样往返')
    assert.equal(fm.category, '测试类')
    assert.deepEqual(fm.tags, ['电路', '计划'])
    assert.match(fm.date, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(Z|[+-]\d{2}:\d{2})$/, 'date 应含时分秒和时区')
    assert.match(fm.slug, /^\d{4}\/\d{2}\/\d{2}\//, 'slug 按日期规则生成')
    assert.ok(fm.slug.split('/').every(s => s && s !== '.' && s !== '..' && !/[\\:*?"<>|#%]/.test(s)), 'slug 各段应安全：' + fm.slug)
    assert.ok(/V_A/.test(body) && /E=mc\^2/.test(body), '正文应保留公式原文')
    const mdImg = /!\[[^\]]*\]\((\/blog\/(\d{4}\/\d{2}\/\d{2})\/([\w-]+\.(?:webp|jpg)))\)/.exec(body)
    assert.ok(mdImg, '正文应含图片 Markdown')
    const imgPath = 'content/images/' + mdImg[2] + '/' + mdImg[3]
    assert.ok(tree.includes(imgPath), '图片应按日期路径进入提交树：' + imgPath)
    const imgFile = server.getFile(imgPath)
    assert.ok(imgFile && Buffer.from(imgFile.base64, 'base64').length > 20, '提交的图片应有内容')
    // 原有文章保持原样
    const originals = readdirSync(join(ROOT, 'content', 'posts')).filter(f => f.endsWith('.md'))
    for (const name of originals) {
      const got = server.getFile('content/posts/' + name)
      assert.ok(got, '原有文章不应丢失：' + name)
      assert.equal(got.content, readFileSync(join(ROOT, 'content', 'posts', name), 'utf8'), '原有文章不应被改动：' + name)
    }
    // 提交内容与请求里都不应出现令牌
    for (const p of postPaths) assert.equal(server.getFile(p).content.includes(TOKEN), false, '文章内容不应含令牌')
    assert.equal(server.getFile('content/site.yml').content.includes(TOKEN), false, 'site.yml 不应含令牌')
    const apiLog = server.getApiLog()
    assert.ok(apiLog.length > 0)
    for (const e of apiLog) {
      assert.equal(e.path.includes(TOKEN), false, '请求网址不应含令牌')
      assert.equal(String(e.body).includes(TOKEN), false, '请求体不应含令牌')
      assert.equal(e.auth, 'Bearer ' + TOKEN, '令牌只应出现在 Authorization 头')
    }
    assert.equal(page.url().includes(TOKEN), false, '页面网址不应含令牌')
    assert.equal(logs.some(l => l.includes(TOKEN)), false, '日志/错误提示不应含令牌')
    pass('提交内容正确：front matter 安全转义与往返、slug/日期/标签、图片按日期入库、原文章未改动、令牌不泄漏')

    // 退出：清除 localStorage 令牌并清空输入框
    page.once('dialog', d => d.accept())
    await Promise.all([
      page.waitForNavigation({waitUntil: 'domcontentloaded'}).catch(() => {}),
      page.click('[data-change-key]'),
    ])
    await page.locator('#w-auth:not([hidden])').waitFor()
    const afterLogout = await page.evaluate(() => ({
      token: localStorage.getItem('helo-gh-token'),
      keyValue: document.querySelector('[data-key]').value,
      htmlHasToken: document.documentElement.outerHTML.includes('gh_ok'),
      drafts: Object.keys(localStorage).filter(k => k.startsWith('helo-draft:')),
    }))
    assert.equal(afterLogout.token, null, '退出后 localStorage 不应残留令牌')
    assert.equal(afterLogout.keyValue, '', '退出后输入框应为空')
    assert.equal(afterLogout.htmlHasToken, false)
    assert.deepEqual(afterLogout.drafts, [], '发布成功后草稿应清干净')
    pass('退出能清干净令牌与已发布草稿')
    await ctx.close()
  } catch (e) { fail('测试 A（连接→新建→预览→发布→提交内容→退出）', e) }

  /* ── B：草稿恢复 ── */
  try {
    server.reset()
    const {ctx, page} = await newPage()
    await gotoWrite(page)
    await page.click('[data-new-post]')
    await page.fill('[data-title]', '断电恢复测试')
    await page.fill('[data-body]', '这是一段没发布的草稿正文。')
    await waitDraftSaved(page)
    await page.waitForTimeout(500)
    await page.reload()
    await page.locator('#w-app:not([hidden])').waitFor()
    await page.waitForFunction(() => [...document.querySelectorAll('.w-art-t')].some(e => e.textContent.includes('断电恢复测试')))
    assert.ok(await page.locator('.w-badge', {hasText: '未发布'}).count() >= 1, '列表应标出未发布草稿')
    await page.locator('.w-art', {hasText: '断电恢复测试'}).first().click()
    assert.equal(await page.inputValue('[data-title]'), '断电恢复测试', '重开应恢复标题')
    assert.match(await page.inputValue('[data-body]'), /没发布的草稿正文/, '重开应恢复正文')
    pass('草稿自动存本机，刷新后仍在并标注“未发布”，重开恢复内容')
    await ctx.close()
  } catch (e) { fail('测试 B（草稿恢复）', e) }

  /* ── C：站点文字：表单只放文字项，改一项保留注释/顺序/其它项 ── */
  try {
    server.reset()
    const {ctx, page} = await newPage()
    await gotoWrite(page)
    await page.click('[data-edit-site]')
    await page.locator('#w-site:not([hidden])').waitFor()
    await page.locator('[data-path="home.motto"]').waitFor()
    for (const bad of ['contact.email', 'contact.github', 'game.url', 'footer.since', 'article.licenseUrl']) {
      assert.equal(await page.locator(`[data-path="${bad}"]`).count(), 0, bad + ' 不应进表单')
    }
    assert.equal(await page.locator('[data-path^="contact."]').count(), 0, 'contact 整组不应进表单')
    assert.equal(await page.locator('[data-path^="article.rewardItems"]').count(), 0, 'rewardItems 不应进表单')
    assert.equal(await page.locator('[data-path="site.name"]').count(), 1, 'site.name 应在表单')
    assert.equal(await page.locator('[data-path="home.blow"]').count(), 1, 'home.blow 应在表单')
    const NEWMO = '先行动，再完善——冒号: "引号" 也要正确'
    await page.locator('[data-path="home.motto"]').fill(NEWMO)
    await page.click('[data-save-site]')
    await page.waitForFunction(() => /已记录|发布/.test(document.querySelector('[data-site-state]').textContent))
    await page.click('[data-back-list2]')
    await publishAndWait(page)
    const origSite = readFileSync(join(ROOT, 'content', 'site.yml'), 'utf8').replace(/\r\n?/g, '\n')
    const newSite = server.getFile('content/site.yml').content.replace(/\r\n?/g, '\n')
    assert.ok(newSite.includes('# 首页副标题'), 'site.yml 注释应保留')
    assert.ok(newSite.includes('# Helo 博客的全站文字'), '首行注释应保留')
    const obj = yaml.load(newSite, {schema: yaml.CORE_SCHEMA})
    assert.equal(obj.home.motto, NEWMO, 'motto 应更新且带引号冒号往返正确')
    assert.equal(obj.site.name, "I'm Helo", '未改项保持不变')
    assert.equal(obj.home.blow, '吹一口气', '未改项保持不变')
    assert.ok(Array.isArray(obj.article.rewardItems), 'rewardItems 结构保留')
    const a = origSite.split('\n'), b = newSite.split('\n')
    assert.equal(b.length, a.length, '站点文字行数不应变化')
    const diffs = a.map((line, i) => line === b[i] ? -1 : i).filter(i => i >= 0)
    assert.equal(diffs.length, 1, '只应改动 motto 一行，实际改动行：' + JSON.stringify(diffs))
    assert.match(a[diffs[0]], /^\s*motto:/, '改动的应是 home.motto 行')
    assert.equal(newSite.includes(TOKEN), false, 'site.yml 不应含令牌')
    pass('站点文字：只放文字项；改一项后注释/顺序/其它项原样保留')
    await ctx.close()
  } catch (e) { fail('测试 C（站点文字）', e) }

  /* ── D：令牌错误提示（不泄露令牌本身） ── */
  try {
    server.reset()
    const {ctx, page} = await newPage({token: '', strip: true})
    await page.goto(WRITE)
    await page.locator('#w-auth:not([hidden])').waitFor()
    await page.fill('[data-key]', 'gh_bad')
    await page.click('[data-save-key]')
    await page.waitForFunction(() => !/正在检查/.test(document.querySelector('[data-key-hint]').textContent))
    const hint1 = await page.textContent('[data-key-hint]')
    assert.match(hint1, /权限|找不到|GitHub/, 'gh_bad 应给可读原因：' + hint1)
    assert.equal(hint1.includes('gh_bad'), false, '错误提示不应含令牌')
    assert.equal(await page.evaluate(() => localStorage.getItem('helo-gh-token')), null, '验证失败不应保存令牌')
    await page.fill('[data-key]', 'gh_expired')
    await page.click('[data-save-key]')
    await page.waitForFunction(() => /无效|过期/.test(document.querySelector('[data-key-hint]').textContent))
    const hint2 = await page.textContent('[data-key-hint]')
    assert.match(hint2, /无效或已过期/, '过期令牌应提示：' + hint2)
    assert.equal(hint2.includes('gh_expired'), false, '错误提示不应含令牌')
    assert.equal(await page.evaluate(() => localStorage.getItem('helo-gh-token')), null)
    pass('令牌错误给出可读原因（权限不足 / 过期），不保存、不回显令牌')
    await ctx.close()
  } catch (e) { fail('测试 D（令牌错误）', e) }

  /* ── E：冲突重试 ── */
  try {
    server.reset()
    const {ctx, page} = await newPage()
    await gotoWrite(page)
    await page.click('[data-new-post]')
    await page.fill('[data-title]', '冲突重试测试')
    await page.fill('[data-category]', '日志')
    await page.fill('[data-body]', '内容')
    await waitDraftSaved(page)
    await page.waitForTimeout(500)
    server.simulateConflict()
    await page.click('[data-publish]')
    await page.waitForFunction(() => /重新|正在上线|已上线/.test(document.querySelector('[data-publish-state]').textContent), {timeout: 15000})
    await waitPublished(page)
    const tree = server.getTree()
    assert.ok(tree.includes('content/posts/external.md'), '外部改动应在树里（合并未丢）')
    let hasNew = false
    for (const p of tree.filter(x => x.startsWith('content/posts/'))) {
      if (/冲突重试测试/.test(server.getFile(p).content)) hasNew = true
    }
    assert.ok(hasNew, '重试后本篇应提交成功')
    assert.equal(server.getFile('content/posts/external.md').content.includes('别处加的'), true, '冲突期间外部提交内容应保留')
    pass('发布遇到并发冲突：自动重新拉取后重试一次并成功，外部改动不丢')
    await ctx.close()
  } catch (e) { fail('测试 E（冲突重试）', e) }

  /* ── F：改已有文章不改 slug ── */
  try {
    server.reset()
    const {ctx, page} = await newPage()
    await gotoWrite(page)
    const origPath = 'content/posts/first-post.md'
    const orig = parseFm(server.getFile(origPath).content).fm
    await page.locator('.w-art', {hasText: '我的第一篇博客'}).first().click()
    await page.locator('#w-edit:not([hidden])').waitFor()
    const NEWTITLE = '改标题: "引号" 往返'
    await page.fill('[data-title]', NEWTITLE)
    await page.fill('[data-body]', '编辑后的正文 $a^2+b^2=c^2$。')
    await waitDraftSaved(page)
    await page.waitForTimeout(500)
    await publishAndWait(page)
    const tree = server.getTree()
    const posts = tree.filter(p => p.startsWith('content/posts/'))
    assert.equal(posts.length, readdirSync(join(ROOT, 'content', 'posts')).filter(f => f.endsWith('.md')).length, '改已有文章不应多出新文件')
    const updated = server.getFile(origPath)
    assert.ok(updated, '原文件路径应保留')
    const fm2 = parseFm(updated.content)
    assert.equal(fm2.fm.title, NEWTITLE, '标题应更新且带引号冒号往返正确')
    assert.equal(fm2.fm.slug, orig.slug, '改已有文章不能改 slug')
    assert.equal(fm2.fm.category, orig.category, '未改字段应保留')
    assert.match(fm2.body, /编辑后的正文/, '正文应更新')
    assert.equal(server.getFile('content/posts/trigonometry.md').content, readFileSync(join(ROOT, 'content', 'posts', 'trigonometry.md'), 'utf8'), '其它文章不应被改动')
    pass('改已有文章：标题/正文更新，文件路径与 slug 保持不变')
    await ctx.close()
  } catch (e) { fail('测试 F（改已有文章不改 slug）', e) }

  /* ── G：删除文章 ── */
  try {
    server.reset()
    const {ctx, page} = await newPage()
    await gotoWrite(page)
    await page.locator('.w-art', {hasText: '每日已办'}).first().click()
    await page.locator('#w-edit:not([hidden])').waitFor()
    assert.ok(await page.isVisible('[data-delete-post]'), '已有文章应显示删除按钮')
    page.once('dialog', d => d.accept())
    await page.click('[data-delete-post]')
    await page.locator('#w-edit').waitFor({state: 'hidden'})
    await publishAndWait(page)
    const tree = server.getTree()
    assert.equal(tree.includes('content/posts/daily-done.md'), false, '待删除文章应从提交树里移除')
    assert.equal(tree.filter(p => p.startsWith('content/posts/')).length, POSTS - 1, '删除后应剩 ' + (POSTS - 1) + ' 篇')
    await page.waitForFunction(n => document.querySelectorAll('.w-art').length === n, POSTS - 1)
    assert.equal(await page.locator('.w-art').count(), POSTS - 1, '列表应刷新为 ' + (POSTS - 1) + ' 篇')
    pass('删除文章：确认后随发布提交 sha:null，树与列表都移除')
    await ctx.close()
  } catch (e) { fail('测试 G（删除文章）', e) }

  /* ── H：CSP 实际生效 + 预览 iframe 沙箱与 XSS + 预览图片/样式 ── */
  try {
    server.reset()
    const {ctx, page, logs} = await newPage({token: '', strip: false})
    const before = server.getRequests().length
    await page.goto(WRITE)
    await page.locator('#w-auth:not([hidden])').waitFor()
    const cspText = await page.getAttribute('meta[http-equiv="Content-Security-Policy"]', 'content')
    assert.ok(cspText, '写作页应有 CSP meta')
    assert.equal(/unsafe-eval/i.test(cspText) || /script-src[^;]*unsafe-inline/i.test(cspText), false, 'CSP 脚本不应含 unsafe-inline/unsafe-eval')
    assert.match(cspText, /(?:^|;)\s*connect-src https:\/\/api\.github\.com(?:;|$)/, 'CSP connect-src 只应给 api.github.com')
    assert.match(cspText, /(?:^|;)\s*script-src 'self'(?:;|$)/, 'CSP script-src 只应给 self')
    assert.match(cspText, /(?:^|;)\s*default-src 'none'(?:;|$)/, 'CSP default-src 应为 none')
    // 内联脚本应被 CSP 拦住
    await page.evaluate(() => {
      window.__inline = 0
      window.__violations = []
      document.addEventListener('securitypolicyviolation', e => window.__violations.push(e.effectiveDirective))
      const s = document.createElement('script')
      s.textContent = 'window.__inline = 1'
      document.body.append(s)
    })
    await page.waitForTimeout(200)
    assert.equal(await page.evaluate(() => window.__inline), 0, 'CSP 应拦住内联脚本')
    // 连接非 api.github.com 应被 connect-src 拦住（不真正发请求）
    await page.evaluate(url => { fetch(url).catch(() => {}) }, server.url + '/__test/csp-leak')
    await page.waitForTimeout(300)
    assert.equal(server.getRequests().slice(before).some(r => r.includes('/__test/csp-leak')), false, 'CSP connect-src 应拦住本机地址')
    const violations = await page.evaluate(() => window.__violations)
    assert.ok(violations.includes('script-src-elem') || violations.includes('script-src'), '应触发 script-src 违规：' + JSON.stringify(violations))
    assert.ok(violations.includes('connect-src'), '应触发 connect-src 违规：' + JSON.stringify(violations))

    // 跳过令牌进入写作页（loadPosts 请求本机假 API 会被 CSP connect-src 拦住，不会联网）
    await page.click('[data-skip-key]')
    await page.locator('#w-app:not([hidden])').waitFor()
    await page.waitForFunction(() => !/正在读取/.test(document.querySelector('[data-list-note]').textContent), {timeout: 6000})
    assert.equal(server.getApiLog().length, 0, '真实 CSP 下不应把请求发到本机假 API')
    pass('CSP 实际生效：内联脚本、非 api.github.com 连接都被拦；开发用假 API 在真实 CSP 下也不会生效')

    // 新建一篇带 XSS 载荷/公式/图片的文章，看列表/预览/沙箱
    await page.click('[data-new-post]')
    await page.locator('#w-edit:not([hidden])').waitFor()
    const XSS_TITLE = '<img src=x onerror="window.__xss=1">标题'
    await page.fill('[data-title]', XSS_TITLE)
    await page.fill('[data-category]', '"><script>window.__xss=2</script>')
    await page.fill('[data-tags]', '<svg onload="window.__xss=3">'); await page.press('[data-tags]', 'Enter')
    await page.fill('[data-body]', '<script>window.__xss=4;window.parent.__xss=40</script>\n\n<img src=x onerror="window.__xss=5">\n\n<a href="javascript:window.__xss=7">原始链接</a>\n\n[点我](javascript:window.__xss=6)\n\n**粗体** 公式 $E=mc^2$\n')
    await page.setInputFiles('input[data-image-file]', {name: 'x.png', mimeType: 'image/png', buffer: PNG})
    await page.waitForFunction(() => /!\[/.test(document.querySelector('[data-body]').value), {timeout: 8000})
    await waitDraftSaved(page)
    // 列表标题用 textContent，不会把 HTML 当标签
    await page.click('[data-back-list]')
    await page.waitForFunction(() => [...document.querySelectorAll('.w-art-t')].some(e => e.textContent.includes('标题')))
    assert.equal(await page.locator('.w-art img, .w-art script, .w-art svg').count(), 0, '列表标题不应被当作 HTML 注入')
    await page.locator('.w-art', {hasText: '标题'}).first().click()
    await page.locator('#w-edit:not([hidden])').waitFor()
    await page.waitForFunction(() => (document.querySelector('[data-preview]') || {}).srcdoc && /class="katex"/.test(document.querySelector('[data-preview]').srcdoc), {timeout: 8000})
    // 预览 iframe 必须 sandbox 且无 allow-scripts / allow-same-origin
    const sandbox = await page.getAttribute('[data-preview]', 'sandbox')
    assert.notEqual(sandbox, null, '预览 iframe 必须设置 sandbox')
    assert.equal(/\ballow-scripts\b|\ballow-same-origin\b/.test(sandbox || ''), false, '预览 iframe 不能有 allow-scripts / allow-same-origin')
    const frame = page.frameLocator('[data-preview]')
    await frame.locator('.prose').waitFor({state: 'attached', timeout: 8000})
    // 点击 javascript: 链接也不能执行
    const jsLinks = frame.locator('a[href^="javascript"]')
    if (await jsLinks.count()) await jsLinks.first().evaluate(a => { try { a.click() } catch {} }).catch(() => {})
    await page.waitForTimeout(400)
    const frameState = await frame.locator('body').evaluate(() => ({
      xss: window.__xss,
      imgNw: (document.querySelector('.prose img[src^="data:"]') || {}).naturalWidth,
      katex: !!document.querySelector('.katex'),
      bold: !!document.querySelector('.prose strong'),
      paper: getComputedStyle(document.documentElement).getPropertyValue('--paper').trim(),
    }))
    const parentState = await page.evaluate(() => ({
      xss: window.__xss,
      injectedImgs: document.querySelectorAll('#w-edit img, #w-list img').length,
    }))
    assert.equal(parentState.xss, undefined, '父页面不应被 XSS 命中')
    assert.equal(frameState.xss, undefined, '沙箱预览里脚本/onerror/javascript: 链接都不应执行')
    assert.equal(parentState.injectedImgs, 0, '标题/分类/标签不应被当作 HTML 插入父页面')
    assert.ok(frameState.katex, '预览公式应渲染')
    assert.ok(frameState.bold, '预览加粗应渲染')
    assert.ok(frameState.imgNw > 0, '沙箱预览里图片应可见（naturalWidth>0）')
    assert.ok(frameState.paper, '沙箱预览应加载站点样式（--paper 应有值）')
    assert.equal(logs.some(l => l.includes('gh_ok')), false)
    pass('预览 iframe 无 allow-scripts/allow-same-origin；Markdown 的 script、onerror、javascript: 链接都不执行；图片与样式可见')
    await ctx.close()
  } catch (e) { fail('测试 H（CSP / 预览沙箱 / XSS）', e) }

  /* ── I：线上（非 localhost）忽略 helo-write-api，请求只发往 api.github.com ── */
  try {
    server.reset()
    const ctx = await browser.newContext({viewport: {width: 1440, height: 900}, locale: 'zh-CN'})
    const page = await ctx.newPage()
    page.setDefaultTimeout(15000)
    await page.addInitScript(([api]) => {
      localStorage.setItem('helo-theme', 'light')
      localStorage.setItem('helo-write-api', api)
    }, [server.url])
    const captured = []
    // 用 https://api.github.com 作为页面来源模拟非本机域名：静态资源从本地转发，
    // /repos/ 请求记录下来并返回 401（同源，不触发 CORS 预检，也保证不联网）
    await page.route('https://api.github.com/**', async route => {
      const u = new URL(route.request().url())
      if (u.pathname.startsWith('/blog/')) {
        const res = await fetch(server.url + u.pathname + u.search)
        const body = Buffer.from(await res.arrayBuffer())
        await route.fulfill({status: res.status, headers: {'content-type': res.headers.get('content-type') || 'application/octet-stream'}, body})
      } else {
        captured.push(route.request().url())
        await route.fulfill({status: 401, headers: {'content-type': 'application/json'}, body: JSON.stringify({message: 'Bad credentials'})})
      }
    })
    const beforeLocal = server.getRequests().length
    await page.goto('https://api.github.com/blog/write/')
    await page.locator('#w-auth:not([hidden])').waitFor()
    await page.click('[data-skip-key]')
    await page.waitForFunction(() => !/正在读取/.test(document.querySelector('[data-list-note]').textContent), {timeout: 6000})
    await page.waitForTimeout(300)
    assert.ok(captured.length > 0, '线上域名应尝试请求 api.github.com')
    assert.ok(captured.every(u => u.startsWith('https://api.github.com/repos/M-cafe/blog')), '请求只应发往 api.github.com：' + JSON.stringify(captured))
    const localAfter = server.getRequests().slice(beforeLocal)
    assert.equal(localAfter.some(r => r.includes('/repos/')), false, '线上域名不应把请求发到 helo-write-api 指定的地址')
    assert.equal(server.getApiLog().length, 0, '假 API 不应收到线上域名的请求')
    pass('线上（非 127.0.0.1/localhost）忽略 helo-write-api，请求只发往 https://api.github.com')
    await ctx.close()
  } catch (e) { fail('测试 I（线上忽略开发用 API 开关）', e) }
} finally {
  await browser.close().catch(() => {})
  await server.close()
}

const failed = results.filter(r => r[0] === 'FAIL').length
console.log('\n===== 结果 =====')
for (const [s, n] of results) console.log(s === 'PASS' ? '通过 ·' : '失败 ·', n)
console.log(failed ? `\n${failed} 项失败` : `\n全部 ${results.length} 项通过`)
if (failed) process.exitCode = 1
