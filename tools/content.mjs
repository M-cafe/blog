import {globSync, readFileSync, mkdirSync} from 'node:fs'
import {resolve, sep} from 'node:path'
import {load} from 'cheerio'
import yaml from 'js-yaml'
import MarkdownIt from 'markdown-it'
import katex from 'katex'
import sharp from 'sharp'
import {createRenderer, splitFrontMatter} from '../theme/markdown.mjs'

export const base = 'https://m-cafe.github.io'
export const esc = s => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const markdown = createRenderer({MarkdownIt, katex})

const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/

function loadConfig() {
  const file = 'content/site.yml'
  let config
  try {
    // 用 CORE_SCHEMA 保留日期字符串原样（不自动转成 Date 对象，避免丢失时区）
    config = yaml.load(readFileSync(file, 'utf8'), {schema: yaml.CORE_SCHEMA})
  } catch (error) {
    throw new Error(`${file} 解析失败：${error.message}`)
  }
  if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error(`${file} 内容应为 YAML 映射`)
  for (const key of ['site', 'contact', 'nav', 'home', 'game', 'pages', 'about', 'friends', 'linksPage', 'article', 'footer', 'notFound', 'common']) {
    if (!config[key] || typeof config[key] !== 'object') throw new Error(`${file} 缺少 ${key} 配置`)
  }
  const github = String(config.contact.github || '').trim()
  const email = String(config.contact.email || '').trim()
  if (!github.startsWith('https://github.com/')) throw new Error(`${file}: contact.github 应为 GitHub 主页地址`)
  if (email && !/^mailto:[\w.+-]+@[\w.-]+$/.test(email)) throw new Error(`${file}: contact.email 留空，或写成 mailto: 邮箱地址`)
  return config
}

const config = loadConfig()

// 进入网址和 dist 路径的字段（slug 段、分类、标签）只允许单个安全路径段：
// 不能带路径分隔符、控制字符、Windows 非法文件名字符，也不能是 . 或 ..
const BAD_SEGMENT = /[\\/\x00-\x1f\x7f<>:"|?*]/
function safeSegment(part, what, file) {
  if (!part || part === '.' || part === '..' || part !== part.trim() || BAD_SEGMENT.test(part)) {
    throw new Error(`${file} 的${what}不合法（不能含路径分隔符或特殊字符）：${part}`)
  }
  return part
}

async function image(url, name) {
  if (!url.startsWith('/blog/')) throw new Error(`图片地址必须以 /blog/ 开头：${url}`)
  let rel
  try { rel = decodeURI(url).slice('/blog/'.length) } catch { throw new Error(`图片地址无法解码：${url}`) }
  if (!rel || rel.includes('\0') || rel.includes('\\')) throw new Error(`图片地址不合法：${url}`)
  const imageRoot = resolve('content/images')
  const file = resolve(imageRoot, rel)
  if (!file.startsWith(imageRoot + sep)) throw new Error(`图片地址不能超出 content/images：${url}`)
  const img = sharp(file)
  const {width, height} = await img.metadata()
  const dest = 'media/' + name + '.webp'
  await img.resize({width: 1500, withoutEnlargement: true}).webp({quality: 86}).toFile('dist/' + dest)
  return {src: '/blog/' + dest, width, height}
}

function parsePost(file) {
  const raw = readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
  const {frontMatter, body} = splitFrontMatter(raw)
  if (frontMatter === null) throw new Error(`${file} 缺少开头的 YAML front matter（--- ... ---）`)
  let fm
  try {
    fm = yaml.load(frontMatter, {schema: yaml.CORE_SCHEMA})
  } catch (error) {
    throw new Error(`${file} front matter 解析失败：${error.message}`)
  }
  if (!fm || typeof fm !== 'object' || Array.isArray(fm)) throw new Error(`${file} front matter 应为 YAML 映射`)
  const title = String(fm.title ?? '').trim()
  const category = String(fm.category ?? '').trim()
  if (!title) throw new Error(`${file} 缺少 title`)
  if (!category) throw new Error(`${file} 缺少 category`)
  safeSegment(category, ' category', file)
  const published = String(fm.date ?? '').trim()
  const updated = String(fm.updated ?? published).trim()
  if (!ISO_DATE.test(published)) throw new Error(`${file} 的 date 需要包含时分秒和时区，例如 2025-02-23T21:43:51+09:00`)
  if (!ISO_DATE.test(updated)) throw new Error(`${file} 的 updated 需要包含时分秒和时区，例如 2025-02-25T23:39:37+09:00`)
  const slug = String(fm.slug ?? '').trim().replace(/^\/+|\/+$/g, '')
  if (!slug || slug.split('/').some(part => !part || part === '.' || part === '..')) throw new Error(`${file} 的 slug 不合法：${fm.slug}`)
  for (const part of slug.split('/')) safeSegment(part, ' slug 路径段', file)
  let tags = []
  if (fm.tags !== undefined && fm.tags !== null) {
    if (!Array.isArray(fm.tags)) throw new Error(`${file} 的 tags 应为列表`)
    tags = fm.tags.map(t => String(t).trim()).filter(Boolean)
    for (const tag of tags) safeSegment(tag, '标签', file)
  }
  let cover = null
  if (fm.cover !== undefined && fm.cover !== null && String(fm.cover).trim()) {
    cover = new URL(String(fm.cover).trim(), base + '/blog/').pathname
    if (!cover.startsWith('/blog/')) throw new Error(`${file} 的 cover 必须以 /blog/ 开头`)
  }
  let excerpt = ''
  if (fm.excerpt !== undefined && fm.excerpt !== null) excerpt = String(fm.excerpt).trim()
  return {
    file, title, published, updated, category, tags, slug, cover, excerpt,
    body: body.trim(),
    canonical: base + '/blog/' + slug.split('/').map(encodeURIComponent).join('/') + '/',
  }
}

function postText($, root) {
  const clone = root.clone()
  clone.find('[data-tex]').each((_, el) => {
    const node = $(el)
    const source = node.attr('data-tex') || ''
    const display = node.find('.katex-display').length > 0
    const span = $('<span>').text(display ? ` $$ ${source} $$ ` : ` $ ${source} $ `)
    node.replaceWith(span)
  })
  return clone.text().replace(/\s+/g, ' ').trim()
}

function excerptOf(text) {
  const intro = text.split('$')[0].trim().split(/[。；]| 行内公式：| 十月末待办事项/)[0]
  return intro.length > 56 ? intro.slice(0, 55) + '…' : intro
}

export async function content() {
  mkdirSync('dist/media', {recursive: true})
  const posts = []
  for (const file of globSync('content/posts/*.md')) {
    const meta = parsePost(file)
    const key = meta.published.slice(0, 19).replace(/\D/g, '')
    let coverInfo = {src: null, width: 0, height: 0}
    if (meta.cover) coverInfo = await image(meta.cover, key)
    const rawHtml = markdown.render(meta.body)
    const $ = load('<div id="__helo_root">' + rawHtml + '</div>')
    const root = $('#__helo_root')
    let i = 0
    for (const el of root.find('img').toArray()) {
      const img = $(el)
      const attr = img.attr('src')
      if (!attr) continue
      const original = new URL(attr, meta.canonical).pathname
      const name = key + '-' + (++i)
      const data = await image(original, name)
      img.attr({
        src: data.src,
        width: String(data.width),
        height: String(data.height),
        'data-original': original,
        loading: 'lazy',
        decoding: 'async',
        alt: img.attr('alt') || img.attr('title') || meta.title + ' · 图 ' + i,
      })
    }
    const html = root.html().trim()
    const text = postText($, root)
    const excerpt = meta.excerpt || excerptOf(text)
    const url = decodeURI(new URL(meta.canonical).pathname)
    posts.push({
      title: meta.title,
      url,
      canonical: meta.canonical,
      category: meta.category,
      tags: meta.tags,
      html,
      text,
      excerpt,
      cover: coverInfo.src,
      original: meta.cover,
      width: coverInfo.width,
      height: coverInfo.height,
      published: meta.published,
      updated: meta.updated,
      date: meta.published.slice(0, 10),
      modified: meta.updated.slice(0, 10),
    })
  }
  posts.sort((a, b) => b.published.localeCompare(a.published) || a.url.localeCompare(b.url))
  posts.forEach((p, i) => p.id = i)
  const categories = [...new Set(posts.map(p => p.category))]
  const tags = [...new Set(posts.flatMap(p => p.tags))]
  return {
    posts,
    categories,
    tags,
    github: config.contact.github,
    email: config.contact.email,
    config,
    game: config.game,
  }
}

export function pages({posts, categories, tags, config}) {
  const list = []
  const labels = config.pages
  function add(kind, path, title, subset = posts, post) {
    list.push({kind, url: '/blog/' + path, title, posts: subset, post})
  }
  add('home', '', config.site.tagline)
  for (const p of posts) add('post', p.url.slice(6), p.title, posts, p)
  const fixed = {
    archives: labels.archives,
    categories: labels.categories,
    tags: labels.tags,
    friends: labels.friends,
    links: labels.links,
    about: labels.about,
  }
  for (const [kind, label] of Object.entries(fixed)) add(kind, kind + '/', label)
  for (const c of categories) add('category', 'categories/' + c + '/', c, posts.filter(p => p.category === c))
  for (const t of tags) add('tag', 'tags/' + t + '/', t, posts.filter(p => p.tags.includes(t)))
  for (const key of new Set(posts.flatMap(p => [p.date.slice(0, 4), p.date.slice(0, 7)]))) {
    add('archives', 'archives/' + key.replace('-', '/') + '/', key.length === 4 ? key : key.replace('-', '年') + '月', posts.filter(p => p.date.startsWith(key)))
  }
  add('404', '404.html', config.notFound.kaomoji)
  return list
}
