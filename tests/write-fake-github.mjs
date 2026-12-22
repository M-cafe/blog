// 本地假 GitHub API + 静态站点服务，只给 tests/write-e2e.mjs 使用。
// 不联网、不用真令牌：从工作区 content/ 读取初始文章与 site.yml，实现写作页用到的
// repos / contents / git(blobs, trees, commits, refs) / actions(runs) 接口。
import {createServer} from 'node:http'
import {readFileSync, readdirSync, statSync, existsSync} from 'node:fs'
import {createHash, randomUUID} from 'node:crypto'
import {join, extname, resolve, sep} from 'node:path'

const sha1 = s => createHash('sha1').update(s).digest('hex')
const MIME = {
  html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8', json: 'application/json; charset=utf-8', xml: 'application/xml; charset=utf-8',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', ico: 'image/x-icon',
  svg: 'image/svg+xml', woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf', txt: 'text/plain; charset=utf-8',
}

export async function startFakeGithub({root}) {
  const distRoot = resolve(root, 'dist')
  const postsDir = join(root, 'content', 'posts')
  const siteSeed = join(root, 'content', 'site.yml')

  const blobs = new Map()
  const trees = new Map()
  const commits = new Map()
  let runs = []
  let counter = 0
  let refSha = null
  let test = {conflictOnce: false}
  let apiLog = []
  let requests = []

  const putBlob = buf => { const id = sha1(buf); blobs.set(id, buf); return id }
  const newTreeSha = map => { const id = sha1(JSON.stringify([...map.entries()].sort()) + (counter++) + randomUUID()); trees.set(id, map); return id }

  function reset() {
    blobs.clear(); trees.clear(); commits.clear()
    runs = []; counter = 0; test = {conflictOnce: false}; apiLog = []; requests = []
    const t0 = new Map()
    for (const f of readdirSync(postsDir)) {
      if (f.endsWith('.md')) t0.set('content/posts/' + f, putBlob(readFileSync(join(postsDir, f))))
    }
    t0.set('content/site.yml', putBlob(readFileSync(siteSeed)))
    const tree0 = newTreeSha(t0)
    refSha = sha1('init' + randomUUID())
    commits.set(refSha, {sha: refSha, tree: tree0, parents: [], message: 'init'})
  }
  reset()

  const currentTree = () => trees.get(commits.get(refSha).tree)
  const auth = req => {
    const m = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || '')
    const tok = m ? m[1] : ''
    return {tok, good: !!tok && tok !== 'gh_bad' && tok !== 'gh_expired'}
  }
  const send = (res, code, obj, extra = {}) => {
    const body = obj === undefined ? '' : (typeof obj === 'string' ? obj : JSON.stringify(obj))
    res.writeHead(code, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Authorization,Content-Type,Accept,X-GitHub-Api-Version',
      'Access-Control-Allow-Methods': 'GET,POST,PATCH,OPTIONS',
      'Content-Type': 'application/json; charset=utf-8',
      ...extra,
    })
    res.end(body)
  }
  async function readBody(req, entry) {
    let raw = ''
    for await (const c of req) raw += c
    if (entry) entry.body = raw
    try { return raw ? JSON.parse(raw) : {} } catch { return {} }
  }

  const server = createServer(async (req, res) => {
    const u = new URL(req.url, 'http://localhost')
    const p = u.pathname
    requests.push(req.method + ' ' + p + u.search)
    if (req.method === 'OPTIONS') return send(res, 204)

    // 静态站点：/blog/... 直接映射 dist/...（与线上路径一致）
    if (!p.startsWith('/repos') && !p.startsWith('/__test')) {
      let decoded
      try { decoded = decodeURIComponent(p) } catch { res.writeHead(400); return res.end('bad path') }
      if (!decoded.startsWith('/blog/') && decoded !== '/blog') { res.writeHead(404); return res.end('not found') }
      let rel = decoded.startsWith('/blog/') ? decoded.slice('/blog/'.length) : ''
      let file = resolve(distRoot, rel)
      if (file !== distRoot && !file.startsWith(distRoot + sep)) { res.writeHead(403); return res.end('forbidden') }
      try {
        let st = statSync(file)
        if (st.isDirectory()) {
          if (!p.endsWith('/')) { res.writeHead(301, {Location: p + '/' + u.search}); return res.end() }
          file = join(file, 'index.html')
          st = statSync(file)
        }
        const data = readFileSync(file)
        res.writeHead(200, {'Content-Type': MIME[extname(file).slice(1).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache'})
        return res.end(data)
      } catch {
        try { res.writeHead(404, {'Content-Type': 'text/html; charset=utf-8'}); res.end(readFileSync(join(distRoot, '404.html'))) }
        catch { res.writeHead(404); res.end('404') }
        return
      }
    }

    // 测试控制端点
    if (p === '/__test/simulate-conflict' && req.method === 'POST') { test.conflictOnce = true; return send(res, 200, {ok: true}) }
    if (p === '/__test/ref') return send(res, 200, {refSha})
    if (p === '/__test/tree') return send(res, 200, {paths: [...currentTree().keys()].sort()})
    if (p === '/__test/file') {
      const path = u.searchParams.get('path')
      const id = currentTree().get(path)
      if (!id) return send(res, 404, {message: 'Not Found'})
      return send(res, 200, {content: blobs.get(id).toString('utf8'), base64: blobs.get(id).toString('base64')})
    }
    if (p === '/__test/commit') {
      const c = commits.get(refSha)
      return send(res, 200, {sha: c.sha, tree: c.tree, parents: c.parents, message: c.message, author: c.author, committer: c.committer})
    }
    if (p === '/__test/csp-leak') return send(res, 200, {ok: true, leaked: true})

    let entry = null
    if (p.startsWith('/repos')) {
      entry = {method: req.method, path: p + u.search, auth: req.headers.authorization || '', body: ''}
      apiLog.push(entry)
    }

    const mRepo = /^\/repos\/([^/]+)\/([^/]+)(\/.*)?$/.exec(p)
    if (!mRepo) return send(res, 404, {message: 'Not Found'})
    const [, owner, repo, rest = ''] = mRepo
    const A = auth(req)

    if (rest === '' || rest === '/') {
      if (A.tok === 'gh_expired') return send(res, 401, {message: 'Bad credentials'})
      if (A.tok === 'gh_bad') return send(res, 403, {message: 'Resource not accessible by personal access token'})
      return send(res, 200, {full_name: `${owner}/${repo}`, default_branch: 'source'})
    }

    if (rest.startsWith('/contents/') && req.method === 'GET') {
      const rel = decodeURIComponent(rest.slice('/contents/'.length))
      if (rel === 'content/posts') {
        const list = [...currentTree().entries()].filter(([k]) => k.startsWith('content/posts/')).map(([k, id]) => ({
          name: k.split('/').pop(), path: k, type: 'file', sha: id,
          content: blobs.get(id).toString('base64'), encoding: 'base64',
        }))
        return send(res, 200, list)
      }
      const id = currentTree().get(rel)
      if (!id) return send(res, 404, {message: 'Not Found'})
      return send(res, 200, {name: rel.split('/').pop(), path: rel, type: 'file', sha: id, content: blobs.get(id).toString('base64'), encoding: 'base64'})
    }

    if (rest === '/git/ref/heads/source' && req.method === 'GET') return send(res, 200, {ref: 'refs/heads/source', object: {sha: refSha, type: 'commit'}})
    if (rest.startsWith('/git/commits/') && req.method === 'GET') {
      const c = commits.get(rest.slice('/git/commits/'.length))
      return c
        ? send(res, 200, {sha: c.sha, tree: {sha: c.tree}, parents: c.parents.map(p => ({sha: p})), message: c.message, author: c.author, committer: c.committer})
        : send(res, 404, {message: 'Not Found'})
    }
    if (rest === '/git/blobs' && req.method === 'POST') {
      const b = await readBody(req, entry)
      const buf = b.encoding === 'base64' ? Buffer.from(b.content, 'base64') : Buffer.from(String(b.content), 'utf8')
      return send(res, 201, {sha: putBlob(buf)})
    }
    if (rest === '/git/trees' && req.method === 'POST') {
      const b = await readBody(req, entry)
      const map = new Map(trees.get(b.base_tree) || [])
      for (const e of b.tree || []) { if (e.sha === null) map.delete(e.path); else map.set(e.path, e.sha) }
      return send(res, 201, {sha: newTreeSha(map)})
    }
    if (rest === '/git/commits' && req.method === 'POST') {
      const b = await readBody(req, entry)
      const id = sha1(b.message + b.tree + (b.parents || []).join() + (counter++) + randomUUID())
      commits.set(id, {sha: id, tree: b.tree, parents: b.parents || [], message: b.message, author: b.author, committer: b.committer})
      return send(res, 201, {sha: id, html_url: `https://github.com/${owner}/${repo}/commit/${id}`})
    }
    if (rest === '/git/refs/heads/source' && req.method === 'PATCH') {
      const b = await readBody(req, entry)
      if (!A.good) return send(res, A.tok === 'gh_bad' ? 403 : 401, {message: 'Requires authentication'})
      const incoming = commits.get(b.sha)
      if (!incoming) return send(res, 422, {message: 'Object does not exist'})
      if (test.conflictOnce) {
        test.conflictOnce = false
        const bumpTree = new Map(currentTree())
        bumpTree.set('content/posts/external.md', putBlob(Buffer.from(
          '---\ntitle: 外部改动\ndate: "2026-01-01T00:00:00+09:00"\nupdated: "2026-01-01T00:00:00+09:00"\ncategory: 日志\ntags: []\nslug: 2026/01/01/external\n---\n\n别处加的。\n'
        )))
        const exTree = newTreeSha(bumpTree)
        const exCommit = sha1('external' + (counter++) + randomUUID())
        commits.set(exCommit, {sha: exCommit, tree: exTree, parents: [refSha], message: 'external edit'})
        refSha = exCommit
        return send(res, 422, {message: 'Reference cannot be updated because it is not a fast-forward'})
      }
      if (incoming.parents[0] !== refSha && !b.force) return send(res, 422, {message: 'ref does not match'})
      refSha = b.sha
      return send(res, 204)
    }
    if (rest === '/actions/runs' && req.method === 'GET') {
      const head = u.searchParams.get('head_sha')
      let run = runs.find(r => r.headSha === head)
      if (!run) { run = {headSha: head, html_url: `https://github.com/${owner}/${repo}/actions/runs/${head}`}; runs.push(run) }
      // 测试里第一轮就返回成功，省去等待；线上真实 Actions 才会先排队/进行中
      return send(res, 200, {workflow_runs: [{id: run.headSha, name: 'publish', head_sha: run.headSha, status: 'completed', conclusion: 'success', html_url: run.html_url, run_started_at: new Date().toISOString()}]})
    }
    return send(res, 404, {message: 'Not Found'})
  })

  await new Promise((res, rej) => { server.once('error', rej); server.listen(0, '127.0.0.1', res) })
  const port = server.address().port
  return {
    url: `http://127.0.0.1:${port}`,
    port,
    reset,
    simulateConflict: () => { test.conflictOnce = true },
    getTree: () => [...currentTree().keys()].sort(),
    getFile: path => {
      const id = currentTree().get(path)
      if (!id) return null
      const buf = blobs.get(id)
      return {content: buf.toString('utf8'), base64: buf.toString('base64')}
    },
    getHeadCommit: () => {
      const c = commits.get(refSha)
      return {sha: c.sha, tree: c.tree, parents: c.parents, message: c.message, author: c.author, committer: c.committer}
    },
    getApiLog: () => apiLog.slice(),
    getRequests: () => requests.slice(),
    close: () => new Promise(res => { server.close(() => res()); if (server.closeAllConnections) server.closeAllConnections() }),
  }
}

export default startFakeGithub
