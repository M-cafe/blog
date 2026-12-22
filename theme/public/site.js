const root = document.documentElement
const $ = (s, el = document) => el.querySelector(s)
const $$ = (s, el = document) => [...el.querySelectorAll(s)]
const calm = matchMedia('(prefers-reduced-motion: reduce)')
const readJson = id => {
  try {
    const list = JSON.parse(document.getElementById(id)?.textContent ?? '[]')
    return Array.isArray(list) ? list.filter(u => typeof u === 'string') : []
  } catch { return [] }
}
const samePath = (href, base = location.href) => {
  try { return new URL(href, base).pathname === location.pathname } catch { return false }
}
const randomPost = document.querySelector('[data-random]')
// 作者在这台设备上存过写作令牌，才显示“写点什么 / 改这篇”入口；其他人看不到
try {
  if (localStorage.getItem('helo-gh-token')) for (const el of document.querySelectorAll('.write-entry')) el.hidden = false
} catch { /* 隐私模式读不到就当作未登录 */ }
if (randomPost) {
  // #readings 是构建时排掉 test 测试文的候选，缺了就退回全量列表
  const pool = readJson('readings').length ? readJson('readings') : readJson('permalinks')
  const urls = pool.filter(url => !samePath(url))
  if (urls.length) randomPost.href = urls[Math.floor(Math.random() * urls.length)]
}

/* 明暗模式 */
const systemDark = matchMedia('(prefers-color-scheme: dark)')
const stored = () => { try { return localStorage.getItem('helo-theme') } catch { return null } }
const toggle = $('[data-theme-toggle]')
function setTheme(theme) {
  root.dataset.theme = theme
  const label = theme === 'dark' ? '切换到白天' : '切换到夜晚'
  toggle?.setAttribute('aria-label', label)
  if (toggle) toggle.title = label
}
const preferred = () => ['light', 'dark'].includes(stored()) ? stored() : systemDark.matches ? 'dark' : 'light'
setTheme(preferred())
let themeVT = null
toggle?.addEventListener('click', () => {
  const next = root.dataset.theme === 'dark' ? 'light' : 'dark'
  const apply = () => {
    setTheme(next)
    try { localStorage.setItem('helo-theme', next) } catch { /* 隐私模式下只在本页生效 */ }
  }
  // 整站的色板都是变量，快照一次比给上千条路径加 transition 便宜
  if (!document.startViewTransition || calm.matches) return apply()
  root.dataset.vt = 'theme'
  themeVT?.skip()
  const vt = document.startViewTransition(apply)
  themeVT = vt
  vt.ready.catch(() => {})
  vt.updateCallbackDone.catch(() => {})
  const settle = () => {
    // 只有还在跑的那次才有权清标记，否则会把后一次过渡的样式删掉
    if (themeVT !== vt) return
    themeVT = null
    delete root.dataset.vt
  }
  vt.finished.then(settle, settle)
})
systemDark.addEventListener('change', () => setTheme(preferred()))
addEventListener('storage', e => { if (e.key === 'helo-theme') setTheme(preferred()) })

/* 导航显隐与阅读进度 */
const top = $('.top'), prose = $('.prose'), track = $('.track')
const tocLinks = $$('.stem nav a')
const marks = tocLinks.map(a => document.getElementById(decodeURIComponent(a.hash.slice(1))))
const stems = $$('.entries, .timeline')
// 时间线的茎随滚动长出来，没有 JS 时 --grown 保持 1，茎是完整的
// 读写分开：先一次性量完所有 rect，再统一写，且值没变不写，避免滚动时强制同步布局
const written = new Map()
const put = (el, name, value) => {
  if (written.get(el + name) === value) return
  written.set(el + name, value)
  el.style.setProperty(name, value)
}
let lastY = scrollY, queued = false
function onScroll() {
  queued = false
  const y = Math.max(0, scrollY), vh = innerHeight
  const stemDone = stems.map(el => {
    const box = el.getBoundingClientRect()
    const span = box.height - vh * .4
    const done = span > 0 ? (vh * .62 - box.top) / span : 1
    return Math.min(1, Math.max(.02, done)).toFixed(3)
  })
  const box = prose && prose.getBoundingClientRect()
  const tops = box ? marks.map(m => m ? m.getBoundingClientRect().top : Infinity) : []
  const away = y > lastY && y > 160, solid = y > 60
  if (top && (Math.abs(y - lastY) > 6 || y < 90)) {
    if (written.get('navAway') !== away) { written.set('navAway', away); top.classList.toggle('away', away) }
    lastY = y
  }
  if (top && written.get('navSolid') !== solid) { written.set('navSolid', solid); top.classList.toggle('solid', solid) }
  stems.forEach((el, i) => put(el, '--grown', stemDone[i]))
  if (!box) return
  const room = box.height - vh * .6
  const read = room > 0 ? (vh * .3 - box.top) / room : box.top < vh * .3 ? 1 : 0
  if (track) put(track, '--read', Math.min(1, Math.max(0, read)).toFixed(3))
  let current = -1
  tops.forEach((t, i) => { if (t < vh * .36) current = i })
  if (written.get('toc') !== current) {
    written.set('toc', current)
    tocLinks.forEach((a, i) => i === current ? a.setAttribute('aria-current', 'location') : a.removeAttribute('aria-current'))
  }
}
const queueScroll = () => { if (!queued) { queued = true; requestAnimationFrame(onScroll) } }
addEventListener('scroll', queueScroll, { passive: true })
addEventListener('resize', queueScroll)
// 从 bfcache 回来时挂起的 rAF 可能已被丢弃，不复位 queued 会永久停更
addEventListener('pageshow', () => { queued = false; onScroll() })
onScroll()

/* 首页的蒲公英 */
const hero = $('.hero')
if (hero) dandelion(hero)

function dandelion(hero) {
  const plant = $('.plant', hero), button = $('.blow', hero), whisper = $('.whisper', hero), status = $('[data-status]', hero)
  const own = $$('.hs', plant), fluff = $$('.s', plant)
  const rows = new Map($$('.recent .entry').map(el => [el.dataset.id, el]))
  const label = text => { $('.lbl', button).textContent = text }
  let state = 'full', frame = 0, canvas, particles = []
  button.hidden = false
  $$('.hs > title', plant).forEach(t => t.remove())

  /* 种子旁的篇名 */
  function tell(a) {
    whisper.textContent = a.dataset.title
    const small = document.createElement('small')
    small.textContent = a.dataset.meta
    whisper.append(small)
    whisper.hidden = false
    const h = hero.getBoundingClientRect(), s = $('.hit', a).getBoundingClientRect(), w = whisper.getBoundingClientRect()
    let x = s.right - h.left + 6
    if (x + w.width > h.width - 12) x = s.left - h.left - w.width - 6
    const y = s.top - h.top + s.height / 2 - w.height / 2
    whisper.style.left = Math.max(12, Math.min(x, h.width - w.width - 12)) + 'px'
    whisper.style.top = Math.max(84, Math.min(y, h.height - w.height - 12)) + 'px'
  }
  const hush = () => { whisper.hidden = true }
  for (const a of own) {
    a.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') tell(a) })
    a.addEventListener('pointerleave', hush)
    a.addEventListener('focus', () => { if (a.matches(':focus-visible')) tell(a) })
    a.addEventListener('blur', hush)
  }

  function settled() {
    state = 'gone'
    cancelAnimationFrame(frame)
    canvas?.remove()
    canvas = null
    particles = []
    rows.forEach(r => r.classList.remove('waiting'))
    label('让它重新长好')
    button.removeAttribute('aria-disabled')
    status.textContent = `${own.length} 粒种子落在了文章旁。`
  }
  function regrow() {
    state = 'full'
    const all = [...own, ...fluff].filter(el => el.classList.contains('gone'))
    all.forEach((el, i) => {
      el.style.transitionDelay = calm.matches ? '' : `${Math.round(i / all.length * 1100)}ms`
      el.classList.remove('gone')
    })
    own.forEach(a => a.removeAttribute('tabindex'))
    setTimeout(() => all.forEach(el => { el.style.transitionDelay = '' }), 1600)
    label('吹一口气')
    status.textContent = '蒲公英重新长好了。'
  }

  function sprite(color, body) {
    const c = document.createElement('canvas')
    c.width = 160; c.height = 260
    const g = c.getContext('2d')
    g.translate(80, 84)
    g.lineCap = 'round'
    g.strokeStyle = color
    g.lineWidth = .9
    for (let i = 0; i < 40; i++) {
      const phi = i / 40 * Math.PI * 2, x = Math.sin(phi) * 66, y = -26 - Math.cos(phi) * 24
      g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(x * .45, y * .8, x, y); g.stroke()
    }
    g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(4, 60, 0, 118); g.stroke()
    g.fillStyle = body
    g.beginPath(); g.ellipse(0, 128, 3.2, 12, 0, 0, Math.PI * 2); g.fill()
    return c
  }

  function blow(strength = 1) {
    if (state === 'flying') return
    if (state === 'gone') return regrow()
    hush()
    own.forEach(a => a.setAttribute('tabindex', '-1'))
    // 迎风一侧的种子先走，但花头不会被一口气吹秃
    const loose = fluff.map(el => ({ el, box: el.lastElementChild.getBoundingClientRect() }))
      .sort((a, b) => a.box.left - b.box.left + (Math.random() - .5) * 260)
      .slice(0, Math.round(fluff.length * (.2 + strength * .2)))
    if (calm.matches) {
      ;[...own, ...loose.map(l => l.el)].forEach(el => el.classList.add('gone'))
      return settled()
    }
    state = 'flying'
    button.setAttribute('aria-disabled', 'true')
    plant.classList.remove('gust'); void plant.offsetWidth; plant.classList.add('gust')
    const css = getComputedStyle(root), body = css.getPropertyValue('--achene')
    const inAir = sprite(css.getPropertyValue('--hair'), body), onPaper = sprite(css.getPropertyValue('--mark'), body)
    const headBox = $('.touch', plant).getBoundingClientRect(), unit = headBox.width / 344
    const launch = (el, box, row) => {
      const x = box.left + box.width / 2, y = box.top + box.height / 2 + scrollY
      const along = (x - headBox.left) / headBox.width
      return {
        el, row, x, y, vx: 0, vy: 0, age: 0, on: false,
        wait: Math.max(0, along) * 1.7 + Math.random() * 1.3 + (row ? .2 : 0),
        turn: Math.atan2(y - scrollY - headBox.top - headBox.height / 2, x - headBox.left - headBox.width / 2) + Math.PI / 2,
        size: unit * (row ? .62 : .42 + Math.random() * .16), phase: Math.random() * 7, pace: .8 + Math.random() * .5
      }
    }
    particles = [
      ...own.map(a => launch(a, $('.hit', a).getBoundingClientRect(), rows.get(a.dataset.id))),
      ...loose.map(l => launch(l.el, l.box, null))
    ]
    particles.forEach(p => p.row?.classList.add('waiting'))
    canvas = document.createElement('canvas')
    canvas.setAttribute('aria-hidden', 'true')
    canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:15'
    document.body.append(canvas)
    const g = canvas.getContext('2d')
    const started = performance.now()
    let last = started, clock = 0
    const step = now => {
      // A throttled or background tab should not strand the links in transit.
      if (now - started >= 6500 || calm.matches) {
        particles.forEach(p => p.el.classList.add('gone'))
        return settled()
      }
      const dt = Math.min(.064, Math.max(0, now - last) / 620)
      last = now
      clock += dt
      const ratio = Math.min(2, devicePixelRatio || 1), W = innerWidth, H = innerHeight
      if (canvas.width !== Math.round(W * ratio) || canvas.height !== Math.round(H * ratio)) {
        canvas.width = Math.round(W * ratio); canvas.height = Math.round(H * ratio)
      }
      g.setTransform(ratio, 0, 0, ratio, 0, 0)
      g.clearRect(0, 0, W, H)
      const paperLine = hero.getBoundingClientRect().bottom + scrollY - 70
      const gust = 210 * strength * Math.exp(-clock * .45) + 46
      particles = particles.filter(p => {
        if (!p.on) {
          if (clock < p.wait) return true
          p.on = true
          p.el.classList.add('gone')
        }
        p.age += dt
        // 冠毛阻力大，种子很快就跟上周围空气的速度
        let wx = gust * p.pace + Math.sin(clock * 1.7 + p.y * .012 + p.phase) * 34
        let wy = -46 * Math.exp(-p.age * .9) + 20 + Math.sin(clock * 2.3 + p.x * .009 + p.phase) * 30
        if (p.row) {
          const box = $('.entry-seed', p.row).getBoundingClientRect()
          const dx = box.left + box.width / 2 - p.x, dy = box.top + scrollY + box.height * .34 - p.y
          const dist = Math.hypot(dx, dy), pull = Math.min(1, Math.max(0, (p.age - .9) / 1.6))
          if (dist < 9 || p.age > 9) { p.row.classList.remove('waiting'); return false }
          const speed = Math.min(720, dist * 2.1 + 34), swing = Math.sin(clock * 2.1 + p.phase) * Math.min(80, dist * .3)
          wx += (dx / dist * speed - dy / dist * swing - wx) * pull
          wy += (dy / dist * speed + dx / dist * swing - wy) * pull
        }
        const follow = 1 - Math.exp(-dt * 3.2)
        p.vx += (wx - p.vx) * follow
        p.vy += (wy - p.vy) * follow
        p.x += p.vx * dt
        p.y += p.vy * dt
        const upright = Math.max(-.6, Math.min(.6, p.vx * .003 + Math.sin(clock * 2 + p.phase) * .12))
        const delta = Math.atan2(Math.sin(upright - p.turn), Math.cos(upright - p.turn))
        p.turn += delta * (1 - Math.exp(-dt * 1.8))
        const fade = p.row ? 1 : Math.min(1, Math.max(0, (6.5 - p.age) / 1.5))
        if (!fade || (!p.row && p.x > W + 60)) return false
        const y = p.y - scrollY
        if (y > -90 && y < H + 90) {
          const landed = Math.min(1, Math.max(0, (p.y - paperLine) / 90))
          g.save()
          g.translate(p.x, y); g.rotate(p.turn); g.scale(p.size, p.size)
          if (landed < 1) { g.globalAlpha = fade * (1 - landed); g.drawImage(inAir, -80, -84) }
          if (landed > 0) { g.globalAlpha = fade * landed; g.drawImage(onPaper, -80, -84) }
          g.restore()
        }
        return true
      })
      if (particles.length) frame = requestAnimationFrame(step)
      else settled()
    }
    frame = requestAnimationFrame(step)
  }
  plant.addEventListener('animationend', () => plant.classList.remove('gust'))
  button.addEventListener('click', () => blow(1))

  // 按得越久，吹得越用力
  let pressed = 0
  const touch = $('.touch', plant)
  touch.addEventListener('pointerdown', () => { pressed = performance.now() })
  touch.addEventListener('click', () => blow(Math.min(1, .35 + (performance.now() - pressed) / 1100)))
}

/* 404：拖一拖，它会慢慢飘回来 */
const lost = $('[data-lost]')
if (lost) {
  let x = 0, y = 0, vx = 0, vy = 0, grab = null, frame = 0, last = 0
  const place = () => {
    lost.style.setProperty('--x', x.toFixed(1) + 'px')
    lost.style.setProperty('--y', y.toFixed(1) + 'px')
    lost.style.setProperty('--turn', (16 + Math.max(-40, Math.min(40, vx * .12))).toFixed(1) + 'deg')
  }
  const back = now => {
    const dt = Math.min(.034, (now - last) / 1000)
    last = now
    vx += (-x * 3.2 - vx * 1.5 + Math.sin(now / 430) * Math.min(90, Math.abs(y))) * dt
    vy += (-y * 3.2 - vy * 2.1) * dt
    x += vx * dt; y += vy * dt
    if (Math.hypot(x, y) < .6 && Math.hypot(vx, vy) < 3) { x = y = vx = vy = 0; place(); return }
    place()
    frame = requestAnimationFrame(back)
  }
  lost.addEventListener('pointerdown', e => {
    cancelAnimationFrame(frame)
    grab = [e.clientX - x, e.clientY - y]
    lost.setPointerCapture(e.pointerId)
  })
  lost.addEventListener('pointermove', e => {
    if (!grab) return
    const nx = e.clientX - grab[0], ny = e.clientY - grab[1]
    vx = (nx - x) * 14; vy = (ny - y) * 14; x = nx; y = ny
    place()
  })
  const release = () => {
    if (!grab) return
    grab = null
    if (calm.matches) { x = y = vx = vy = 0; place(); return }
    last = performance.now()
    frame = requestAnimationFrame(back)
  }
  lost.addEventListener('pointerup', release)
  lost.addEventListener('pointercancel', release)
}

/* 头像：点一下晃两下，掉一两根绒毛 */
for (const av of $$('[data-avatar]')) wiggle(av)

function wiggle(av) {
  const sheds = $$('.av-shed', av)
  let timer = 0
  av.addEventListener('click', () => {
    clearTimeout(timer)
    if (calm.matches) { // 减少动态效果：只给一次很短的明暗反馈
      av.classList.add('tap')
      timer = setTimeout(() => av.classList.remove('tap'), 150)
      return
    }
    for (const el of sheds) {
      el.style.setProperty('--dx', `${Math.round(38 + Math.random() * 92)}px`)
      el.style.setProperty('--dy', `${-Math.round(66 + Math.random() * 82)}px`)
      el.style.setProperty('--dr', `${Math.round((Math.random() - .5) * 170)}deg`)
      el.style.setProperty('--sd', `${(Math.random() * .16).toFixed(2)}s`)
    }
    // 连点时从头播：关键帧首尾都是 0 度，角度不会累加
    av.classList.remove('shake')
    void av.offsetWidth
    av.classList.add('shake')
    timer = setTimeout(() => av.classList.remove('shake'), 1700)
  })
}

/* 随便翻翻：静态里已经排好三篇，脚本接手后随机换 */
for (const box of $$('[data-picks]')) shuffler(box)

function shuffler(box) {
  const button = $('[data-reshuffle]', box), list = $('.entries', box), bank = $('.pick-bank', box)
  let data = []
  try { data = JSON.parse($('[data-pick-data]', box).textContent) } catch { return }
  if (!button || !list || !bank || data.length < 3) return
  if (data.length < 4) button.hidden = true
  let shown = $$('.entry', list).map(el => Number(el.dataset.id)), busy = false
  const build = p => {
    const li = document.createElement('li')
    li.className = 'entry'
    li.dataset.id = p.id
    const link = document.createElement('a')
    link.className = 'entry-link'
    link.href = p.url
    const holder = document.createElement('span')
    holder.className = 'entry-seed'
    const art = bank.querySelector(`[data-id="${p.id}"] .seed`)
    if (art) holder.append(art.cloneNode(true))
    const h3 = document.createElement('h3')
    h3.textContent = p.title
    link.append(holder, h3)
    const meta = document.createElement('p')
    meta.className = 'meta'
    const when = document.createElement('time')
    when.dateTime = p.date
    when.textContent = p.date
    const cat = document.createElement('a')
    cat.href = `/blog/categories/${encodeURIComponent(p.category)}/`
    cat.textContent = p.category
    meta.append(when, cat)
    li.append(link, meta)
    if (p.excerpt) {
      const ex = document.createElement('p')
      ex.className = 'excerpt'
      ex.textContent = p.excerpt
      li.append(ex)
    }
    return li
  }
  const draw = () => {
    // 同一次不重复；有没读过的就先占住名额，池子只有 4 篇时也不会原样重复上一组
    const shuffle = list => {
      for (let i = list.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        ;[list[i], list[j]] = [list[j], list[i]]
      }
      return list
    }
    const fresh = shuffle(data.filter(p => !shown.includes(p.id)))
    const picked = fresh.slice(0, 3)
    if (picked.length < 3) picked.push(...shuffle(data.filter(p => shown.includes(p.id))).slice(0, 3 - picked.length))
    return shuffle(picked)
  }
  button.addEventListener('click', () => {
    if (busy) return
    const next = draw(), old = $$('.entry', list)
    busy = true
    let placed = false
    const place = () => {
      if (placed) return
      placed = true
      old.forEach(el => el.remove())
      next.forEach((p, i) => {
        const li = build(p)
        if (!calm.matches) {
          li.classList.add('fresh')
          li.style.setProperty('--pd', `${(i * .12).toFixed(2)}s`)
        }
        list.append(li)
      })
      shown = next.map(p => p.id)
      busy = false
    }
    if (calm.matches || !old.length) return place()
    let left = old.length
    const done = () => { if (--left <= 0) place() }
    old.forEach((el, i) => {
      el.style.setProperty('--pd', `${(i * .08).toFixed(2)}s`)
      el.classList.add('out')
      el.addEventListener('animationend', done, { once: true })
    })
    setTimeout(place, 1300)
  })
}

/* 换页飞行：重名会让整个过渡失效，所以离开页面时把名字收敛成被点中的那一粒。
   新文档的快照在 pagereveal 之前就已捕获，脚本再改就晚了，落点那侧的名字留在 HTML 里；
   源页这边用 pageswap 按 activation.entry.url 匹配，连点和返回键都能对得上真正要去的那篇。*/
const seeds = () => $$('[data-vtn]')
const pathOf = href => { try { return new URL(href, location.href).pathname } catch { return '' } }
const nameAll = () => seeds().forEach(el => { el.style.viewTransitionName = el.dataset.vtn })
let hit = null
const noteHit = e => { const a = e.target?.closest?.('a[href]'); if (a) hit = a }
addEventListener('pointerup', noteHit, true)
addEventListener('click', noteHit, true)
addEventListener('keydown', e => { if (e.key === 'Enter') hit = document.activeElement?.closest?.('a[href]') ?? hit }, true)
addEventListener('pageswap', e => {
  let path = ''
  try { path = e.activation?.entry?.url ? pathOf(e.activation.entry.url) : '' } catch { path = '' }
  const from = hit && pathOf(hit.href) === path ? hit : (path ? $$('a[href]').find(a => pathOf(a.href) === path) : null)
  const keep = from?.querySelector('[data-vtn]') || null
  seeds().forEach(el => { el.style.viewTransitionName = el === keep ? el.dataset.vtn : '' })
  hit = null
})
addEventListener('pageshow', nameAll)
if (!('onpageswap' in window)) {
  // 不支持 pageswap 的浏览器不会做跨文档过渡，但也不该留下多粒待飞的残留
  addEventListener('click', () => {
    const keep = hit?.querySelector('[data-vtn]') || null
    seeds().forEach(el => { el.style.viewTransitionName = el === keep ? el.dataset.vtn : '' })
  }, true)
}

/* 首屏：离屏、页面隐藏、运行中切到减少动态效果时，视差和常驻动画一起停 */
let heroInView = true, syncParallax = () => {}
if (hero && 'IntersectionObserver' in window) {
  new IntersectionObserver(es => {
    heroInView = es.some(e => e.isIntersecting)
    rest()
    syncParallax()
  }, { threshold: .02 }).observe(hero)
}
document.addEventListener('visibilitychange', () => { rest(); syncParallax() })
calm.addEventListener('change', () => { rest(); syncParallax() })
function rest() { root.classList.toggle('idle', document.hidden || (hero && !heroInView)) }
if (hero) parallax(hero)

function parallax(layer) {
  if (!matchMedia('(hover:hover) and (pointer:fine)').matches) return
  let x = 0, y = 0, pending = false
  const live = () => !calm.matches && !document.hidden && heroInView
  const flush = () => {
    pending = false
    if (!live()) return
    layer.style.setProperty('--px', x.toFixed(3))
    layer.style.setProperty('--py', y.toFixed(3))
  }
  const sync = () => {
    if (live()) { layer.dataset.pointer = ''; return }
    // dataset 里空串是 falsy，必须按属性判断，否则永远删不掉
    if (!layer.hasAttribute('data-pointer')) return
    layer.removeAttribute('data-pointer')
    x = 0
    y = 0
    layer.style.setProperty('--px', '0')
    layer.style.setProperty('--py', '0')
  }
  syncParallax = sync
  sync()
  addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse' || !live()) return
    x = e.clientX / innerWidth * 2 - 1
    y = e.clientY / innerHeight * 2 - 1
    if (!pending) { pending = true; requestAnimationFrame(flush) }
  }, { passive: true })
  addEventListener('blur', () => { x = 0; y = 0; flush() })
}

if ('IntersectionObserver' in window && !calm.matches) {
  const io = new IntersectionObserver((entries, obs) => {
    for (const e of entries) if (e.isIntersecting) { e.target.classList.add('in'); obs.unobserve(e.target) }
  }, { rootMargin: '0px 0px -10% 0px', threshold: .1 })
  $$('.recent .entry, .timeline .entry, .listing .entry, .quote, .cosmos>div').forEach((el, i) => {
    el.classList.add('reveal')
    el.style.animationDelay = `${(i % 5) * 70}ms`
    if (el.getBoundingClientRect().top < innerHeight * .94) el.classList.add('in')
    else io.observe(el)
  })
}
