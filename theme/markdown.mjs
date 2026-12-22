// Markdown + 公式 → HTML。
//
// 本模块不在顶部 import markdown-it / katex，由调用方把实现注入进来：
// - Node 构建（tools/content.mjs）：传入 `import MarkdownIt from 'markdown-it'` 和 `import katex from 'katex'`；
// - 浏览器写作页：先加载 dist/write/vendor/ 里的 markdown-it.min.js 与 katex.min.js，
//   再把全局变量 `markdownit` 和 `katex` 传进来，例如：
//   createRenderer({ MarkdownIt: window.markdownit, katex: window.katex }).render(markdownText)
// 这样 Node 构建和浏览器预览使用同一份渲染代码，预览与线上输出一致。
//
// 公式语法：行内 $...$，块级 $$...$$。公式在交给 markdown-it 之前先替换成占位符，
// 渲染完 Markdown 后再替换成 KaTeX 生成的 HTML，并带上 data-tex 属性（与旧站一致）。

const escAttr = s => String(s ?? '')
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

// 旧站的多行公式每行末尾只有一个反斜杠，这里沿用原 content.mjs 的修复：
// 只在“单个反斜杠 + 换行”处拆行，并包进 gathered 环境；合法的 \\ 行尾不受影响。
export function repairMath(source) {
  const src = String(source ?? '').trim()
  const lines = src.split(/(?<!\\)\\[ \t]*\r?\n/).map(s => s.trim()).filter(Boolean)
  if (lines.length > 1) return '\\begin{gathered}' + lines.join('\\\\') + '\\end{gathered}'
  return src
}

// 只按 --- 分隔符拆出 front matter 原文和正文，不解析 YAML（YAML 只在 Node 侧用 js-yaml 解析）。
// 找不到完整 front matter 时返回 { frontMatter: null, body: 原文本 }。
export function splitFrontMatter(source) {
  const text = String(source ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const match = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)([\s\S]*)$/.exec(text)
  if (!match) return {frontMatter: null, body: text}
  return {frontMatter: match[1], body: match[2]}
}

export function createRenderer({MarkdownIt, katex} = {}) {
  if (typeof MarkdownIt !== 'function') {
    throw new TypeError('createRenderer 需要传入 MarkdownIt（markdown-it 的构造函数或 UMD 全局 markdownit）')
  }
  if (!katex || typeof katex.renderToString !== 'function') {
    throw new TypeError('createRenderer 需要传入 katex（katex 模块或 UMD 全局 katex）')
  }
  const md = new MarkdownIt({html: true, linkify: true, breaks: false})

  function renderMath(source, displayMode = false) {
    return katex.renderToString(repairMath(source), {
      displayMode,
      strict: 'ignore',
      trust: false,
      throwOnError: false,
    })
  }

  function mathHtml(source, displayMode) {
    const src = String(source ?? '').trim()
    let rendered
    try {
      rendered = renderMath(src, displayMode)
    } catch (error) {
      rendered = '<span class="katex-error" title="' + escAttr(error?.message || String(error)) + '">'
        + escAttr(src) + '</span>'
    }
    return '<span data-tex="' + escAttr(src) + '">' + rendered + '</span>'
  }

  // 把公式替换成占位符；跳过围栏代码块和行内代码，避免代码里的 $ 被当成公式。
  function protectMath(source) {
    const tokens = []
    const out = []
    let fence = null
    let i = 0
    let lineStart = true
    const lineEnd = from => {
      const n = source.indexOf('\n', from)
      return n === -1 ? source.length : n
    }

    while (i < source.length) {
      if (!fence && lineStart) {
        const end = lineEnd(i)
        const line = source.slice(i, end)
        const m = /^ {0,3}(`{3,}|~{3,})/.exec(line)
        if (m) {
          fence = { char: m[1][0], len: m[1].length }
          out.push(source.slice(i, Math.min(end + 1, source.length)))
          i = Math.min(end + 1, source.length)
          lineStart = true
          continue
        }
      } else if (fence && lineStart) {
        const end = lineEnd(i)
        const line = source.slice(i, end)
        const close = /^ {0,3}(`{3,}|~{3,})[ \t]*\r?$/.exec(line)
        if (close && close[1][0] === fence.char && close[1].length >= fence.len) fence = null
        out.push(source.slice(i, Math.min(end + 1, source.length)))
        i = Math.min(end + 1, source.length)
        lineStart = true
        continue
      } else if (fence) {
        out.push(source[i])
        lineStart = source[i] === '\n'
        i++
        continue
      }

      const c = source[i]
      if (c === '`') {
        let n = 1
        while (source[i + n] === '`') n++
        const run = '`'.repeat(n)
        const close = source.indexOf(run, i + n)
        if (close !== -1) {
          out.push(source.slice(i, close + n))
          i = close + n
          lineStart = false
          continue
        }
        out.push(run)
        i += n
        lineStart = false
        continue
      }
      if (c === '\\' && source[i + 1] === '$') {
        out.push('\\$')
        i += 2
        lineStart = false
        continue
      }
      if (c === '$') {
        if (source[i + 1] === '$') {
          let j = i + 2
          let found = -1
          while (j < source.length - 1) {
            if (source[j] === '\\' && source[j + 1] === '$') { j += 2; continue }
            if (source[j] === '$' && source[j + 1] === '$') { found = j; break }
            j++
          }
          if (found !== -1 && source.slice(i + 2, found).trim()) {
            const id = tokens.length
            const before = out.join('')
            const lineBegin = before.lastIndexOf('\n') + 1
            const prefix = before.slice(lineBegin)
            const afterLine = lineEnd(found + 2)
            const suffix = source.slice(found + 2, afterLine)
            const block = /^[ \t]*$/.test(prefix) && /^[ \t]*\r?$/.test(suffix)
            const html = mathHtml(source.slice(i + 2, found), true)
            if (block) {
              // 去掉当前行行首空白，再把块级公式单独放进 HTML 注释占位，markdown-it 会原样保留
              out.length = 0
              out.push(before.slice(0, lineBegin))
              tokens.push({ key: `<!--HELOMATHB${id}Z-->`, html })
              out.push('\n\n<!--HELOMATHB' + id + 'Z-->\n\n')
              i = afterLine + (source[afterLine] === '\n' ? 1 : 0)
              lineStart = true
              continue
            }
            tokens.push({ key: `HELOMATHI${id}Z`, html })
            out.push('HELOMATHI' + id + 'Z')
            i = found + 2
            lineStart = false
            continue
          }
          out.push('$$')
          i += 2
          lineStart = false
          continue
        }
        let j = i + 1
        let found = -1
        while (j < source.length && source[j] !== '\n') {
          if (source[j] === '\\' && source[j + 1] === '$') { j += 2; continue }
          if (source[j] === '$') { found = j; break }
          j++
        }
        if (found !== -1 && source.slice(i + 1, found).trim()) {
          const id = tokens.length
          tokens.push({ key: `HELOMATHI${id}Z`, html: mathHtml(source.slice(i + 1, found), false) })
          out.push('HELOMATHI' + id + 'Z')
          i = found + 1
          lineStart = false
          continue
        }
        out.push('$')
        i++
        lineStart = false
        continue
      }
      out.push(c)
      lineStart = c === '\n'
      i++
    }

    return { text: out.join(''), tokens }
  }

  function render(markdownText) {
    const input = String(markdownText ?? '').replace(/\r\n?/g, '\n')
    const { text, tokens } = protectMath(input)
    let html = md.render(text)
    for (const token of tokens) html = html.replaceAll(token.key, token.html)
    return html.trim()
  }

  return { render, renderMath, repairMath, splitFrontMatter }
}

export default createRenderer
