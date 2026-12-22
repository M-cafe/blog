// 一次性迁移脚本：把旧站静态快照（2025/**/index.html）里的 8 篇文章转成
// content/posts/*.md，并把文章用到的原图和站点用到的旧图片复制到 content/images/。
// 用法：node tools/migrate.mjs
// 运行一次后结果即提交到 content/，日常构建只读 content/，不再依赖本脚本和旧快照。
// 旧站在 <pre><code> 里包的是普通段落，这里按行转回普通段落；新文章代码请用 ``` 围栏。

import {globSync, readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync} from 'node:fs'
import {dirname} from 'node:path'
import {load} from 'cheerio'
import {repairMath} from '../theme/markdown.mjs'

const base = 'https://m-cafe.github.io'
const POST_NAMES = {
  '2025/02/22/我的第一篇博客': 'first-post.md',
  '2025/02/23/test': 'test.md',
  '2025/02/23/有意义的题目-电路叠加定理': 'circuit-superposition.md',
  '2025/02/23/经常忘记的三角函数知识': 'trigonometry.md',
  '2025/02/24/电路中的常用方法-回路电流法': 'loop-current-method.md',
  '2025/05/16/电路题目合集1': 'circuit-problems-1.md',
  '2025/10/24/待办事项-3月': 'todo-2025-10.md',
  '2025/10/24/每日已办': 'daily-done.md',
}
// 新站仍然引用的旧站图片（头像、站点图标、打赏占位图），输出网址保持 /blog/images/...
const SITE_IMAGES = ['avatar.jpg', 'favicon.ico', 'apple-touch-icon.png', 'wechatpay.png', 'alipay.png', 'paypal.png']

const copied = new Set()
function copyOriginal(urlPath) {
  const decoded = decodeURI(urlPath)
  if (!decoded.startsWith('/blog/')) throw new Error('图片地址必须位于 /blog/ 下：' + urlPath)
  const rel = decoded.slice('/blog/'.length)
  if (copied.has(rel)) return decoded
  const source = rel
  if (!existsSync(source)) throw new Error('找不到旧站原图：' + source)
  const dest = 'content/images/' + rel
  mkdirSync(dirname(dest), {recursive: true})
  copyFileSync(source, dest)
  copied.add(rel)
  return decoded
}

function yamlScalar(value) {
  const s = String(value)
  if (/^[^\s:#,\[\]{}&*!|>'"%@`?-][^:#\n]*$/.test(s) && !/^(true|false|null|~|-?\d+(\.\d+)?)$/i.test(s)) return s
  return JSON.stringify(s)
}

function formatTex(tex, display) {
  if (!display) return '$' + tex + '$'
  if (tex.startsWith('\\begin{gathered}') && tex.endsWith('\\end{gathered}')) {
    const rows = tex.slice('\\begin{gathered}'.length, -'\\end{gathered}'.length).split('\\\\').map(s => s.trim())
    return '$$\n\\begin{gathered}\n' + rows.join(' \\\\\n') + '\n\\end{gathered}\n$$'
  }
  return '$$\n' + tex + '\n$$'
}

function convertBody($, body, canonical) {
  const tokens = []
  const token = raw => {
    tokens.push(raw)
    return `@@HELOTOKEN${tokens.length - 1}@@`
  }
  const imgMarkdown = el => {
    const node = $(el)
    const src = node.attr('data-src') || node.attr('src')
    if (!src) return ''
    const original = new URL(src, canonical).pathname
    const readable = copyOriginal(original)
    const alt = (node.attr('alt') || node.attr('title') || '').replaceAll('[', '\\[').replaceAll(']', '\\]')
    return `![${alt}](${readable})`
  }
  const inline = node => {
    if (node.type === 'text') return node.data
    if (node.type !== 'tag') return ''
    const el = $(node)
    const kids = () => node.children.map(inline).join('')
    switch (node.name) {
      case 'br': return token('\\\n')
      case 'img': return token(imgMarkdown(node))
      case 'strong': case 'b': return '**' + kids() + '**'
      case 'em': case 'i': return '*' + kids() + '*'
      case 'code': return token('`' + $(node).text() + '`')
      case 'sub': return token('<sub>' + kids() + '</sub>')
      case 'sup': return token('<sup>' + kids() + '</sup>')
      case 'a': {
        const href = el.attr('href') || ''
        return token('[' + kids() + '](' + href + ')')
      }
      default: return kids()
    }
  }
  const textLines = text => String(text).replace(/\r\n?/g, '\n').split('\n').map(s => s.trim()).filter(Boolean)
  const block = node => {
    if (node.type === 'text') return node.data.trim()
    if (node.type !== 'tag') return ''
    const el = $(node)
    switch (node.name) {
      case 'pre': {
        // 旧站用 <pre><code> 包普通段落，按行拆回段落
        return textLines(el.text()).join('\n\n')
      }
      case 'p': return node.children.map(inline).join('').trim()
      case 'div': {
        const cls = el.attr('class') || ''
        if (/\bbig-text\b/.test(cls) || /\bmedium-text\b/.test(cls)) {
          const kind = /\bbig-text\b/.test(cls) ? 'big-text' : 'medium-text'
          const inner = el.text().replace(/\r\n?/g, '\n').trim()
          return token(`<div class="${kind}">\n${inner}\n</div>`)
        }
        const blocks = node.children.map(block).map(s => s.trim()).filter(Boolean)
        return blocks.join('\n\n')
      }
      case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6':
        return '#'.repeat(Number(node.name[1])) + ' ' + node.children.map(inline).join('').trim()
      case 'ul': case 'ol': {
        const lines = []
        let n = 0
        for (const child of node.children) {
          if (child.type !== 'tag' || child.name !== 'li') continue
          n++
          const marker = node.name === 'ol' ? `${n}.` : '-'
          lines.push(marker + ' ' + child.children.map(inline).join('').trim())
        }
        return lines.join('\n')
      }
      case 'blockquote': {
        const inner = node.children.map(block).map(s => s.trim()).filter(Boolean).join('\n\n')
        return inner.split('\n').map(line => line ? '> ' + line : '>').join('\n')
      }
      case 'hr': return '---'
      case 'img': return token(imgMarkdown(node))
      case 'br': return '\n'
      default: {
        const blocks = node.children.map(block).map(s => s.trim()).filter(Boolean)
        return blocks.length ? blocks.join('\n\n') : node.children.map(inline).join('').trim()
      }
    }
  }

  const raw = body[0].children.map(block).map(s => s.trim()).filter(Boolean).join('\n\n')

  // 提取公式（先把 $$...$$ 和 $...$ 换成占位符，复用 markdown.mjs 的行分隔修复）
  const withMath = raw.replace(/\$\$([\s\S]*?)\$\$|\$([^$\n]+?)\$/g, (all, displaySrc, inlineSrc) => {
    const display = displaySrc !== undefined
    // 旧 HTML 里公式内部的 <br> 已被换成硬换行占位符，这里还原成换行交给行分隔修复
    const source = (display ? displaySrc : inlineSrc)
      .replace(/@@HELOTOKEN(\d+)@@/g, (_, n) => tokens[Number(n)] === '\\\n' ? '\n' : '')
      .trim()
    if (!source) return all
    const tex = repairMath(source)
    const md = formatTex(tex, display)
    return token(display ? `\n\n${md}\n\n` : md)
  })

  // 只转义公式/图片/HTML 片段之外的普通文字
  const escapeMd = part => part.replace(/[\\`*_[\]<>#]/g, ch => '\\' + ch)
  const escaped = withMath.split(/(@@HELOTOKEN\d+@@)/g).map(part => {
    if (/^@@HELOTOKEN\d+@@$/.test(part)) return part
    return part.split('\n').map(line => {
      if (!line.trim()) return ''
      return line.replace(/^[ \t]+|[ \t]+$/g, '')
    }).map(line => line === '' ? '' : escapeMd(line)).join('\n')
  }).join('')

  let md = escaped.replace(/@@HELOTOKEN(\d+)@@/g, (_, n) => tokens[Number(n)])
  // 清理块级公式/空段落旁边的多余硬换行和空行
  md = md.replace(/(?<!\\)\\[ \t]*\n(?=[ \t]*\n)/g, '\n')
  md = md.replace(/^[ \t]*\\[ \t]*\n/gm, '')
  md = md.replace(/^\n+|\n+$/g, '').replace(/\n{3,}/g, '\n\n')
  return md.trim() + '\n'
}

function parseMeta($, file) {
  const canonical = $('link[rel=canonical]').attr('href')
  const slug = decodeURI(new URL(canonical).pathname).replace(/^\/blog\//, '').replace(/\/$/, '')
  if (!POST_NAMES[slug]) throw new Error('没有为 slug 指定短文件名：' + slug)
  const body = $('[itemprop=articleBody]').clone()
  const tags = body.find('[rel=tag]').toArray().map(el => $(el).text().trim())
  body.find('.tags, style').remove()
  return {
    file,
    slug,
    title: $('h1').first().text().trim(),
    published: $('time').first().attr('datetime'),
    updated: $('time[itemprop=dateModified]').attr('datetime') || $('time').first().attr('datetime'),
    category: $('.breadcrumb [itemprop=name]').text().trim(),
    tags,
    coverRaw: $('#imgs img').attr('src'),
    canonical,
    body,
  }
}

mkdirSync('content/posts', {recursive: true})
const files = globSync('2025/**/index.html')
if (files.length !== 8) throw new Error('预期旧快照里有 8 篇文章，实际找到 ' + files.length + ' 篇')

for (const file of files) {
  const $ = load(readFileSync(file))
  const meta = parseMeta($, file)
  const cover = meta.coverRaw ? copyOriginal(new URL(meta.coverRaw, meta.canonical).pathname) : ''
  const bodyMd = convertBody($, meta.body, meta.canonical)
  const front = [
    '---',
    'title: ' + yamlScalar(meta.title),
    'date: ' + JSON.stringify(meta.published),
    'updated: ' + JSON.stringify(meta.updated),
    'category: ' + yamlScalar(meta.category),
    'tags: [' + meta.tags.map(yamlScalar).join(', ') + ']',
    'slug: ' + yamlScalar(meta.slug),
    'cover: ' + yamlScalar(cover),
    '---',
    '',
    bodyMd,
  ].join('\n')
  const dest = 'content/posts/' + POST_NAMES[meta.slug]
  writeFileSync(dest, front)
  console.log('Migrated', file, '->', dest)
}

for (const name of SITE_IMAGES) {
  const source = 'images/' + name
  if (!existsSync(source)) throw new Error('找不到旧站站点图片：' + source)
  const dest = 'content/images/images/' + name
  mkdirSync(dirname(dest), {recursive: true})
  copyFileSync(source, dest)
}
console.log('Copied', copied.size, 'article images and', SITE_IMAGES.length, 'site images to content/images/')
