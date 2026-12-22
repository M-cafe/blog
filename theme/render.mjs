// 全站模板。纯函数、无依赖；插画全部由下面的几何代码生成，同样的输入总得到同样的画。

const esc = s => String(s ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const f = n => { const s = n.toFixed(1); return s.endsWith('.0') ? s.slice(0, -2) : s }
const TAU = Math.PI * 2
const mix = (a, b, t) => a + (b - a) * t

function rng(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const hash = s => [...s].reduce((h, c) => Math.imul(h ^ c.codePointAt(0), 16777619), 2166136261) >>> 0

/* ───────────── 种子标本：每篇文章一种冠毛 ───────────── */

// 冠毛附着点在原点，喙向下（+y）。篇幅决定冠毛数量，写作时间决定喙长，分类决定冠毛画法。
const beakOf = (post, newest) => 52 + Math.min(34, Math.max(0, (Date.parse(newest) - Date.parse(post.date)) / 864e5) / 7)
function specimen(post, newest, veil = true) {
  const rand = rng(hash(post.url))
  const count = 26 + Math.min(26, Math.round(Math.sqrt(post.text.length) * 1.1))
  const beak = beakOf(post, newest)
  const kind = /电路/.test(post.category) ? 'ohm' : /数学/.test(post.category) ? 'sine' : /测试/.test(post.category) ? 'ring' : 'plain'
  let hair = '', accent = '', tips = ''
  for (let i = 0; i < count; i++) {
    const phi = (i + rand() * .6) / count * TAU
    const alpha = 1.12 + rand() * .26
    const len = 41 + rand() * 7
    const at = (r, a) => [r * Math.sin(a) * Math.sin(phi), -r * (Math.cos(a) * .94 + Math.sin(a) * Math.cos(phi) * .34)]
    const [x, y] = at(len, alpha)
    const [cx, cy] = at(len * .56, alpha - .3)
    if (kind !== 'plain' && kind !== 'ring' && i % 7 === 3) {
      const size = Math.hypot(x, y) || 1, nx = -y / size, ny = x / size
      let d = 'M0 0'
      const steps = kind === 'ohm' ? 11 : 20
      for (let k = 1; k <= steps; k++) {
        const t = k / steps
        const wave = kind === 'ohm'
          ? (k > 3 && k < 10 ? (k % 2 ? 3 : -3) : 0)
          : Math.sin(t * TAU * 2.2) * 2.8 * Math.min(1, t * 2)
        d += `L${f(x * t + nx * wave)} ${f(y * t + ny * wave)}`
      }
      accent += d
    } else {
      hair += `M0 0Q${f(cx)} ${f(cy)} ${f(x)} ${f(y)}`
      if (kind === 'ring' && i % 3 === 0) tips += `<circle cx="${f(x)}" cy="${f(y)}" r="2.1"/>`
    }
  }
  const b = beak, bend = (rand() - .5) * 8
  return (veil ? `<ellipse class="veil" cy="-14" rx="43" ry="22"/>` : '')
    + `<path class="beak" d="M0 0Q${f(bend)} ${f(b * .5)} 0 ${f(b)}"/>`
    + `<path class="achene" d="M0 ${f(b - 3)}C3.4 ${f(b + 4)} 3.9 ${f(b + 14)} .5 ${f(b + 24)}L-.5 ${f(b + 24)}C-3.9 ${f(b + 14)} -3.4 ${f(b + 4)} 0 ${f(b - 3)}Z"/>`
    + `<path class="rib" d="M-1.1 ${f(b + 3)}Q-1.8 ${f(b + 12)} -.2 ${f(b + 22)}M1.2 ${f(b + 3)}Q1.7 ${f(b + 12)} .2 ${f(b + 22)}M2.7 ${f(b + 5)}l2 -2M-2.7 ${f(b + 5)}l-2 -2M3.2 ${f(b + 9)}l2 -2M-3.2 ${f(b + 9)}l-2 -2"/>`
    + `<path class="hair" d="${hair}"/>`
    + (accent ? `<path class="hair accent" d="${accent}"/>` : '')
    + (tips ? `<g class="tips">${tips}</g>` : '')
    + `<circle class="knot" r="2.4"/>`
}
const newestOf = site => site.posts.reduce((d, p) => p.date > d ? p.date : d, '')
// vtn 只给需要在换页时飞过去的那粒种子，同名会毁掉整个过渡，所以按文章 id 命名
const seed = (post, site, cls = '', vtn = '') =>
  `<svg${vtn ? ` data-vtn="${vtn}" style="view-transition-name:${vtn}"` : ''} class="seed ${cls}" viewBox="-54 ${f(beakOf(post, newestOf(site)) - 142)} 108 172" aria-hidden="true" focusable="false">${specimen(post, newestOf(site))}</svg>`

/* ───────────── 首页的蒲公英 ───────────── */

const CX = 320, CY = 262

function headSymbols() {
  let out = ''
  for (let bin = 0; bin < 18; bin++) {
    const theta = (bin + .5) / 18 * Math.PI
    const rand = rng(900 + bin)
    const n = 44
    let d = '', fine = ''
    for (let i = 0; i < n; i++) {
      const phi = (i + rand() * .7) / n * TAU
      const at = (r, a) => [
        r * (Math.cos(a) * Math.sin(theta) + Math.sin(a) * Math.cos(phi) * Math.cos(theta)),
        r * Math.sin(a) * Math.sin(phi)
      ]
      const a = 1.13 + rand() * .3, len = 39 + rand() * 9
      const [x, y] = at(len, a), [cx, cy] = at(len * .55, a - .28)
      const line = `M0 0Q${f(cx)} ${f(cy)} ${f(x)} ${f(y)}`
      if (i % 3) d += line
      else {
        fine += line
        const [hx, hy] = at(len * .72, a - .1), [kx, ky] = at(len * .84, a + .12)
        fine += `M${f(hx)} ${f(hy)}L${f(kx)} ${f(ky)}`
      }
    }
    out += `<g id="pp${bin}"><path d="${d}"/><path class="fine" d="${fine}"/><circle class="pip" r="1.5"/></g>`
  }
  return out
}

function headSeeds() {
  const rand = rng(77)
  const total = 208, golden = Math.PI * (3 - Math.sqrt(5))
  const back = [], front = []
  for (let i = 0; i < total; i++) {
    const v = 1 - (i + .5) * 2 / total
    if (v < -.955) continue
    const ring = Math.sqrt(1 - v * v), t = i * golden
    const x = ring * Math.cos(t) + (rand() - .5) * .07
    const y = -v + (rand() - .5) * .07
    const z = ring * Math.sin(t)
    const s = Math.hypot(x, y), theta = Math.atan2(s, z), psi = Math.atan2(y, x)
    const scale = 1 + z * .1, reach = 144 * scale * (1 + (rand() - .5) * .05)
    const sin = Math.sin(theta), dx = Math.cos(psi) * sin, dy = Math.sin(psi) * sin
    const p = r => `${f(CX + dx * r)} ${f(CY + dy * r)}`
    const bin = Math.min(17, Math.floor(theta / Math.PI * 18))
    const shade = z < -.45 ? 'd0' : z < 0 ? 'd1' : z < .5 ? 'd2' : 'd3'
    const item = `<g class="s ${shade}"><path class="bk" d="M${p(34)}L${p(reach)}"/><path class="ac" d="M${p(16)}L${p(35)}"/>`
      + `<use href="#pp${bin}" transform="translate(${p(reach)})rotate(${f(psi * 180 / Math.PI)})scale(${scale.toFixed(2)})"/></g>`
    ;(z < 0 ? back : front).push([z, item])
  }
  const paint = list => list.sort((a, b) => a[0] - b[0]).map(e => e[1]).join('')
  return [paint(back), paint(front)]
}

function leaf(x0, y0, x1, y1, bend, width, seedNo) {
  const rand = rng(seedNo)
  const mx = (x0 + x1) / 2 + bend, my = (y0 + y1) / 2 - Math.abs(bend) * .5
  const at = t => [(1 - t) ** 2 * x0 + 2 * t * (1 - t) * mx + t * t * x1, (1 - t) ** 2 * y0 + 2 * t * (1 - t) * my + t * t * y1]
  const off = (t, w) => {
    const [x, y] = at(t), [ax, ay] = at(Math.max(0, t - .01)), [bx, by] = at(Math.min(1, t + .01))
    const L = Math.hypot(bx - ax, by - ay) || 1
    return [x - (by - ay) / L * w, y + (bx - ax) / L * w]
  }
  const lobes = 7, sides = [[], []], veins = []
  for (const [k, side] of [1, -1].entries()) {
    for (let i = 0; i < lobes; i++) {
      const t = .14 + i / lobes * .7
      const w = width * (.42 + .58 * Math.sin(Math.PI * (.12 + i / lobes * .72))) * (.86 + rand() * .28)
      const sinus = off(t, side * w * .24), tip = off(Math.max(0, t - .015), side * w), shoulder = off(t + .075, side * w * .5)
      sides[k].push([sinus, tip, shoulder])
      const [vx, vy] = at(t + .03)
      veins.push(`M${f(vx)} ${f(vy)}L${f(mix(vx, tip[0], .78))} ${f(mix(vy, tip[1], .78))}`)
    }
  }
  const P = p => `${f(p[0])} ${f(p[1])}`
  let d = `M${f(x0)} ${f(y0)}`
  for (const [a, b, c] of sides[0]) d += `L${P(a)}Q${P(a)} ${P(b)}L${P(c)}`
  d += `Q${P(off(.95, width * .5))} ${f(x1)} ${f(y1)}Q${P(off(.95, -width * .5))} ${P(sides[1].at(-1)[2])}`
  for (const [a, b, c] of sides[1].reverse()) d += `L${P(c)}L${P(b)}Q${P(a)} ${P(a)}`
  return `<path class="blade" d="${d}Z"/><path class="vein" d="${veins.join('')}"/><path class="rib-l" d="M${f(x0)} ${f(y0)}Q${f(mx)} ${f(my)} ${f(x1)} ${f(y1)}"/>`
}

function flower() {
  const rand = rng(41)
  const ring = (n, len, squash, lift, w, cls) => {
    let d = ''
    for (let i = 0; i < n; i++) {
      const a = (i + rand() * .5) / n * TAU, L = len * (.88 + rand() * .2)
      const c = Math.cos(a), s = Math.sin(a)
      const q = (r, side) => `${f(c * r - s * side)} ${f((s * r + c * side) * squash - lift * (r / len) ** 1.6)}`
      d += `M${q(3, 0)}L${q(L * .7, w)}L${q(L, w * .9)}L${q(L * .955, w * .35)}L${q(L * 1.01, 0)}L${q(L * .955, -w * .35)}L${q(L, -w * .9)}L${q(L * .7, -w)}Z`
    }
    return `<path class="${cls}" d="${d}"/>`
  }
  let stamens = ''
  for (let i = 0; i < 46; i++) {
    const a = rand() * TAU, r = Math.sqrt(rand()) * 19, x = Math.cos(a) * r, y = Math.sin(a) * r * .55 - 9
    stamens += `M${f(x)} ${f(y)}q${f((rand() - .5) * 5)} -4 ${f((rand() - .5) * 7)} -7`
  }
  return `<g class="open"><path class="bract" d="M-15 3Q-13 24 0 28Q13 24 15 3ZM-13 12Q-25 20 -23 31Q-13 27 -7 19ZM13 12Q25 20 23 31Q13 27 7 19Z"/>`
    + ring(38, 56, .6, 2, 3.2, 'ray r1') + ring(32, 46, .58, 8, 3, 'ray r2') + ring(25, 33, .56, 11, 2.6, 'ray r3')
    + `<path class="stamen" d="${stamens}"/></g>`
    + `<g class="shut"><path class="ray r1" d="M-7 -20L-9 -37L-5 -32L-3 -41L1 -33L5 -40L6 -31L10 -35L8 -19Z"/><path class="bract" d="M-13 20Q-19 -3 -8 -25L-3 -19L1 -28L5 -19L9 -25Q19 -2 13 20Q7 29 0 29Q-7 29 -13 20ZM-13 16Q-25 21 -24 33Q-14 29 -7 23ZM13 16Q25 21 24 33Q14 29 7 23Z"/><path class="rib-l" d="M-5 23Q-10 0 -6 -17M1 25Q0 0 1 -19M7 22Q11 0 7 -16"/></g>`
}

function plant(site) {
  const [back, front] = headSeeds()
  const rand = rng(12)
  const newest = newestOf(site)
  const chosen = site.posts.slice(0, 12)
  const jitter = [4, -8, 7, -3, 9, -2, 8, -7, 6, -4, 5, -2]
  const seeds = chosen.map((p, i) => {
    const step = chosen.length > 1 ? 262 / (chosen.length - 1) : 0
    const deg = 139 + i * step + jitter[i]
    // 左侧迎风，种子还贴着花头；越往右，离得越远
    const a = deg * Math.PI / 180, r = 176 + [0, 9, -2, 10, 2, 30, 14, 40][i % 8]
    // 窄屏上花头右侧会出画，八粒种子改排在看得见的左上弧
    const md = 139 + (chosen.length > 1 ? i * 149 / (chosen.length - 1) : 70), ma = md * Math.PI / 180, mr = 178 + (i % 2) * 8
    const narrow = `--mx:${f(CX + Math.cos(ma) * mr)}px;--my:${f(CY + Math.sin(ma) * mr)}px;--mr:${f(md + 90)}deg`
    const x = CX + Math.cos(a) * r, y = CY + Math.sin(a) * r
    return `<a class="hs" style="${narrow}" href="${esc(postHref(p))}" data-id="${p.id}" data-title="${esc(p.title)}" data-meta="${esc(p.date)} · ${esc(p.category)}" aria-label="${esc(p.title)}，${esc(p.date)}">`
      + `<title>${esc(p.title)}</title><g transform="translate(${f(x)} ${f(y)})rotate(${f(deg + 90 + [-3, 5, 2, -4, 6, 13, 8, 19][i % 8])})"><circle class="hit" r="36" cy="-6"/>${specimen(p, newest, false)}</g></a>`
  }).join('')

  let pits = ''
  for (let i = 0; i < 62; i++) {
    const r = Math.sqrt((i + .5) / 62) * 15, a = i * 2.39996
    pits += `M${f(CX + Math.cos(a) * r)} ${f(CY + Math.sin(a) * r)}h.01`
  }
  let fuzz = ''
  for (let i = 0; i < 90; i++) {
    const t = .06 + rand() ** 1.6 * .6, k = 1 - t
    const x = k ** 3 * CX + 3 * k * k * t * (CX - 8) + 3 * k * t * t * (CX + 34) + t ** 3 * (CX + 12)
    const y = k ** 3 * (CY + 14) + 3 * k * k * t * (CY + 180) + 3 * k * t * t * (CY + 330) + t ** 3 * 850, side = rand() < .5 ? -1 : 1
    fuzz += `M${f(x + side * 4)} ${f(y)}l${f(side * (3 + rand() * 5))} ${f(-2 + rand() * 3)}`
  }
  const bracts = [[-1, 40, 30], [1, 42, 28], [-1, 24, 44], [1, 22, 46], [-1, 7, 48], [1, 9, 50]]
    .map(([s, w, h]) => `<path class="bract" d="M${CX + s * 3} ${CY + 9}Q${CX + s * w * .9} ${CY + 9} ${CX + s * w} ${CY + 9 + h}Q${CX + s * w * .5} ${CY + 7 + h * .62} ${CX - s * 5} ${CY + 21}Z"/>`).join('')
  const stem = `M${CX} ${CY + 14}C${CX - 8} ${CY + 180} ${CX + 34} ${CY + 330} ${CX + 12} 850`

  return `<svg class="flora" viewBox="0 0 640 860" role="group" aria-label="蒲公英，外圈的每粒种子是一篇文章">
<defs>${headSymbols()}
<radialGradient id="fluff"><stop offset="0" stop-color="var(--fluff)" stop-opacity=".1"/><stop offset=".62" stop-color="var(--fluff)" stop-opacity=".26"/><stop offset=".86" stop-color="var(--fluff)" stop-opacity=".16"/><stop offset="1" stop-color="var(--fluff)" stop-opacity="0"/></radialGradient>
<linearGradient id="stalk" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--stalk-top)"/><stop offset=".45" stop-color="var(--stalk)"/><stop offset="1" stop-color="var(--stalk-low)"/></linearGradient></defs>
<g aria-hidden="true">
<g class="leaves far">${leaf(334, 846, 112, 700, -40, 30, 3)}${leaf(334, 846, 566, 716, 46, 30, 5)}${leaf(334, 848, 432, 634, -14, 24, 21)}</g>
<g class="second"><path class="stalk-b" d="M196 652C190 720 236 790 318 852"/><g transform="translate(196 628) rotate(-9)">${flower()}</g></g>
<g class="second"><path class="stalk-b" d="M470 742C468 790 410 826 344 852"/><g class="bud" transform="translate(470 718) rotate(8) scale(.78)"><path class="bract" d="M-13 20Q-19 -3 -8 -25L-3 -19L1 -28L5 -19L9 -25Q19 -2 13 20Q7 29 0 29Q-7 29 -13 20ZM-13 16Q-25 21 -24 33Q-14 29 -7 23ZM13 16Q25 21 24 33Q14 29 7 23Z"/><path class="rib-l" d="M-5 23Q-10 0 -6 -17M1 25Q0 0 1 -19M7 22Q11 0 7 -16"/></g></g>
</g>
<g class="sway">
<circle class="puff" cx="${CX}" cy="${CY}" r="206" fill="url(#fluff)"/>
<g class="head" aria-hidden="true">${back}</g>
<g aria-hidden="true"><path class="stalk" d="${stem}"/><path class="stalk-shade" d="${stem}"/><path class="stalk-light" d="${stem}"/><path class="fuzz" d="${fuzz}"/>${bracts}
<ellipse class="cushion" cx="${CX}" cy="${CY}" rx="18" ry="17"/><path class="pits" d="${pits}"/></g>
<g class="head" aria-hidden="true">${front}</g>
<circle class="touch" cx="${CX}" cy="${CY}" r="172"/>
<g class="own">${seeds}</g>
</g>
<g class="leaves near" aria-hidden="true">${leaf(330, 856, 168, 798, -26, 27, 8)}${leaf(336, 856, 520, 806, 30, 28, 13)}</g>
</svg>`
}

/* ───────────── 天空、远山与草地 ───────────── */

function ridge(seedNo, base, amp, W = 1600, H = 420) {
  const rand = rng(seedNo), p = [rand() * 6, rand() * 6, rand() * 6, rand() * 6]
  let d = `M0 ${H}`
  for (let x = 0; x <= W; x += 20) {
    const u = x / W
    const y = base - amp * (.55 * Math.sin(u * 5.2 + p[0]) + .28 * Math.sin(u * 11 + p[1]) + .1 * Math.sin(u * 29 + p[2]) + .035 * Math.sin(u * 83 + p[3]))
    d += `L${x} ${f(y)}`
  }
  return d + `L${W} ${H}Z`
}

// 草分成几簇，动效只作用在簇的 <g> 上，不逐根动画
function turf(seedNo, n, x0, x1, y, tall, width, lean, cls, k = 3) {
  const rand = rng(seedNo)
  const band = Array.from({ length: k }, () => '')
  for (let i = 0; i < n; i++) {
    const u = rand(), x = mix(x0, x1, u), h = tall * (.35 + rand() ** 1.5), w = width * (.6 + rand() * .7)
    const l = (lean + (rand() - .5) * 1.3) * h * .5, base = typeof y === 'function' ? y(x) : y
    band[Math.min(k - 1, Math.floor(u * k))] += `M${f(x)} ${f(base)}Q${f(x + l * .15)} ${f(base - h * .62)} ${f(x + l)} ${f(base - h)}Q${f(x + l * .3 + w)} ${f(base - h * .52)} ${f(x + w)} ${f(base)}Z`
  }
  return band.map(d => `<g class="${cls} gk" style="--gd:${f(rand() * 2.6)}s;--gs:${f(6.2 + rand() * 3.4)}s"><path d="${d}"/></g>`).join('')
}

function dots(seedNo, n, W, H, ease = 1) {
  const rand = rng(seedNo)
  let d = ''
  for (let i = 0; i < n; i++) d += `M${f(rand() * W)} ${f(rand() ** ease * H)}h.01`
  return d
}

function clock(x, y, r, stem, seedNo) {
  const rand = rng(seedNo)
  let d = ''
  for (let i = 0; i < 58; i++) {
    const a = rand() * TAU, m = Math.sqrt(rand()) * r * .8, px = Math.cos(a) * m, py = Math.sin(a) * m
    for (let k = -2; k <= 2; k++) d += `M${f(x + px)} ${f(y + py)}l${f(Math.cos(a + k * .55) * r * .24)} ${f(Math.sin(a + k * .55) * r * .24)}`
  }
  return `<path class="far-stem" d="M${x} ${y}q${f(r * .1)} ${f(stem * .5)} ${f(r * .4)} ${stem}"/><circle class="far-puff" cx="${x}" cy="${y}" r="${r}"/><path class="far-hair" d="${d}"/>`
}

function land() {
  // 远处的一列电线杆：作者学电气，这条线路也把视线引向蒲公英。
  const poles = [[520, 244, .84], [664, 240, .67], [778, 238, .53], [868, 237, .42], [940, 236, .33], [996, 236, .26], [1040, 236, .2]]
  let wood = '', wire = ''
  poles.forEach(([x, y, s], i) => {
    const h = 128 * s
    wood += `M${x} ${y + 14 * s}V${f(y - h)}M${f(x - 22 * s)} ${f(y - h + 13 * s)}h${f(44 * s)}M${f(x - 16 * s)} ${f(y - h + 28 * s)}h${f(32 * s)}`
    const next = poles[i + 1]
    if (next) for (const [o, v] of [[-20, 9], [20, 9], [-14, 24], [14, 24]]) {
      const [nx, ny, ns] = next, ax = x + o * s, ay = y - h + v * s, bx = nx + o * ns, by = ny - 128 * ns + v * ns
      wire += `M${f(ax)} ${f(ay)}Q${f((ax + bx) / 2)} ${f((ay + by) / 2 + 26 * s)} ${f(bx)} ${f(by)}`
    }
  })
  return `<svg class="land" viewBox="0 0 1600 420" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
<path class="hill h1" d="${ridge(4, 176, 52)}"/><path class="hill h2" d="${ridge(9, 214, 34)}"/>
<g class="line"><path class="wire" d="${wire}"/><path d="${wood}"/></g>
<path class="hill h3" d="${ridge(15, 262, 20)}"/>
<g class="clocks">${clock(1010, 262, 19, 62, 5)}${clock(612, 286, 25, 74, 6)}${clock(1456, 250, 28, 90, 7)}${clock(1398, 292, 17, 60, 8)}${clock(690, 306, 15, 50, 9)}</g>
<path class="hill h4" d="${ridge(23, 326, 15)}"/>${turf(31, 420, 0, 1600, 350, 62, 1.5, .5, 'turf t1', 2)}</svg>`
}

function fore() {
  const edge = x => 128 - 24 * Math.sin(x / 1600 * 3.3 + .5) + 6 * Math.sin(x / 190)
  let line = ''
  for (let x = 0; x <= 1600; x += 40) line += `${x ? 'L' : 'M'}${x} ${f(edge(x))}`
  return `<svg class="fore" viewBox="0 0 1600 190" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
${turf(37, 430, 0, 1600, x => edge(x) + 8, 66, 1.9, .55, 'turf t2', 3)}<g class="awns">${awns(edge)}</g>${turf(43, 250, 520, 1600, x => edge(x) + 10, 88, 2.4, .7, 'turf t3', 2)}${turf(47, 90, 0, 520, x => edge(x) + 10, 46, 2.1, .7, 'turf t3', 1)}
<path class="ground" d="${line}V190H0Z"/></svg>`
}

// 草丛里的禾本科花穗，比叶片高，顺风低头
function awns(edge) {
  const rand = rng(88)
  let stalks = '', grains = ''
  for (let i = 0; i < 40; i++) {
    const x = rand() ** .8 * 1600, y = edge(x) + 6, h = 70 + rand() * 62, l = 14 + rand() * 30
    const at = t => [x + l * t * t, y - h * t * (1.12 - .12 * t)]
    stalks += `M${f(x)} ${f(y)}Q${f(x)} ${f(y - h * .6)} ${f(at(1)[0])} ${f(at(1)[1])}`
    for (let k = 0; k < 11; k++) {
      const [gx, gy] = at(.7 + k * .029), side = k % 2 ? 1 : -1
      grains += `M${f(gx)} ${f(gy)}q${f(side * 2.4 + 1)} -2 ${f(side * 2.6 + 2.4)} -6.5`
    }
  }
  return `<path d="${stalks}"/><path class="grain" d="${grains}"/>`
}

// 看得见的风：几条绕过花头的细线
const breeze = () => `<svg class="breeze" viewBox="0 0 1600 700" preserveAspectRatio="xMidYMin slice"><path d="M560 136C760 92 900 164 1050 142S1330 108 1480 130S1590 142 1640 126"/><path class="low" d="M690 300C850 250 960 330 1010 322M1450 316C1510 288 1560 330 1640 292M820 418C940 380 1010 440 1120 424S1360 396 1640 452M470 214C560 190 640 224 742 196C770 188 782 208 768 216C757 221 750 210 758 204"/></svg>`

// travel=false 时只原地晃，用于友人页那种小插图
const flying = (n, travel = true) => {
  const rand = rng(300 + n)
  let d = ''
  for (let i = 0; i < 24; i++) {
    const a = -Math.PI / 2 + (i / 23 - .5) * 2.7, l = 25 + rand() * 6
    d += `M0 0Q${f(Math.cos(a) * l * .4)} ${f(Math.sin(a) * l * .4 - 5)} ${f(Math.cos(a) * l)} ${f(Math.sin(a) * l)}`
  }
  return `<span class="drifter a${n}${travel ? '' : ' still'}"><span class="bob"><svg class="adrift" viewBox="-34 -36 68 104" aria-hidden="true"><path d="${d}"/><path class="beak" d="M0 0Q3 24 0 46"/><path class="achene" d="M0 44Q4 53 0 64Q-4 53 0 44Z"/></svg></span></span>`
}

/* ───────────── 图标与小图 ───────────── */

const wordmark = `<svg class="wordmark" viewBox="0 0 132 44" aria-hidden="true"><path d="M5 9V34M5 9l3 0M19 6l-2 6M24 34V22c2-6 10-7 11-1v13M35 23c2-6 10-6 11 0v11"/><path d="M61 8V34M61 22H77M77 8V34M85 27C98 26 96 17 90 18C82 20 82 34 91 34C95 34 98 32 100 28C105 18 107 7 103 7C98 8 99 33 104 34C107 34 109 32 111 29"/><path class="o" d="M119 26L119 17M119 26L125 19M119 26L128 25M119 26L126 32M119 26L120 35M119 26L113 32M119 26L110 27M119 26L113 19"/></svg>`
const themeIcon = `<svg class="t-open" viewBox="-14 -14 28 28" aria-hidden="true"><path class="petals" d="${Array.from({ length: 16 }, (_, i) => { const a = i / 16 * TAU; return `M${f(Math.cos(a) * 4)} ${f(Math.sin(a) * 4)}L${f(Math.cos(a) * 11.5)} ${f(Math.sin(a) * 11.5)}` }).join('')}"/><circle r="3"/></svg><svg class="t-shut" viewBox="-14 -14 28 28" aria-hidden="true"><path class="tip" d="M-3 -6L-3 -11L0 -8L3 -11L3 -6"/><path d="M-5 3Q-7 -4 -3 -8L0 -5L3 -8Q7 -4 5 3Q0 8 -5 3ZM0 6V13M-5 3L-9 6M5 3L9 6"/></svg>`
const magnifier = `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.2"/><path d="M15.2 15.2L20.5 20.5"/></svg>`
const earth = `<svg class="earth" viewBox="0 0 60 120" aria-hidden="true"><path d="M30 0V84M8 84H52M16 94H44M24 104H36"/></svg>`

/* ───────────── 手绘笔触：垫在按钮字下的水彩与墨线 ───────────── */

// 一条折线用二次曲线串起来，端点落在中点上，笔势才连贯
const sweep = pts => {
  let d = ''
  for (let i = 1; i < pts.length; i++) {
    const [px, py] = pts[i - 1], [x, y] = pts[i]
    d += `Q${f(px)} ${f(py)} ${f((px + x) / 2)} ${f((py + y) / 2)}`
  }
  return d
}
const ribbon = (a, b) => `M${f(a[0][0])} ${f(a[0][1])}${sweep(a)}L${f(a.at(-1)[0])} ${f(a.at(-1)[1])}`
  + `L${f(b[0][0])} ${f(b[0][1])}${sweep(b)}L${f(b.at(-1)[0])} ${f(b.at(-1)[1])}Z`

// 闭合的 Catmull-Rom 转三次贝塞尔：边缘只弯不折，不会起多边形棱角
const closedSpline = pts => {
  const n = pts.length
  let d = `M${f(pts[0][0])} ${f(pts[0][1])}`
  for (let i = 0; i < n; i++) {
    const p1 = pts[i], p2 = pts[(i + 1) % n], p3 = pts[(i + 2) % n], p0 = pts[(i - 1 + n) % n]
    d += `C${f(p1[0] + (p2[0] - p0[0]) / 6)} ${f(p1[1] + (p2[1] - p0[1]) / 6)} `
      + `${f(p2[0] - (p3[0] - p1[0]) / 6)} ${f(p2[1] - (p3[1] - p1[1]) / 6)} ${f(p2[0])} ${f(p2[1])}`
  }
  return d + 'Z'
}

// 湿笔一刷：band 是半厚、mid 是中线，左端钝厚扫到右端渐细，末端甩出几丝飞白。
// pow 控制收窄的快慢，给托底用大 pow 才能一路铺到最后一个字
function wash(seedNo, w = 100, band = 13, mid = 15, pow = 1.35) {
  const rand = rng(seedNo)
  const tilt = (rand() - .5) * band * .5
  const top = [], bot = []
  for (let i = 0; i <= 6; i++) {
    const t = i / 6, x = t * w
    const taper = 1 - t ** pow, jitter = (rand() - .5) * band * .12
    top.push([x, mid + tilt * (t - .5) - band * .95 * taper * (.9 + rand() * .2) + jitter])
    bot.push([x, mid + tilt * (t - .5) + band * .85 * taper * (.88 + rand() * .24) + jitter])
  }
  let tails = ''
  for (let i = 0; i < 3; i++) {
    const y = mid + (rand() - .5) * band * .5
    tails += `M${f((.84 + rand() * .08) * w)} ${f(y)}q${f(w * .05)} ${f((rand() - .5) * band * .8)} ${f(w * (.09 + rand() * .07))} ${f((rand() - .5) * band * 1.3)}`
  }
  return { body: closedSpline([[-w * .028, mid], ...top, ...bot.slice().reverse()]), tails }
}

// 起笔收笔都不齐的一根细墨线，用来替代描边和 text-decoration
const inkRule = (seedNo, w = 100, h = 12) => {
  const rand = rng(seedNo), n = 16, top = [], bot = []
  for (let i = 0; i <= n; i++) {
    const t = i / n, x = (.012 + t * .976) * w
    const thick = h * (.045 + .075 * Math.sin(Math.PI * Math.min(1, t * 1.1)) * (.35 + rand()))
    const y = h * (.5 + (t - .5) * .1 + (rand() - .5) * .16)
    top.push([x, y - thick]), bot.push([x, y + thick])
  }
  return ribbon(top, bot.slice().reverse())
}

// 下缘那道黄色收笔：左端钝厚，向右渐收成一个"细但不是箭头"的平头，
// 再单独甩出两三丝逐渐变细的飞白——毛笔提笔的样子，不是标签尖角
function brush(seedNo, w = 100, band = 7.5, mid = 34) {
  const rand = rng(seedNo), end = w * .87
  const top = [], bot = []
  for (let i = 0; i <= 6; i++) {
    const t = i / 6, x = t * end
    const taper = .3 + .7 * (1 - t ** 2.4)
    const sag = Math.sin(t * Math.PI) * band * .22
    top.push([x, mid - band * taper * (.92 + rand() * .16) - sag])
    bot.push([x, mid + band * .8 * taper * (.9 + rand() * .22) - sag])
  }
  let tails = ''
  for (let i = 0; i < 3; i++) {
    const y = mid + (rand() - .5) * band * .55, a = (rand() - .5) * .55
    const x0 = end * (.8 + rand() * .16), len = w * (.1 + rand() * .09), th = .5 + rand() * .8
    tails += closedSpline([
      [x0, y - th], [x0 + len * .55, y + a * len * .55 - th * .42],
      [x0 + len, y + a * len], [x0 + len * .55, y + a * len * .55 + th * .5],
    ])
  }
  return { body: closedSpline([[-w * .026, mid], ...top, ...bot.slice().reverse()]), tails }
}

// 一道托底 + 下缘一笔黄色：托底保证字永远落在有对比的地上，黄色只压住下三分之一
const washSvg = seedNo => {
  const a = brush(seedNo, 100, 7.5, 33)
  const b = brush(seedNo + 31, 100, 6, 34)
  return `<svg class="ink wash" viewBox="0 0 100 44" preserveAspectRatio="none" aria-hidden="true" focusable="false">`
    + `<path class="b1" d="${a.body}"/><path class="b2" d="${b.body}"/><path class="br" d="${a.tails}"/></svg>`
}
const ruleSvg = seedNo => `<svg class="ink rule" viewBox="0 0 100 12" preserveAspectRatio="none" aria-hidden="true" focusable="false"><path class="b1" d="${inkRule(seedNo)}"/></svg>`

/* ───────────── 头像：一朵长了人脸的花 ───────────── */

// 冠毛绕着花头一圈：细、密、长短错落，末端是小伞状细绒而不是枝杈，下方接茎处稀
function crown(seedNo = 17) {
  const rand = rng(seedNo), R = 42, n = 88
  let shaft = '', tuft = '', over = ''
  for (let i = 0; i < n; i++) {
    const a = (i + rand() * .9) / n * TAU, down = Math.sin(a)
    if (down > .5 && rand() < (down - .5) * 1.7) continue
    const bend = (rand() - .5) * .55, tip = a + bend * .6, reach = R + 5 + rand() * 16
    const [x1, y1] = [Math.cos(tip) * reach, Math.sin(tip) * reach]
    const [mx, my] = [Math.cos(a + bend) * (R + reach) * .5, Math.sin(a + bend) * (R + reach) * .5]
    shaft += `M${f(Math.cos(a) * (R - 2))} ${f(Math.sin(a) * (R - 2))}Q${f(mx)} ${f(my)} ${f(x1)} ${f(y1)}`
    for (let k = -2; k <= 2; k++) {
      const ta = tip + k * .3, l = 3 + rand() * 1.2
      tuft += `M${f(x1)} ${f(y1)}l${f(Math.cos(ta) * l)} ${f(Math.sin(ta) * l)}`
    }
    // 每五根有一根往回压一点，压在圆边 3 个单位（约 3.7px）内
    if (i % 5) continue
    over += `M${f(Math.cos(a) * (R - 3))} ${f(Math.sin(a) * (R - 3))}l${f(Math.cos(a) * 5.5)} ${f(Math.sin(a) * 5.5)}`
  }
  // 顶上两三根特别长的，正打算走
  let away = ''
  for (let i = 0; i < 3; i++) {
    const a = -Math.PI / 2 + (rand() - .5) * 1.5, reach = R + 17 + rand() * 9
    const [x, y] = [Math.cos(a) * reach, Math.sin(a) * reach]
    away += `M${f(Math.cos(a) * (R - 2))} ${f(Math.sin(a) * (R - 2))}Q${f((x + Math.cos(a) * R) / 2 + 4)} ${f((y + Math.sin(a) * R) / 2 - 5)} ${f(x)} ${f(y)}`
  }
  return { shaft, tuft, away, over }
}

// 晃头像时飘走的绒毛
const shedFluff = seedNo => {
  const rand = rng(seedNo)
  let d = ''
  for (let i = 0; i < 14; i++) {
    const a = -Math.PI / 2 + (i / 13 - .5) * 2.9, l = 12 + rand() * 6
    d += `M0 0Q${f(Math.cos(a) * l * .45)} ${f(Math.sin(a) * l * .45 - 2)} ${f(Math.cos(a) * l)} ${f(Math.sin(a) * l)}`
  }
  return `<svg viewBox="-22 -22 44 40" aria-hidden="true" focusable="false"><path d="${d}"/><path class="beak" d="M0 0Q1.6 9 0 17"/></svg>`
}

// kind 决定冠毛用色：首屏压在天光上是白绒，关于页浅纸底用深墨细绒
function avatar(kind = 'hero') {
  const c = crown()
  return `<button type="button" class="av av-${kind}" data-avatar aria-label="晃一晃头像"><span class="av-body">
<svg class="av-art" viewBox="-60 -60 120 134" aria-hidden="true" focusable="false">
<defs><clipPath id="av-clip"><circle r="42"/></clipPath></defs>
<g class="av-plant">
<g class="av-stalk"><path class="av-stem" d="M0 40C-1.6 50 1.8 58 .4 68"/><path class="av-fuzz" d="M-.4 46l-5.4 -3.2M1 54l5.6 -3.4M.2 62l-4.6 -2.4"/></g>
<g class="av-fluff"><path class="crown" d="${c.shaft}"/><path class="crown fine" d="${c.tuft}"/><path class="crown fine away" d="${c.away}"/></g>
<g class="av-shot"><image class="av-face" href="/blog/images/avatar.jpg" x="-42" y="-42" width="84" height="84" clip-path="url(#av-clip)" preserveAspectRatio="xMidYMid slice"/><circle class="av-rim" r="42"/></g>
<g class="av-fluff over"><path class="crown fine" d="${c.over}"/></g>
</g>
</svg></span>
<i class="av-shed">${shedFluff(401)}</i><i class="av-shed">${shedFluff(402)}</i></button>`
}

/* ───────────── 随便翻翻：随机三篇 ───────────── */

// 标题是 test 的是作者留下的测试文，不往外推
const pickPool = (site, exclude) => site.posts.filter(p => !exclude.includes(p.id) && p.title.trim().toLowerCase() !== 'test')

function picks(site, exclude = [], seedNo = 3) {
  const pool = pickPool(site, exclude)
  if (pool.length < 3) return ''
  const c = site.config
  const rand = rng(hash(`picks${seedNo}`))
  const shown = pool.map(p => [rand(), p]).sort((a, b) => a[0] - b[0]).slice(0, 3).map(e => e[1])
  const data = pool.map(p => ({ id: p.id, url: postHref(p), title: p.title, date: p.date, category: p.category, excerpt: p.excerpt }))
  return `<section class="picks" data-picks>
<div class="recent-head"><h2>${esc(c.home.picks)}</h2><button type="button" class="reshuffle" data-reshuffle>${ruleSvg(113)}<span class="lbl">${esc(c.home.reshuffle)}</span></button></div>
<ol class="entries">${shown.map(p => entry(p, site, { level: 'h3', vtn: false })).join('')}</ol>
<script type="application/json" data-pick-data>${JSON.stringify(data).replaceAll('<', '\\u003c')}</script>
<div class="pick-bank" hidden aria-hidden="true">${pool.map(p => `<i data-id="${p.id}">${seed(p, site)}</i>`).join('')}</div>
</section>`
}

function galaxy() {
  const rand = rng(64), layers = ['', '', '']
  for (let i = 0; i < 2300; i++) {
    const arm = i % 2, r = rand() ** .72, a = r * 5.1 + arm * Math.PI + (rand() - .5) * (1.9 - r * .7)
    const x = Math.cos(a) * r * 330 + (rand() - .5) * 20, y = Math.sin(a) * r * 126 + (rand() - .5) * 16
    layers[rand() < .8 ? 0 : rand() < .88 ? 1 : 2] += `M${f(x * .97 - y * .26)} ${f(x * .26 + y * .97)}h.01`
  }
  let core = ''
  for (let i = 0; i < 90; i++) {
    const a = i / 90 * TAU, l = 20 + rand() * 38
    core += `M0 0L${f(Math.cos(a) * l)} ${f(Math.sin(a) * l * .72)}`
  }
  return `<svg class="galaxy" viewBox="-380 -210 760 420" aria-hidden="true"><path class="g0" d="${layers[0]}"/><path class="g1" d="${layers[1]}"/><path class="g2" d="${layers[2]}"/><path class="gc" d="${core}"/></svg>`
}

/* ───────────── 公共部件 ───────────── */

// Encode category/tag/post URLs segment by segment, then escape into HTML attributes.
const catUrl = c => `/blog/categories/${encodeURIComponent(c)}/`
const tagUrl = t => `/blog/tags/${encodeURIComponent(t)}/`
const postHref = p => '/blog/' + p.url.slice(6).split('/').map(encodeURIComponent).join('/')
const time = d => `<time datetime="${esc(d)}">${esc(d)}</time>`
const said = (post, words) => post && post.text.replace(/\s/g, '').includes(words.replace(/\s/g, ''))
const findSaid = (site, words) => site.posts.find(p => said(p, words))

function header(page, site) {
  const is = (...kinds) => kinds.includes(page.kind) ? ' aria-current="page"' : ''
  const c = site.config
  return `<a class="skip" href="#main">跳到正文</a>
<header class="top"><div class="bar">
<a class="brand" href="/blog/" aria-label="${esc(c.site.name)}，回到首页"${is('home')}>${wordmark}</a>
<nav class="menu" aria-label="主导航"><a href="/blog/archives/"${is('archives', 'post')}>${esc(c.nav.posts)}</a><a href="/blog/categories/"${is('categories', 'category')}>${esc(c.nav.categories)}</a><a href="/blog/tags/"${is('tags', 'tag')}>${esc(c.nav.tags)}</a><a href="${esc(site.game.url)}">${esc(c.nav.game)}</a><a href="/blog/about/"${is('about')}>${esc(c.nav.about)}</a></nav>
<div class="tools"><button type="button" data-search aria-label="搜索文章" title="搜索（按 /）">${magnifier}</button><button type="button" data-theme-toggle aria-label="切换明暗" title="切换明暗">${themeIcon}</button></div>
</div></header>`
}

function footer(site) {
  const c = site.config
  const last = newestOf(site).slice(0, 4)
  const origin = esc(c.footer.origin)
    .replaceAll('{hexo}', '<a href="https://hexo.io/">Hexo</a>')
    .replaceAll('{shoka}', '<a href="https://github.com/amehime/hexo-theme-shoka">Shoka</a>')
  return `<footer class="foot"><div class="foot-in">${earth}
<div class="foot-say"><p class="foot-line">${esc(c.site.tagline)}</p>
<p>&copy; ${esc(c.footer.since)} – ${last} ${esc(c.site.author)} @ ${esc(c.site.name)}</p>
<p>${origin}</p>
<p><a data-random href="/blog/archives/">${esc(c.footer.random)}</a> · <a href="/blog/write/">写</a></p></div>
<nav aria-label="页脚导航"><a href="/blog/about/">${esc(c.nav.about)}</a><a href="/blog/friends/">${esc(c.nav.friends)}</a><a href="/blog/links/">${esc(c.nav.links)}</a><a href="${esc(site.github)}">${esc(c.nav.github)}</a>${site.email ? `<a href="${esc(site.email)}">${esc(c.nav.email)}</a>` : ''}<a href="/blog/atom.xml">${esc(c.nav.subscribe)}</a></nav>
</div></footer>`
}

function entry(post, site, { excerpt = true, level = 'h3', vtn = true } = {}) {
  const name = vtn ? ` data-vtn="seed-${post.id}" style="view-transition-name:seed-${post.id}"` : ''
  return `<li class="entry" data-id="${post.id}"><a class="entry-link" href="${esc(postHref(post))}"><span class="entry-seed"${name}>${seed(post, site)}</span><${level}>${esc(post.title)}</${level}></a>
<p class="meta">${time(post.date)}<a href="${catUrl(post.category)}">${esc(post.category)}</a></p>${excerpt && post.excerpt ? `<p class="excerpt">${esc(post.excerpt)}</p>` : ''}</li>`
}
const list = (posts, site, opt) => `<ol class="entries">${posts.map(p => entry(p, site, opt)).join('')}</ol>`

const reward = site => {
  const c = site.config
  const fill = (template, name) => esc(template).replaceAll('{name}', esc(name))
  return `<details class="reward"><summary>${esc(c.article.rewardSummary)}</summary><p><strong>${esc(c.article.rewardWarning)}</strong></p><div>${c.article.rewardItems.map(item => `<figure><img src="${esc(item.image)}" width="200" height="178" loading="lazy" alt="${fill(c.article.rewardAlt, item.name)}"><figcaption>${fill(c.article.rewardCaption, item.name)}</figcaption></figure>`).join('')}</div></details>`
}
const license = site => {
  const c = site.config
  const link = `<a href="${esc(c.article.licenseUrl)}">${esc(c.article.licenseName)}</a>`
  return esc(c.article.licenseText).replaceAll('{license}', link)
}

/* ───────────── 各页面 ───────────── */

function home(page, site) {
  const c = site.config
  const shown = site.posts.slice(0, 12)
  const words = c.home.quote
  const source = findSaid(site, words)
  return `<main id="main" tabindex="-1">
<section class="hero" aria-labelledby="hello">
<div class="sky" aria-hidden="true"><svg class="stars" viewBox="0 0 1600 700" preserveAspectRatio="xMidYMin slice"><path d="${dots(51, 190, 1600, 700, 1.4)}"/><path class="big" d="${dots(52, 34, 1600, 560, 1.3)}"/></svg><i class="orb"></i>${breeze()}${land()}${flying(1)}${flying(2)}${flying(3)}${flying(4)}</div>
<div class="plant">${plant(site)}</div>
${fore()}
<div class="say">${avatar('hero')}<h1 id="hello">${esc(c.home.title).replaceAll('\n', '<br>')}</h1>
<p class="motto">${esc(c.home.motto)}</p>
<p class="acts"><button type="button" class="blow" hidden>${washSvg(63)}<span class="lbl">${esc(c.home.blow)}</span></button><a class="play" href="${esc(site.game.url)}">${ruleSvg(71)}<span class="lbl">${esc(c.home.play)}</span></a><a class="play write-entry" href="/blog/write/" hidden>${ruleSvg(79)}<span class="lbl">写点什么</span></a></p></div>
<p class="whisper" aria-hidden="true" hidden></p><p class="sr" role="status" data-status></p>
</section>
<section class="recent" aria-labelledby="recent"><div class="recent-head"><h2 id="recent">${esc(c.home.recent)}</h2><a href="/blog/archives/">${esc(c.home.allPosts.replaceAll('{count}', String(site.posts.length)))}</a></div>
${list(shown, site)}</section>
${source ? `<section class="quote"><blockquote cite="${esc(source.canonical)}"><p>${esc(words)}</p></blockquote><p class="from"><a href="${esc(postHref(source))}">${esc(source.title)}</a>${time(source.date)}</p></section>` : ''}
<section class="cosmos" aria-labelledby="cosmos">${galaxy()}<div><h2 id="cosmos">${esc(c.nav.game)}</h2><p class="game-name">${esc(site.game.title)}</p><p>${esc(c.game.description).replaceAll('\n', '<br>')}</p><a class="go" href="${esc(site.game.url)}">${washSvg(77)}<span class="lbl">${esc(c.game.start)}</span></a></div></section>
</main>`
}

// 只插入空锚点，不改动原文的任何一个字。
function outline(html) {
  const toc = []
  const mark = (id, label) => { toc.push([id, label]); return `<span class="mark" id="${id}"></span>` }
  let out = html.replace(/<h([2-4])([^>]*)>([\s\S]*?)<\/h\1>/g, (all, n, attrs, inner) => {
    const label = inner.replace(/<[^>]+>/g, '').trim(), own = /\bid="([^"]+)"/.exec(attrs)?.[1]
    if (own) { toc.push([own, label]); return all }
    return `<h${n}${attrs}>${mark('s-' + (toc.length + 1), label)}${inner}</h${n}>`
  })
  if (!toc.length) out = out
    .replace(/(<p>|<br\s*\/?>)(\s*)(\d{1,2})）/g, (_, tag, gap, n) => `${tag}${gap}${mark('q-' + n, `第 ${n} 问`)}${n}）`)
    .replace(/(<p>|<br\s*\/?>)(\s*)(\d{1,2})(\s*)<\/p>/g, (_, tag, gap, n, end) => `${tag}${gap}${mark('n-' + n, `第 ${n} 题`)}${n}${end}</p>`)
  return { html: out, toc: toc.length > 1 ? toc : [] }
}

function article(page, site) {
  const c = site.config
  const p = page.post, i = site.posts.findIndex(x => x.id === p.id)
  const newer = site.posts[i - 1], older = site.posts[i + 1]
  const { html, toc } = outline(p.html)
  const side = (post, label, cls) => post ? `<a class="${cls}" href="${esc(postHref(post))}">${seed(post, site, '', `seed-${post.id}`)}<span><small>${esc(label)}</small>${esc(post.title)}</span></a>` : ''
  return `<main id="main" class="post" tabindex="-1"><article>
<header class="post-head"><div><p class="crumb">${seed(p, site, 'head', `seed-${p.id}`)}<a href="${catUrl(p.category)}">${esc(p.category)}</a></p><h1>${esc(p.title)}</h1>
<p class="meta">${esc(c.common.written)} ${time(p.date)}${p.modified !== p.date ? `<span>${esc(c.common.edited)} ${time(p.modified)}</span>` : ''}</p></div>
${p.cover ? `<figure class="cover"><img src="${esc(p.cover)}" data-original="${esc(p.original)}" data-zoom tabindex="0" role="button" width="${p.width}" height="${p.height}" alt="文章封面，点击放大" fetchpriority="high"></figure>` : ''}</header>
<div class="post-body"><aside class="stem">${toc.length ? `<nav aria-label="${esc(c.common.toc)}"><ol>${toc.map(([id, label]) => `<li><a href="#${esc(id)}">${esc(label)}</a></li>`).join('')}</ol></nav>` : ''}<span class="track" aria-hidden="true"><i></i></span></aside>
<div class="prose">${html}</div></div>
<footer class="post-foot"><div class="tagline">${seed(p, site, 'big')}<ul class="taglist" aria-label="${esc(c.common.tagsLabel)}">${p.tags.map(t => `<li><a href="${tagUrl(t)}">${esc(t)}</a></li>`).join('')}</ul></div>
<dl class="rights"><div><dt>${esc(c.article.authorLabel)}</dt><dd>${esc(c.site.author)}</dd></div><div><dt>${esc(c.article.sourceLabel)}</dt><dd><a href="${esc(p.canonical)}">${esc(decodeURI(p.canonical))}</a></dd></div><div><dt>${esc(c.article.copyrightLabel)}</dt><dd>${license(site)}</dd></div></dl>
${reward(site)}
<p class="carry post-write write-entry" hidden><a href="/blog/write/?post=${encodeURIComponent(p.url.slice(6).replace(/\/+$/, ''))}">改这篇</a></p>
<p class="carry"><a href="${esc(site.game.url)}?seed=${p.id}">${esc(c.game.carry)}</a></p></footer>
${picks(site, [p.id, newer?.id, older?.id], p.id)}
<nav class="near-posts" aria-label="相邻文章">${side(newer, c.common.newer, 'newer')}${side(older, c.common.older, 'older')}</nav></article>
<section id="comments"></section></main>`
}

const wrap = (cls, title, inner, lead = '') => `<main id="main" class="page ${cls}" tabindex="-1"><header class="page-head"><h1>${title}</h1>${lead}</header>${inner}</main>`

function archives(page, site) {
  const c = site.config
  const posts = [...page.posts].sort((a, b) => b.date.localeCompare(a.date) || a.id - b.id)
  const quiet = c.common.quiet
  let out = '', month = '', prev
  for (const p of posts) {
    const [y, m] = p.date.split('-')
    if (prev && month !== p.date.slice(0, 7)) {
      const days = Math.round((Date.parse(prev.date) - Date.parse(p.date)) / 864e5)
      const speaker = posts.find(q => q.date === prev.date && said(q, quiet))
      if (days > 45) out += `</ol><div class="gap" style="--gap:${Math.round(Math.sqrt(days) * 13)}px"><p>${esc(c.common.gapDays.replaceAll('{days}', String(days)))}</p>${speaker ? `<p class="gap-say"><a href="${esc(postHref(speaker))}">“${esc(quiet)}”</a></p>` : ''}</div>`
      else out += '</ol>'
    }
    if (month !== p.date.slice(0, 7)) {
      month = p.date.slice(0, 7)
      out += `<h2><a href="/blog/archives/${y}/">${y} ${esc(c.common.yearUnit)}</a> <a href="/blog/archives/${y}/${m}/">${+m} ${esc(c.common.monthUnit)}</a></h2><ol class="entries">`
    }
    out += entry(p, site, { excerpt: false })
    prev = p
  }
  const all = page.url === '/blog/archives/'
  return wrap('archive', esc(page.title), `<div class="timeline">${out}</ol></div>`, `<p>${esc(c.common.postCount.replaceAll('{count}', String(posts.length)))}${all ? '' : ` <a href="/blog/archives/">${esc(c.common.allArchives)}</a>`}</p>`)
}

function cluster(posts, site) {
  const newest = newestOf(site), n = posts.length
  return `<svg class="cluster" viewBox="${n > 1 ? -130 : -60} -160 260 270" preserveAspectRatio="xMinYMid" aria-hidden="true">${posts.slice(0, 9).map((p, i) => {
    const m = Math.min(n, 9), a = m > 1 ? (i / (m - 1) - .5) * Math.min(150, 48 * (m - 1)) : -8
    return `<g transform="rotate(${f(a)} 0 92)translate(0 ${-46 - (i % 2) * 16})">${specimen(p, newest)}</g>`
  }).join('')}</svg>`
}

function categories(page, site) {
  const config = site.config
  return wrap('cats', esc(page.title), `<ul class="cat-list">${site.categories.map(c => {
    const posts = site.posts.filter(p => p.category === c)
    return `<li><a class="cat" href="${catUrl(c)}">${cluster(posts, site)}<h2>${esc(c)}</h2></a><p>${esc(config.common.categorySummary.replaceAll('{count}', String(posts.length)))}<a href="${esc(postHref(posts[0]))}">${esc(posts[0].title)}</a></p></li>`
  }).join('')}</ul>`)
}

function tags(page, site) {
  const rows = site.tags.map(t => [t, site.posts.filter(p => p.tags.includes(t))]).sort((a, b) => b[1].length - a[1].length)
  return wrap('tags', esc(page.title), `<dl class="tag-rows">${rows.map(([t, posts]) => `<div><dt><a href="${tagUrl(t)}">${esc(t)}</a></dt>${posts.map(p => `<dd><a href="${esc(postHref(p))}">${seed(p, site)}<span>${esc(p.title)}</span></a></dd>`).join('')}</div>`).join('')}</dl>`)
}

function about(page, site) {
  const c = site.config
  const lines = c.about.lines
  const source = site.posts.find(p => lines.every(l => said(p, l)))
  return wrap('about', esc(c.about.heading), `<div class="about-grid">${avatar('about')}
<div class="about-text">${source ? `<blockquote cite="${esc(source.canonical)}">${lines.map(l => `<p>${esc(l)}</p>`).join('')}</blockquote><p class="from"><a href="${esc(postHref(source))}">${esc(source.title)}</a>${time(source.date)}</p>` : ''}
<ul class="ways"><li><a href="${esc(site.github)}">${esc(c.nav.github)}</a></li>${site.email ? `<li><a href="${esc(site.email)}">${esc(c.nav.email)}</a></li>` : ''}<li><a href="/blog/friends/">${esc(c.nav.friends)}</a></li><li><a href="/blog/links/">${esc(c.nav.links)}</a></li></ul></div></div>
${picks(site, [], 11)}`,
  `<p>${esc(c.about.lead)}</p>`)
}

function friends(page, site) {
  const c = site.config
  return wrap('friends', esc(page.title), `<div class="empty">${flying(7, false)}<p>${esc(c.friends.empty)}</p>${site.email ? `<p class="meta"><a href="${esc(site.email)}">${esc(c.friends.contact)}</a></p>` : ''}</div>${rightsPage(site)}`)
}
function links(page, site) {
  const c = site.config
  const show = u => esc(u.replace(/^https?:\/\//, ''))
  const sr = esc(c.linksPage.srTitle)
  const id = sr.replace(/\s+/g, '-')
  return wrap('links', esc(page.title), `<section aria-labelledby="${id}"><h2 id="${id}" class="sr">${sr}</h2><ul class="big-links"><li><a href="${esc(site.github)}"><span>${esc(c.linksPage.githubLabel)}</span><small>${show(site.github)}</small></a></li>${site.email ? `<li><a href="${esc(site.email)}"><span>${esc(c.linksPage.emailLabel)}</span><small>${esc(c.linksPage.emailNote)}</small></a></li>` : ''}</ul></section>${rightsPage(site)}`)
}
const rightsPage = site => `<div class="page-rights"><p>${license(site)}</p>${reward(site)}</div><section id="comments"></section>`

function missing(page, site) {
  const c = site.config
  return `<main id="main" class="page lost" tabindex="-1"><div class="lost-air"><div class="lost-seed" data-lost>${seed(site.posts[0], site)}</div></div><div class="lost-say"><p class="kaomoji">${esc(c.notFound.kaomoji)}</p><h1>${esc(c.notFound.message)}</h1><p class="ways"><a href="/blog/">${esc(c.notFound.home)}</a><a href="/blog/archives/">${esc(c.common.allArchives)}</a><button type="button" data-search>${esc(c.notFound.search)}</button></p></div></main>`
}

const listing = (page, site) => {
  const c = site.config
  return wrap('listing', esc(page.title), list(page.posts, site, { level: 'h2' }),
    `<p>${esc(c.common.postCount.replaceAll('{count}', String(page.posts.length)))} ${page.kind === 'tag' ? `<a href="/blog/tags/">${esc(c.common.allTags)}</a>` : `<a href="/blog/categories/">${esc(c.common.allCategories)}</a>`}</p>`)
}

const views = { home, post: article, archives, categories, category: listing, tags, tag: listing, about, friends, links, 404: missing }

export function render(page, site) {
  const view = views[page.kind]
  if (!view) throw new Error(`未知页面类型：${page.kind}`)
  return `<div class="site k-${page.kind}">${header(page, site)}${view(page, site)}${footer(site)}</div>`
}
