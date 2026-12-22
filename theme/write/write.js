// 写作页逻辑：浏览器里用作者的 GitHub 令牌直连 api.github.com，
// 把 Markdown / 图片 / 站点文字一次提交到 source 分支，交给 publish 工作流发布。
// 令牌只存 localStorage；来自仓库的文字一律用 textContent 插入；预览只在沙箱 iframe 里。
import { createRenderer, splitFrontMatter } from './markdown.mjs'

const cfg = (() => { try { return JSON.parse(document.getElementById('wcfg').textContent) } catch { return {} } })()
const OWNER = cfg.owner || 'M-cafe'
const REPO = cfg.repo || 'blog'
const BRANCH = cfg.branch || 'source'
const POSTS_DIR = cfg.postsDir || 'content/posts'
const IMAGES_DIR = cfg.imagesDir || 'content/images'
const SITE_FILE = cfg.siteFile || 'content/site.yml'
const SITE_URL = (cfg.siteUrl || 'https://m-cafe.github.io/blog/').replace(/\/+$/, '') + '/'

const KEY_TOKEN = 'helo-gh-token'
const KEY_API = 'helo-write-api'
const KEY_THEME = 'helo-theme'
const DRAFT = 'helo-draft:'
const SITE_DRAFT = 'helo-draft:site'

const store = {
  get(k) { try { return localStorage.getItem(k) } catch { return null } },
  set(k, v) { try { localStorage.setItem(k, v) } catch {} },
  del(k) { try { localStorage.removeItem(k) } catch {} },
}
// 线上永远只请求 api.github.com。开发用假 API 开关只在 127.0.0.1/localhost 上生效，
// 且只能指向本机地址，避免有人用链接/脚本改写 API 地址把令牌骗走。
const PROD_API = 'https://api.github.com'
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1'])
const api = () => {
  if (LOCAL_HOSTS.has(location.hostname)) {
    const raw = store.get(KEY_API)
    if (raw) {
      try {
        const u = new URL(raw)
        if ((u.protocol === 'http:' || u.protocol === 'https:') && LOCAL_HOSTS.has(u.hostname)) return u.origin
      } catch {}
    }
  }
  return PROD_API
}
const token = () => store.get(KEY_TOKEN) || ''

const $ = (s, el = document) => el.querySelector(s)
const $$ = (s, el = document) => [...el.querySelectorAll(s)]
const escHtml = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const announce = msg => { const el = $('[data-announce]'); if (el) el.textContent = msg }

/* ─────────── 日期：保住作者写的墙上时间与原始时区，不做浏览器时区换算 ─────────── */
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(Z|[+-]\d{2}:\d{2})$/
function splitDate(s) {
  const m = DATE_RE.exec(String(s || '').trim())
  if (!m) return null
  return { ymd: `${m[1]}-${m[2]}-${m[3]}`, hm: `${m[4]}:${m[5]}`, sec: m[6] || '00', off: m[7] }
}
function nowWall() {
  const d = new Date(), p = n => String(n).padStart(2, '0'), z = -d.getTimezoneOffset(), sg = z >= 0 ? '+' : '-', a = Math.abs(z)
  return { ymd: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, hm: `${p(d.getHours())}:${p(d.getMinutes())}`, sec: p(d.getSeconds()), off: `${sg}${p(Math.floor(a / 60))}:${p(a % 60)}` }
}
const joinDate = dt => `${dt.ymd}T${dt.hm}:${dt.sec}${dt.off}`

/* ─────────── YAML 标量：只在需要时加引号，保证带冒号/引号的标题也正确 ─────────── */
function encodeScalar(v) {
  const s = String(v)
  if (s === '') return '""'
  // YAML CORE_SCHEMA 会把 null/true/false/数字解析成非字符串，这里统一加引号保住原样
  const reserved = /^(?:null|~|true|false)$/i.test(s) || /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i.test(s)
  const safe = !reserved &&
    /^[\p{L}\p{N}][\p{L}\p{N} \-_.:;,!?()'"%&+*<>=@/]*$/u.test(s) &&
    !/:\s/.test(s) && !/:$/.test(s) && !/(^|\s)#/.test(s) && !/^[-?:,[\]{}#&*!|>'"%@`]/.test(s) && s === s.trim()
  return safe ? s : JSON.stringify(s)
}
function parseScalar(raw) {
  raw = raw.replace(/[ \t]+$/, '')
  if (!raw) return ''
  if (raw[0] === '"') { try { return JSON.parse(raw) } catch { return raw } }
  if (raw[0] === "'") { const e = raw.lastIndexOf("'"); return e > 0 ? raw.slice(1, e).replace(/''/g, "'") : raw }
  const ci = raw.search(/\s#/)
  return ci >= 0 ? raw.slice(0, ci).replace(/[ \t]+$/, '') : raw
}

/* ─────────── 站点文字：按行号区间逐项替换，未改动的行（含注释）原样保留 ─────────── */
const L_MAP = /^([ \t]*)([A-Za-z0-9_]+):([ \t].*|)$/
const L_BLOCK = /^([ \t]*)([A-Za-z0-9_]+):([ \t]*)([|>][+-]?\d*)[ \t]*$/
const L_SEQ = /^([ \t]*)(-[ \t]+)(.*)$/

function parseSite(text) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const fields = []       // 每个叶子占一段连续行号 [start,end]
  const groups = {}       // 顶层键 -> 上方中文注释（做分组标题）
  const stack = []        // {indent, key, group}
  let seqOwner = null, seqIndex = -1, comment = ''

  const pushInline = (start, prefix, path, group, value, label) => { fields.push({ kind: 'inline', start, end: start, prefix, path, group, value, label: label || comment || path }) }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (line.trim() === '') continue
    if (/^[ \t]*#/.test(line)) { if (!comment) comment = line.replace(/^[ \t]*#[ \t]?/, '').trim(); continue }

    const bm = L_BLOCK.exec(line)
    if (bm) {
      const indent = bm[1].length
      while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop()
      const parent = stack[stack.length - 1]
      const path = [...stack.map(s => s.key), bm[2]].join('.')
      const group = (parent && parent.group) || bm[2]
      stack.push({ indent, key: bm[2], group })
      // 块内容 = 之后所有缩进 > indent 的行（含块内空行），去掉尾部空行
      let j = i + 1, last = i
      for (; j < lines.length; j++) {
        const t = lines[j]
        if (t.trim() === '') continue
        if (t.search(/\S/) <= indent) break
        last = j
      }
      const content = lines.slice(i + 1, last + 1)
      let bi = indent + 2
      for (const c of content) { if (c.trim()) { bi = c.search(/\S/); break } }
      const rawValue = content.map(c => (c.trim() === '' ? '' : c.slice(bi))).join('\n')
      fields.push({ kind: 'multiline', start: i, end: last, header: line.slice(0, (line.indexOf(bm[4]) >= 0 ? line.indexOf(bm[4]) : line.length) + bm[4].length), indent, blockIndent: bi, path, group, value: rawValue, label: comment || path })
      if (i === 0 || bm[1] === '') groups[bm[2]] = comment || bm[2]
      comment = ''
      continue
    }

    const mm = L_MAP.exec(line)
    if (mm) {
      const indent = mm[1].length, key = mm[2], raw = mm[3]
      while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop()
      seqOwner = null
      const parent = stack[stack.length - 1]
      const group = (parent && parent.group) || key
      if (raw.trim() === '') {
        stack.push({ indent, key, group })
        if (indent === 0) groups[key] = comment || key
        comment = ''
        continue
      }
      const path = [...stack.map(s => s.key), key].join('.')
      stack.push({ indent, key, group })
      pushInline(i, mm[1] + key + ':', path, group, parseScalar(raw))
      comment = ''
      continue
    }

    const sm = L_SEQ.exec(line)
    if (sm) {
      const indent = sm[1].length
      if (!seqOwner || seqOwner.indent !== indent) {
        while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop()
        seqOwner = { indent, path: stack.map(s => s.key).join('.'), group: (stack[stack.length - 1] || {}).group }
        seqIndex = -1
      }
      seqIndex++
      const content = sm[3]
      if (L_MAP.test(content)) { comment = ''; continue }     // 映射项（rewardItems）不进表单
      pushInline(i, sm[1] + sm[2], `${seqOwner.path}[${seqIndex}]`, seqOwner.group, parseScalar(content))
      comment = ''
      continue
    }
    comment = ''
  }
  return { fields, groups, lines }
}

function applySiteEdits(text, values) {
  const { fields, lines } = parseSite(text)
  const byStart = new Map(fields.map(f => [f.start, f]))
  const out = []
  for (let i = 0; i < lines.length; i++) {
    const f = byStart.get(i)
    if (!f) { out.push(lines[i]); continue }
    const nv = f.path in values ? values[f.path] : f.value
    if (nv === f.value) { for (let j = i; j <= f.end; j++) out.push(lines[j]); i = f.end; continue }
    if (f.kind === 'inline') out.push(f.prefix + (f.prefix.endsWith(':') ? ' ' : '') + encodeScalar(nv))
    else {
      const pad = ' '.repeat(f.blockIndent)
      out.push(f.header)
      for (const ln of String(nv).replace(/\r\n?/g, '\n').split('\n')) out.push(ln === '' ? '' : pad + ln)
    }
    i = f.end
  }
  return out.join('\n')
}

/* ─────────── Markdown front matter ─────────── */
const renderer = createRenderer({ MarkdownIt: window.markdownit, katex: window.katex })

function buildFrontMatter(d) {
  const lines = [
    `title: ${encodeScalar(d.title)}`,
    `date: ${JSON.stringify(joinDate(d.date))}`,
    `updated: ${JSON.stringify(joinDate(d.updated))}`,
    `category: ${encodeScalar(d.category)}`,
    `tags: [${d.tags.map(t => encodeScalar(t)).join(', ')}]`,
    `slug: ${encodeScalar(d.slug)}`,
  ]
  if (d.cover) lines.push(`cover: ${encodeScalar(d.cover)}`)
  if (d.excerpt) lines.push(`excerpt: ${encodeScalar(d.excerpt)}`)
  return '---\n' + lines.join('\n') + '\n---\n\n'
}
const buildMarkdown = d => buildFrontMatter(d) + (d.body.replace(/\s+$/, '') || '') + '\n'

function parsePost(text) {
  const { frontMatter, body } = splitFrontMatter(text)
  let fm = {}
  if (frontMatter != null) { try { fm = window.jsyaml.load(frontMatter, { schema: window.jsyaml.CORE_SCHEMA }) || {} } catch { fm = {} } }
  const date = splitDate(fm.date) || nowWall()
  return {
    title: String(fm.title ?? '').trim(),
    category: String(fm.category ?? '').trim(),
    tags: Array.isArray(fm.tags) ? fm.tags.map(t => String(t).trim()).filter(Boolean) : [],
    slug: String(fm.slug ?? '').trim(),
    cover: fm.cover ? String(fm.cover).trim() : '',
    excerpt: fm.excerpt ? String(fm.excerpt) : '',
    date,
    updated: splitDate(fm.updated) || date,
    body: (body || '').trim(),
  }
}

/* ─────────── slug 与文件名 ─────────── */
function makeSlug(title, dt) {
  // slug 会同时进入网址和 dist 文件名：去掉路径分隔符、Windows 非法字符、URL 保留字符与首尾点/横线
  const seg = String(title || '').trim()
    .replace(/[\\/:*?"<>|#%\x00-\x1f\x7f]/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
  return `${dt.ymd.replace(/-/g, '/')}/${seg && seg !== '.' && seg !== '..' ? seg : 'new-post'}`
}
function makeFilename(title, slug, dt, taken) {
  let base = String(title || '').trim()
  let name = /^[\x20-\x7e]+$/.test(base)
    ? base.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48)
    : ''
  if (!name) name = `post-${dt.ymd.replace(/-/g, '')}-${fnv(slug).toString(36).slice(0, 5)}`
  let cand = name, n = 2
  while (taken.has(cand + '.md')) cand = `${name}-${n++}`
  return cand + '.md'
}
const fnv = s => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.codePointAt(0), 16777619); return (h >>> 0) }

/* ─────────── base64 ─────────── */
function bytesToB64(bytes) {
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin)
}
const utf8ToB64 = s => bytesToB64(new TextEncoder().encode(s))
function b64ToUtf8(b64) {
  const bin = atob(String(b64).replace(/\s+/g, ''))
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return new TextDecoder().decode(bytes)
}

/* ─────────── GitHub API ─────────── */
async function gh(path, opts = {}) {
  const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' }
  const tk = token()
  if (tk) headers.Authorization = 'Bearer ' + tk
  if (opts.body != null) headers['Content-Type'] = 'application/json'
  let res
  try {
    res = await fetch(api().replace(/\/+$/, '') + path, { method: opts.method || 'GET', headers, body: opts.body != null ? JSON.stringify(opts.body) : undefined, credentials: 'omit', referrerPolicy: 'no-referrer' })
  } catch (e) { throw new ApiError('net') }
  if (res.status === 204) return null
  let data = null
  try { data = await res.json() } catch {}
  if (!res.ok) throw new ApiError('http', res.status, data)
  return data
}
class ApiError extends Error {
  constructor(kind, status, data) { super(kind); this.kind = kind; this.status = status; this.data = data }
}
function friendly(err) {
  if (err instanceof ApiError) {
    if (err.kind === 'net') return '连不上 GitHub，请检查网络后再试。草稿已留在这台设备上。'
    const s = err.status
    if (s === 401) return '钥匙（令牌）无效或已过期，请换一把新的。'
    if (s === 403) return '这把钥匙权限不够：Repository access 要勾选 ' + REPO + '，Contents 设成 Read and write。'
    if (s === 404) return '找不到仓库 ' + REPO + '，或这把钥匙没有它的权限。'
    const msg = err.data && err.data.message ? err.data.message : ''
    return 'GitHub 返回了错误（' + s + '）' + (msg ? '：' + msg : '，请稍后再试。')
  }
  return err && err.message ? err.message : '出错了，请稍后再试。'
}

/* ─────────── 应用状态 ─────────── */
const state = { posts: [], drafts: new Map(), view: 'list', current: null, currentDraft: null, mode: 'write', categories: [], tags: [], siteText: '', siteFields: [], siteGroups: {}, siteBase: '', busy: false }

const draftKey = d => DRAFT + d.id
function loadDrafts() {
  state.drafts.clear()
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i)
    if (!k || !k.startsWith(DRAFT) || k === SITE_DRAFT) continue
    try { const d = JSON.parse(store.get(k)); if (d && d.id) state.drafts.set(d.id, d) } catch {}
  }
}
function saveDraft(d) { d.savedAt = Date.now(); store.set(draftKey(d), JSON.stringify(d)); state.drafts.set(d.id, d) }
function dropDraft(id) { store.del(DRAFT + id); state.drafts.delete(id) }
const draftFor = (id) => state.drafts.get(id)

/* ─────────── 主题切换 ─────────── */
function initTheme() {
  const saved = store.get(KEY_THEME)
  const dark = saved ? saved === 'dark' : matchMedia('(prefers-color-scheme:dark)').matches
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  const btn = $('[data-w-theme]')
  const paint = () => {
    const d = document.documentElement.dataset.theme === 'dark'
    btn.innerHTML = d
      ? '<svg viewBox="-14 -14 28 28" aria-hidden="true"><path d="M-5 3Q-7 -4 -3 -8L0 -5L3 -8Q7 -4 5 3Q0 8 -5 3ZM-5 3L-9 6M5 3L9 6"/><path d="M0 6V13"/></svg>'
      : '<svg viewBox="-14 -14 28 28" aria-hidden="true"><circle class="on" r="4"/><path d="M0 -12V-8M0 8V12M-12 0H-8M8 0H12M-8.5 -8.5L-5.5 -5.5M5.5 5.5L8.5 8.5M8.5 -8.5L5.5 -5.5M-5.5 5.5L-8.5 8.5"/></svg>'
    btn.setAttribute('aria-label', d ? '切换到白天' : '切换到夜晚')
  }
  paint()
  btn.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'
    document.documentElement.dataset.theme = next
    store.set(KEY_THEME, next)
    paint()
    renderPreview()
  })
}

/* ─────────── 连接钥匙：验证 + 引导 ─────────── */
function showAuth(msg) {
  $('#w-auth').hidden = false
  $('#w-app').hidden = true
  if (msg != null) { const h = $('[data-key-hint]'); h.textContent = msg; if (/^(连不上|这把|钥匙|找不到|GitHub)/.test(msg)) h.dataset.err = '1'; else delete h.dataset.err }
}
function showApp() { $('#w-auth').hidden = true; $('#w-app').hidden = false; setView(state.view) }

async function validateToken() {
  await gh(`/repos/${OWNER}/${REPO}`)   // 抛错则由调用方转成中文提示
}

/* ─────────── 视图切换 ─────────── */
function setView(v) {
  state.view = v
  const app = $('#w-app')
  app.dataset.view = v
  $('#w-edit').hidden = v !== 'edit'
  $('#w-site').hidden = v !== 'site'
  $('#w-welcome').hidden = v !== 'list'
  if (v === 'list') renderList()
}

/* ─────────── 文章列表 ─────────── */
async function loadPosts() {
  $('[data-list-note]').textContent = '正在读取你的文章…'
  let items
  try { items = await gh(`/repos/${OWNER}/${REPO}/contents/${POSTS_DIR}?ref=${BRANCH}`) }
  catch (e) { $('[data-list-note]').textContent = friendly(e); return }
  if (!Array.isArray(items)) items = items ? [items] : []
  const posts = []
  for (const it of items) {
    if (!it || it.type !== 'file' || !it.name.endsWith('.md')) continue
    let text = ''
    try { text = it.content ? b64ToUtf8(it.content) : b64ToUtf8((await gh(`/repos/${OWNER}/${REPO}/contents/${it.path}?ref=${BRANCH}`)).content) }
    catch { continue }
    const p = parsePost(text)
    posts.push({ file: it.path, name: it.name, slug: p.slug, title: p.title || it.name, date: joinDate(p.date), parsed: p, raw: text })
  }
  posts.sort((a, b) => b.date.localeCompare(a.date))
  state.posts = posts
  state.categories = [...new Set(posts.map(p => p.parsed.category).filter(Boolean))]
  state.tags = [...new Set(posts.flatMap(p => p.parsed.tags))]
  renderList()
}

const postId = p => p.slug || p.name
function renderList() {
  const note = $('[data-list-note]')
  note.textContent = state.posts.length ? `共 ${state.posts.length} 篇。改好点“发布到网站”才会真正上线。` : '还没有文章，点“写新文章”开始。'
  const ol = $('[data-articles]')
  ol.textContent = ''
  // 仓库里的文章 + 本地新草稿，统一成行数据后按日期倒序
  const rows = state.posts
    .filter(p => !(draftFor(postId(p)) || {}).deleted)
    .map(p => ({ kind: 'post', id: postId(p), post: p, draft: draftFor(postId(p)), title: p.title, dateStr: p.date }))
  for (const d of state.drafts.values()) {
    if (!d.isNew || d.deleted) continue
    rows.push({ kind: 'new', id: d.id, draft: d, title: d.title, dateStr: joinDate(d.date) })
  }
  rows.sort((a, b) => String(b.dateStr).localeCompare(String(a.dateStr)))
  for (const r of rows) {
    const li = document.createElement('li')
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'w-art'
    if (state.current === r.id) btn.setAttribute('aria-current', 'true')
    const t = document.createElement('span'); t.className = 'w-art-t'; t.textContent = r.title || '（无标题）'
    const dd = document.createElement('span'); dd.className = 'w-art-d'; dd.textContent = String(r.dateStr || '').slice(0, 10)
    btn.append(t, dd)
    if (r.kind === 'post' && r.draft) {
      const b = document.createElement('span'); b.className = 'w-badge'; b.textContent = '未发布'; btn.append(b)
    } else if (r.kind === 'new') {
      const b = document.createElement('span'); b.className = 'w-badge'; b.textContent = '未发布'; btn.append(b)
    }
    btn.addEventListener('click', () => openPost(r.kind === 'new' ? r.draft : r.post))
    li.append(btn)
    ol.append(li)
  }
}

/* ─────────── 打开编辑器 ─────────── */
function draftFromPost(p) {
  const d = {
    id: postId(p), isNew: false, file: p.file, filename: p.name,
    slug: p.parsed.slug, cover: p.parsed.cover, excerpt: p.parsed.excerpt,
    title: p.parsed.title, category: p.parsed.category, tags: [...p.parsed.tags],
    date: p.parsed.date, updated: p.parsed.updated, body: p.parsed.body, images: [], deleted: false,
  }
  return d
}
function newDraft() {
  const dt = nowWall()
  const id = 'n:' + Math.random().toString(36).slice(2, 8)
  return { id, isNew: true, filename: null, slug: '', title: '', category: '', tags: [], date: dt, updated: dt, body: '', images: [], deleted: false }
}

function openPost(p) {
  const isDraft = !!p.isNew
  const id = isDraft ? p.id : postId(p)
  state.current = id
  let d = isDraft ? p : draftFor(id)
  if (!d) d = isDraft ? p : draftFromPost(p)
  state.currentDraft = d
  renderEditor(d)
  setView('edit')
  $('[data-title]').focus()
}

const tagList = d => d.tags
function renderEditor(d) {
  $('[data-edit-title]').textContent = d.isNew ? '写新文章' : (d.title || '修改文章')
  $('[data-title]').value = d.title || ''
  const dt = d.date
  $('[data-date]').value = `${dt.ymd}T${dt.hm}`
  $('[data-category]').value = d.category || ''
  const dl = $('[data-cats]'); dl.textContent = ''
  for (const c of state.categories) { const o = document.createElement('option'); o.value = c; dl.append(o) }
  $('[data-tags]').value = ''
  renderChips(d)
  $('[data-body]').value = d.body || ''
  $('[data-delete-post]').hidden = !!d.isNew
  setMode('write')
  updateDraftState(d)
  renderPreview()
}

function renderChips(d) {
  const ul = $('[data-chips]'); ul.textContent = ''
  d.tags.forEach((tag, i) => {
    const li = document.createElement('li'); li.className = 'w-chip'
    const sp = document.createElement('span'); sp.textContent = tag
    const x = document.createElement('button'); x.type = 'button'; x.textContent = '×'; x.setAttribute('aria-label', '删除标签 ' + tag)
    x.addEventListener('click', () => { d.tags.splice(i, 1); touch(d); renderChips(d) })
    li.append(sp, x); ul.append(li)
  })
}

let saveTimer = 0
function touch(d) {
  d.updated = nowWall()
  if (d.isNew && (!d.slug || !d.filename)) {
    d.slug = makeSlug(d.title, d.date)
    const taken = new Set([...state.posts.map(p => p.name), ...[...state.drafts.values()].filter(x => x.isNew && x !== d).map(x => x.filename).filter(Boolean)])
    d.filename = makeFilename(d.title, d.slug, d.date, taken)
  }
  $('[data-edit-title]').textContent = d.isNew ? '写新文章' : (d.title || '修改文章')
  clearTimeout(saveTimer)
  saveTimer = setTimeout(() => { saveDraft(d); updateDraftState(d); renderPreview() }, 400)
  updateDraftState(d, true)
}
function updateDraftState(d, dirty = false) {
  const line = $('[data-draft-state]')
  if (!line) return
  if (d.savedAt && !dirty) { const t = new Date(d.savedAt); line.textContent = `草稿已存 ${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}` }
  else if (dirty) line.textContent = '正在保存草稿…'
  else line.textContent = ''
}

/* ─────────── 编写 / 预览模式 ─────────── */
const WIDE = matchMedia('(min-width:1100px)')
function setMode(m) {
  state.mode = m
  for (const b of $$('.w-seg-btn')) b.setAttribute('aria-pressed', String(b.dataset.mode === m))
  const fields = $('.w-fields'), pw = $('[data-previewwrap]')
  if (WIDE.matches) { if (fields) fields.hidden = false; if (pw) pw.hidden = false }   // 宽屏并排，两者都显示
  else { if (fields) fields.hidden = m !== 'write'; if (pw) pw.hidden = m !== 'preview' }
  renderPreview()
}

function renderPreview() {
  const d = state.currentDraft; if (!d) return
  const iframe = $('[data-preview]'); if (!iframe) return
  iframe.setAttribute('sandbox', '')   // 预览只渲染静态 HTML/CSS：绝不给脚本，也不给同源
  const bodyHtml = renderer.render(d.body || '')
  // 未上传的图片：把生产路径换成 data: URL（沙箱 iframe 里 blob 常被挡，data 最稳）
  let html = bodyHtml
  for (const img of d.images || []) {
    const dataUrl = `data:${img.mime};base64,${img.b64}`
    html = html.replaceAll('"' + img.url + '"', '"' + dataUrl + '"').replaceAll("'" + img.url + "'", "'" + dataUrl + "'").replaceAll('(' + img.url + ')', '(' + dataUrl + ')')
  }
  const theme = document.documentElement.dataset.theme || 'light'
  const tags = (d.tags || []).map(t => `<li><a href="#">${escHtml(t)}</a></li>`).join('')
  // 复刻文章页结构（post-body + 空 stem + post-foot/tagline），让正文与标签和线上对齐
  const doc = `<!doctype html><html lang="zh-CN" data-theme="${theme}"><head><meta charset="utf-8">`
    + `<link rel="stylesheet" href="/blog/theme/site.css"><link rel="stylesheet" href="/blog/write/vendor/katex.min.css"></head>`
    + `<body class="k-post"><main class="post" id="main"><article>`
    + `<header class="post-head"><div><p class="crumb"><a href="#">${escHtml(d.category || '（未分类）')}</a></p>`
    + `<h1>${escHtml(d.title || '（还没有标题）')}</h1>`
    + `<p class="meta">写于 <time>${escHtml(joinDate(d.date).slice(0, 10))}</time></p></div></header>`
    + `<div class="post-body"><aside class="stem"></aside><div class="prose">${html || '<p>（正文是空的）</p>'}</div></div>`
    + (tags ? `<footer class="post-foot"><div class="tagline"><ul class="taglist">${tags}</ul></div></footer>` : '')
    + `</article></main></body></html>`
  iframe.srcdoc = doc
}

/* ─────────── 正文工具条 ─────────── */
function applyMd(kind) {
  const ta = $('[data-body]'), d = state.currentDraft
  const s = ta.selectionStart, e = ta.selectionEnd, val = ta.value, sel = val.slice(s, e)
  const wrap = (a, b) => { ta.value = val.slice(0, s) + a + (sel || '') + b + val.slice(e); const p = s + a.length + (sel || '').length; ta.setSelectionRange(p, p) }
  const prefixLine = p => { const ls = val.lastIndexOf('\n', s - 1) + 1; ta.value = val.slice(0, ls) + p + val.slice(ls); ta.setSelectionRange(s + p.length, e + p.length) }
  if (kind === 'bold') wrap('**', '**')
  else if (kind === 'heading') prefixLine('## ')
  else if (kind === 'quote') prefixLine('> ')
  else if (kind === 'list') prefixLine('- ')
  else if (kind === 'link') { ta.value = val.slice(0, s) + '[' + (sel || '文字') + '](https://)' + val.slice(e); ta.setSelectionRange(s + 1, s + 1 + (sel || '文字').length) }
  else if (kind === 'math') wrap('$', '$')
  else if (kind === 'mathblock') { ta.value = val.slice(0, s) + '\n$$\n' + (sel || '') + '\n$$\n' + val.slice(e); ta.setSelectionRange(s + 4, s + 4 + (sel || '').length) }
  else if (kind === 'image') { $('[data-image-file]').click(); return }
  ta.focus()
  d.body = ta.value; touch(d)
}

/* ─────────── 图片：压缩 + 上传 + 插入 ─────────── */
async function compressImage(file) {
  const bmp = await createImageBitmap(file)
  const max = 2000
  let w = bmp.width, h = bmp.height
  if (w > max || h > max) { if (w >= h) { h = Math.round(h * max / w); w = max } else { w = Math.round(w * max / h); h = max } }
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h
  const ctx = cv.getContext('2d'); ctx.drawImage(bmp, 0, 0, w, h); bmp.close && bmp.close()
  const toBlob = type => new Promise(res => { try { cv.toBlob(b => res(b), type, 0.85) } catch { res(null) } })
  let mime = 'image/webp', ext = 'webp', out = await toBlob('image/webp')
  if (!out) { out = await toBlob('image/jpeg'); mime = 'image/jpeg'; ext = 'jpg' }
  if (!out) throw new Error('图片处理失败')
  const b64 = bytesToB64(new Uint8Array(await out.arrayBuffer()))
  return { b64, mime, ext, blob: out }
}
async function addImage(file, d) {
  const hint = $('[data-tool-hint]'); if (hint) hint.textContent = '正在处理图片…'
  try {
    const { b64, mime, ext, blob } = await compressImage(file)
    const day = d.date.ymd.replace(/-/g, '/')
    const tok = Math.random().toString(36).slice(2, 8) + fnv(file.name + d.body.length).toString(36).slice(0, 3)
    const url = `/blog/${day}/${tok}.${ext}`
    const local = URL.createObjectURL(blob)
    d.images.push({ path: `${IMAGES_DIR}/${day}/${tok}.${ext}`, url, local, b64, mime })
    const ta = $('[data-body]'); const s = ta.selectionStart
    const md = `\n![${d.title || '图片'}](${url})\n`
    ta.value = ta.value.slice(0, s) + md + ta.value.slice(s)
    d.body = ta.value; ta.focus(); ta.setSelectionRange(s + md.length, s + md.length)
    touch(d)
    if (hint) hint.textContent = '图片已插入，发布时会一起上传。'
  } catch (e) { if (hint) hint.textContent = '图片处理失败：' + (e.message || e) }
}

/* ─────────── 标签输入 ─────────── */
function commitTag(d) {
  const inp = $('[data-tags]')
  inp.value.split(/[,，]/).map(t => t.trim()).filter(Boolean).forEach(t => { if (!d.tags.includes(t)) d.tags.push(t) })
  inp.value = ''
  touch(d); renderChips(d)
}

/* ─────────── 站点文字 ─────────── */
async function openSite() {
  setView('site')
  const form = $('[data-site-form]'), st = $('[data-site-state]')
  let edited = null
  const pend = store.get(SITE_DRAFT)
  if (pend) { try { edited = JSON.parse(pend) } catch {} }
  if (state.siteText && !edited) { buildSiteForm(state.siteText, null, st); return }
  st.textContent = '正在读取站点文字…'
  try {
    const it = await gh(`/repos/${OWNER}/${REPO}/contents/${SITE_FILE}?ref=${BRANCH}`)
    state.siteText = b64ToUtf8(it.content); state.siteSha = it.sha
    buildSiteForm(state.siteText, edited, st)
    if (edited) st.textContent = '有未发布的站点文字改动，点“发布到网站”上线。'
    else st.textContent = ''
  } catch (e) { form.textContent = ''; st.textContent = friendly(e) }
}
// 判断一个站点文字叶子是不是“非纯文字”（网址/路径/数字/contact 整组）——这些不进表单
function isNonText(f) {
  if (f.group === 'contact') return true
  const v = String(f.value).trim()
  if (/^-?\d+(\.\d+)?$/.test(v)) return true                       // 数字（如 footer.since）
  if (/^(https?:|mailto:)/i.test(v) || v.startsWith('/')) return true   // 网址 / 路径
  if (/\.(url|image|licenseUrl|since|github|email)$/i.test(f.path)) return true
  return false
}
function buildSiteForm(text, edited, st) {
  const { fields, groups } = parseSite(text)
  state.siteFields = fields
  const form = $('[data-site-form]'); form.textContent = ''
  let sec = null, cur = null
  for (const f of fields) {
    if (isNonText(f)) continue   // 网址 / 路径 / 数字 / contact 整组不进表单，发布时原样保留
    if (cur !== f.group) {
      sec = document.createElement('div'); sec.className = 'w-sgroup'
      const legend = document.createElement('p'); legend.className = 'w-slegend'; legend.textContent = groups[f.group] || f.group
      sec.append(legend); form.append(sec); cur = f.group
    }
    const wrap = document.createElement('div'); wrap.className = 'w-sfield'
    const label = document.createElement('label')
    const b = document.createElement('b')
    b.textContent = f.label && f.label !== f.path ? f.label : f.path.split('.').pop()
    const sub = document.createElement('span'); sub.className = 'w-sub'; sub.textContent = f.path
    label.append(b, sub)
    const id = 'ws-' + fnv(f.path).toString(36)
    const val = edited && (f.path in edited) ? String(edited[f.path]) : String(f.value)
    const isMulti = f.kind === 'multiline' || /\n/.test(val)
    wrap.dataset.kind = isMulti ? 'multiline' : 'inline'
    const field = document.createElement(isMulti ? 'textarea' : 'input')
    if (!isMulti) field.type = 'text'
    field.value = val; field.id = id; field.dataset.path = f.path; field.dataset.orig = f.value
    label.setAttribute('for', id)
    wrap.append(label, field)
    field.addEventListener('input', () => {
      st.textContent = field.value !== field.dataset.orig ? '有未保存的改动。' : ''
    })
    sec.append(wrap)
  }
}
function collectSite() {
  const values = {}
  for (const f of $('[data-site-form]').querySelectorAll('[data-path]')) {
    if (f.value !== f.dataset.orig) values[f.dataset.path] = f.value
  }
  return values
}

/* ─────────── 删除文章 ─────────── */
function askDelete(d) {
  const msg = `要删除这篇《${d.title || '（无标题）'}》吗？\n\n点“确定”后会把它标记为待删除，等你“发布到网站”后，网站上这篇会消失。`
  if (!confirm(msg)) return
  if (d.isNew) { dropDraft(d.id); state.current = null; setView('list'); return }
  d.deleted = true; saveDraft(d); state.current = null; setView('list'); renderList()
  announce('这篇已标记为待删除，发布后从网站消失。')
}

/* ─────────── 发布：Git Data API 一次提交所有改动 ─────────── */
function collectChanges() {
  const md = [], images = [], dels = []
  for (const d of state.drafts.values()) {
    if (d.deleted) { if (!d.isNew && d.file) dels.push(d.file); continue }
    md.push({ path: POSTS_DIR + '/' + (d.filename || makeFilename(d.title, d.slug, d.date, new Set())), content: buildMarkdown(d) })
    for (const im of d.images || []) images.push({ path: im.path, b64: im.b64, mime: im.mime })
  }
  const siteBase = store.get(SITE_DRAFT)
  let site = null
  if (siteBase != null && state.siteText) { try { site = applySiteEdits(state.siteText, JSON.parse(siteBase)) } catch { site = null } }
  return { md, images, dels, site }
}

async function blobSha(content, encoding) { const r = await gh(`/repos/${OWNER}/${REPO}/git/blobs`, { method: 'POST', body: { content, encoding } }); return r.sha }

async function publish() {
  if (state.busy) return
  const ch = collectChanges()
  if (!ch.md.length && !ch.images.length && !ch.dels.length && ch.site == null) {
    $('[data-publish-state]').textContent = '没有发现待发布的改动。'; return
  }
  const titles = [...state.drafts.values()].filter(d => !d.deleted && d.title)
  const msg = commitMessage(ch, titles)
  state.busy = true
  const pub = $('[data-publish]'); pub.disabled = true
  const ps = $('[data-publish-state]')
  try {
    let ok = false, commitSha = null
    for (let attempt = 0; attempt < 2 && !ok; attempt++) {
      try { commitSha = await pushOnce(ch, msg); ok = true }
      catch (e) {
        if (e instanceof ApiError && (e.status === 409 || e.status === 422) && /sha|ref|does not match|stale|behind/i.test(String((e.data || {}).message || '')) && attempt === 0) {
          ps.textContent = '别处也改了仓库，正在重新合并后再试…'; continue
        }
        throw e
      }
    }
    ps.textContent = '已提交，正在上线…约一两分钟'; announce('已提交，正在上线。')
    pollActions(commitSha, ch)
  } catch (e) {
    ps.dataset.fail = '1'; ps.textContent = '发布失败：' + friendly(e) + ' 草稿已保留。'
    announce('发布失败，草稿已保留。')
    state.busy = false; pub.disabled = false
  }
}
function commitMessage(ch, titles) {
  const siteT = ch.site != null ? '站点文字' : null
  const parts = []
  if (ch.md.length === 1) parts.push(`《${(titles[0] || '新文章')}》`)
  else if (ch.md.length > 1) parts.push(`${ch.md.length} 篇文章`)
  if (siteT) parts.push(siteT)
  if (ch.dels.length) parts.push(`删除 ${ch.dels.length} 篇`)
  if (!parts.length) parts.push('内容')
  return '写作页：更新' + parts.join(' + ')
}

async function pushOnce(ch, msg) {
  const ref = await gh(`/repos/${OWNER}/${REPO}/git/ref/heads/${BRANCH}`)
  const baseSha = ref.object.sha
  const commit = await gh(`/repos/${OWNER}/${REPO}/git/commits/${baseSha}`)
  const baseTree = commit.tree.sha
  const tree = []
  for (const m of ch.md) tree.push({ path: m.path, mode: '100644', type: 'blob', sha: await blobSha(m.content, 'utf-8') })
  for (const im of ch.images) tree.push({ path: im.path, mode: '100644', type: 'blob', sha: await blobSha(im.b64, 'base64') })
  if (ch.site != null) tree.push({ path: SITE_FILE, mode: '100644', type: 'blob', sha: await blobSha(ch.site, 'utf-8') })
  for (const dl of ch.dels) tree.push({ path: dl, mode: '100644', type: 'blob', sha: null })
  const t = await gh(`/repos/${OWNER}/${REPO}/git/trees`, { method: 'POST', body: { base_tree: baseTree, tree } })
  // 显式指定作者/提交者，避免用账户默认邮箱；邮箱是 GitHub 提供的公开匿名地址
  const date = new Date().toISOString()
  const who = { name: 'helo', email: '198033060+M-cafe@users.noreply.github.com', date }
  const c = await gh(`/repos/${OWNER}/${REPO}/git/commits`, { method: 'POST', body: { message: msg, tree: t.sha, parents: [baseSha], author: who, committer: who } })
  await gh(`/repos/${OWNER}/${REPO}/git/refs/heads/${BRANCH}`, { method: 'PATCH', body: { sha: c.sha, force: false } })
  return c.sha
}

async function pollActions(sha, ch) {
  const ps = $('[data-publish-state]')
  const firstUrl = [...state.drafts.values()].filter(d => !d.deleted)[0]
  const target = firstUrl ? SITE_URL + encodeURI(firstUrl.slug || '') + '/' : SITE_URL
  for (let i = 0; i < 45; i++) {
    await new Promise(r => setTimeout(r, i === 0 ? 2500 : 8000))
    let runs = []
    try { runs = (await gh(`/repos/${OWNER}/${REPO}/actions/runs?head_sha=${sha}`)).workflow_runs || [] } catch { continue }
    if (!runs.length) continue
    const run = runs[0]
    if (!run) { ps.textContent = '已提交，正在排队发布…'; continue }
    if (run.status === 'queued' || run.status === 'in_progress') { ps.textContent = '正在上线…约一两分钟'; continue }
    if (run.conclusion === 'success') {
      for (const d of [...state.drafts.values()]) { for (const im of d.images || []) URL.revokeObjectURL(im.local); dropDraft(d.id) }
      store.del(SITE_DRAFT); state.siteBase = ''
      ps.textContent = ''; delete ps.dataset.fail; ps.dataset.ok = '1'
      const a = document.createElement('a'); a.href = target; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = '已上线，去看看 →'
      ps.textContent = '已上线 🎉 '; ps.append(a)
      announce('发布成功，网站已更新。')
      state.busy = false; $('[data-publish]').disabled = false
      await loadPosts(); state.current = null; setView('list')
      return
    }
    ps.dataset.fail = '1'
    ps.textContent = '上线失败，草稿已保留。'
    const link = document.createElement('a'); link.href = run.html_url; link.target = '_blank'; link.rel = 'noopener noreferrer'; link.textContent = '查看 Actions 运行'
    ps.append(' ', link)
    announce('上线失败，草稿已保留，可查看运行记录。')
    state.busy = false; $('[data-publish]').disabled = false
    return
  }
  ps.textContent = '已提交，仍在发布中，稍后刷新网站查看。'
  state.busy = false; $('[data-publish]').disabled = false
}

/* ─────────── 事件绑定 ─────────── */
function wire() {
  // 钥匙表单
  const kf = $('[data-keyform]')
  kf.addEventListener('submit', async ev => {
    ev.preventDefault()
    const val = $('[data-key]').value.trim()
    const hint = $('[data-key-hint]'); hint.textContent = '正在检查这把钥匙…'; delete hint.dataset.err
    if (!val) { hint.textContent = '请先粘贴一把令牌。'; hint.dataset.err = '1'; return }
    store.set(KEY_TOKEN, val)
    try { await validateToken(); store.set(KEY_TOKEN, val); $('[data-key]').value = ''; showApp(); await loadPosts(); openByParam() }
    catch (e) { store.del(KEY_TOKEN); const h = $('[data-key-hint]'); h.textContent = friendly(e); h.dataset.err = '1' }
  })
  $('[data-skip-key]').addEventListener('click', async () => { showApp(); await loadPosts(); openByParam() })
  $('[data-change-key]').addEventListener('click', () => {
    if (confirm('退出并清除这台设备上保存的钥匙吗？草稿会留在本机，重新连上后仍可发布。')) {
      store.del(KEY_TOKEN)
      const k = $('[data-key]'); if (k) k.value = ''
      location.reload()
    }
  })

  // 列表动作
  $('[data-new-post]').addEventListener('click', () => { const d = newDraft(); saveDraft(d); openPost(d) })
  $('[data-edit-site]').addEventListener('click', openSite)
  $('[data-back-list]').addEventListener('click', () => { state.current = null; setView('list') })
  $('[data-back-list2]').addEventListener('click', () => { state.current = null; setView('list') })

  // 编辑器字段
  const d0 = () => state.currentDraft
  $('[data-title]').addEventListener('input', e => { const d = d0(); d.title = e.target.value; touch(d) })
  $('[data-date]').addEventListener('input', e => {
    const d = d0(); const v = e.target.value
    if (!v) return
    const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(v)
    if (!m) return
    const ymd = m[1], hm = m[2]
    d.date = { ymd, hm, sec: d.date.sec || '00', off: d.date.off }
    if (d.isNew) { d.slug = ''; d.filename = null }
    touch(d)
  })
  $('[data-category]').addEventListener('input', e => { const d = d0(); d.category = e.target.value; touch(d) })
  const tags = $('[data-tags]')
  tags.addEventListener('keydown', e => {
    const d = d0()
    if (e.key === 'Enter' || e.key === ',' || e.key === '，') { e.preventDefault(); commitTag(d) }
    else if (e.key === 'Backspace' && !tags.value && d.tags.length) { d.tags.pop(); touch(d); renderChips(d) }
  })
  tags.addEventListener('blur', () => { if (d0()) commitTag(d0()) })
  const body = $('[data-body]')
  body.addEventListener('input', () => { const d = d0(); d.body = body.value; touch(d) })
  body.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') { e.preventDefault(); applyMd('bold') } })

  for (const b of $$('.w-tool')) b.addEventListener('click', () => applyMd(b.dataset.md))
  for (const b of $$('.w-seg-btn')) b.addEventListener('click', () => setMode(b.dataset.mode))

  const file = $('[data-image-file]')
  file.addEventListener('change', () => { for (const f of file.files) addImage(f, d0()); file.value = '' })
  const dropTargets = [body, $('[data-previewwrap]')]
  for (const t of dropTargets) {
    t.addEventListener('dragover', e => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy' })
    t.addEventListener('drop', e => { e.preventDefault(); for (const f of e.dataTransfer.files) if (f.type.startsWith('image/')) addImage(f, d0()) })
  }
  document.addEventListener('paste', e => {
    if (state.view !== 'edit') return
    const items = [...(e.clipboardData?.items || [])].filter(i => i.type.startsWith('image/'))
    if (!items.length) return
    e.preventDefault()
    for (const it of items) { const f = it.getAsFile(); if (f) addImage(f, d0()) }
  })

  $('[data-delete-post]').addEventListener('click', () => askDelete(d0()))
  $('[data-publish]').addEventListener('click', publish)
  $('[data-save-site]').addEventListener('click', () => {
    const values = collectSite()
    if (!Object.keys(values).length) { $('[data-site-state]').textContent = '没有改动。'; return }
    store.set(SITE_DRAFT, JSON.stringify(values))
    state.siteBase = JSON.stringify(values)
    $('[data-site-state]').textContent = '已记录到本机，去“文章”列表点“发布到网站”上线。'
    announce('站点文字已保存为待发布。')
  })

  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      if (state.view === 'site') return
      e.preventDefault()
      if (state.currentDraft) { saveDraft(state.currentDraft); updateDraftState(state.currentDraft); renderList(); announce('草稿已保存到本机。') }
    }
  })
}

/* ─────────── 启动 ─────────── */
function openByParam() {
  const want = new URLSearchParams(location.search).get('post')
  if (!want) return false
  const hit = state.posts.find(p => p.slug === want || postId(p) === want)
  if (hit) { openPost(hit); return true }
  return false
}
async function boot() {
  initTheme()
  wire()
  loadDrafts()
  WIDE.addEventListener('change', () => setMode(state.mode))
  if (token()) {
    try { await validateToken(); showApp(); await loadPosts(); openByParam(); return }
    catch (e) { store.del(KEY_TOKEN); showAuth(friendly(e)); return }
  }
  showAuth()
}
boot()
