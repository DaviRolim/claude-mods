import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, ThemeSetArgs } from 'claude-code'

import { makeColors } from './make-colors.js'

// Luthadel at night: ash-dark sky, mist-pale text, steel-blue Allomantic accent, brass warnings.
const { theme, problems } = makeColors({
  label: 'Mistborn Night',
  only: 'dark',
  roles: { accent: '#6fa3e8', danger: '#d0574e', success: '#74a37f', warning: '#c9a25a', pro: '#a08ccf' },
  dark: {
    gray: {
      anchors: {
        'surface-0': '#0c1016',
        'surface-1': '#121821',
        'surface-2': '#171e28',
        'surface-3': '#1b232e',
        'text-primary': '#e8ebef',
        'text-secondary': '#bcc4cf',
        'text-muted': '#949eac',
      },
    },
  },
})

// ---------- the scene, built once ----------

const W = 1600
const H = 1000

function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const f = (n: number) => n.toFixed(1)

// Mist puffs: soft gradient ellipses, laid out on one tile and repeated one width over so the drift loops seamlessly.
function mistTile(seed: number, dir: 1 | -1, count: number, yMin: number, yMax: number, rxMin: number, rxMax: number, opMin: number, opMax: number, grad: string) {
  const r = rng(seed)
  let one = ''
  for (let i = 0; i < count; i++) {
    const x = r() * W
    const y = yMin + r() * (yMax - yMin)
    const rx = rxMin + r() * (rxMax - rxMin)
    const ry = rx * (0.16 + r() * 0.14)
    const op = opMin + r() * (opMax - opMin)
    one += `<ellipse cx="${f(x)}" cy="${f(y)}" rx="${f(rx)}" ry="${f(ry)}" fill="url(#${grad})" opacity="${op.toFixed(2)}"/>`
  }
  return `<g>${one}</g><g transform="translate(${-dir * W} 0)">${one}</g>`
}

// Ash: specks on one tile, repeated one height above so the fall loops seamlessly.
function ashTile(seed: number, count: number, rMin: number, rMax: number, color: string) {
  const r = rng(seed)
  let one = ''
  for (let i = 0; i < count; i++) {
    const x = -200 + r() * (W + 400)
    const y = r() * H
    const rad = rMin + r() * (rMax - rMin)
    one += `<ellipse cx="${f(x)}" cy="${f(y)}" rx="${f(rad)}" ry="${f(rad * 0.7)}" fill="${color}" opacity="${(0.35 + r() * 0.5).toFixed(2)}"/>`
  }
  return `<g>${one}</g><g transform="translate(0 ${-H})">${one}</g>`
}

// Rooftops: gabled and flat roofs along a baseline.
function skyline(seed: number, yMin: number, yMax: number, wMin: number, wMax: number) {
  const r = rng(seed)
  let d = `M0 ${H}`
  let x = 0
  while (x < W) {
    const w = wMin + r() * (wMax - wMin)
    const top = yMin + r() * (yMax - yMin)
    const kind = r()
    if (kind < 0.45) {
      d += `L${f(x)} ${f(top)}L${f(x + w / 2)} ${f(top - w * 0.35)}L${f(x + w)} ${f(top)}`
    } else if (kind < 0.75) {
      d += `L${f(x)} ${f(top)}L${f(x + w)} ${f(top)}`
    } else {
      const cw = w * 0.18
      d += `L${f(x)} ${f(top)}L${f(x + w * 0.6)} ${f(top)}L${f(x + w * 0.6)} ${f(top - 26)}L${f(x + w * 0.6 + cw)} ${f(top - 26)}L${f(x + w * 0.6 + cw)} ${f(top)}L${f(x + w)} ${f(top)}`
    }
    x += w
  }
  return `${d}L${W} ${H}Z`
}

// Lit windows in the near rooftops, flickering like lamplight behind shutters.
function windows(seed: number, count: number) {
  const r = rng(seed)
  let out = ''
  for (let i = 0; i < count; i++) {
    const x = r() * W
    if (x > 1290 && x < 1390) continue
    const y = 860 + r() * 110
    out += `<rect class="lamp l${i % 3}" x="${f(x)}" y="${f(y)}" width="5" height="8" fill="#e3a55a" opacity="0.7"/>`
  }
  return out
}

// The spires of the Lord Ruler's palace, far left.
function spires() {
  const list: [number, number, number][] = [
    [150, 470, 18], [188, 380, 22], [222, 300, 30], [258, 410, 16], [290, 250, 34],
    [330, 360, 20], [362, 430, 14], [396, 330, 24], [432, 450, 16], [466, 520, 20],
  ]
  let d = 'M120 760L120 600L500 600L500 760Z'
  for (const [x, top, w] of list) {
    d += `M${x - w / 2} 760L${x - w / 2} ${top + w * 2.2}L${x} ${top}L${x + w / 2} ${top + w * 2.2}L${x + w / 2} 760Z`
  }
  return d
}

const STARS = (() => {
  const r = rng(7)
  let s = ''
  for (let i = 0; i < 12; i++) {
    s += `<circle cx="${f(r() * W)}" cy="${f(r() * 300)}" r="${f(0.6 + r() * 0.9)}" fill="#cfd8e6" opacity="${(0.1 + r() * 0.25).toFixed(2)}"/>`
  }
  return s
})()

// A Mistborn crouched on a tower top, mistcloak tassels streaming behind.
const FX = 1340
const FY = 640
const FS = 1.8
const TASSELS = [0, 1, 2, 3, 4, 5, 6]
  .map(i => {
    const y0 = -24 + i * 2.2
    const len = 26 + i * 5 + (i % 2) * 6
    const drop = 6 + i * 3.2
    return `<path d="M-1 ${y0}C-10 ${y0 + 1} ${-len * 0.6} ${y0 + drop * 0.5} ${-len} ${y0 + drop}L${-len + 2.5} ${y0 + drop + 2}C${-len * 0.55} ${y0 + drop * 0.6 + 2} -9 ${y0 + 4} 0 ${y0 + 3.5}Z"/>`
  })
  .join('')
const FIGURE =
  `<path d="M1305 ${H}L1305 ${FY}L1375 ${FY}L1375 ${H}Z" fill="#06080c"/>` +
  `<g transform="translate(${FX} ${FY}) scale(${FS})" fill="#06080c">` +
  `<g class="cloak">${TASSELS}</g>` +
  `<path d="M-9 0L-11 -8L-6 -20L3 -25L9 -19L12 -11L17 -6L16 -4L10 -8L12 0Z"/>` +
  `<circle cx="5" cy="-29.5" r="4.6"/>` +
  `</g>`

// Faint blue lines to nearby metal: a Steelpush half-seen through the mist.
const LINES = (() => {
  const targets: [number, number][] = [
    [1510, 780], [1190, 720], [1430, 905], [1255, 870], [1580, 690], [1120, 940],
  ]
  return targets
    .map(([x, y], i) => `<g class="line n${i}" opacity="0"><line x1="${f(FX + 3 * FS)}" y1="${f(FY - 18 * FS)}" x2="${x}" y2="${y}" stroke="#8cbcff" stroke-width="1.1"/><circle cx="${x}" cy="${y}" r="2.4" fill="#b9d6ff"/></g>`)
    .join('')
})()

const WISP = 'M-100 640C150 590 330 700 560 650S960 560 1180 630S1520 700 1700 620'
const WISP2 = 'M-100 820C200 780 420 870 700 820S1100 760 1340 810S1560 860 1700 800'
const WISP3 = 'M-100 430C220 400 470 480 760 440S1180 380 1420 450S1620 470 1700 420'

function wisp(d: string, cls: string, w: number, op: number) {
  return [1, 0.62, 0.3].map(k => `<path class="wisp ${cls}" d="${d}" stroke-width="${f(w * k)}" opacity="${(op / 3).toFixed(3)}"/>`).join('')
}

const STYLE = `
.drift,.drift2,.drift3,.fall1,.fall2,.fall3{will-change:transform}
.drift{animation:driftL 75s linear infinite}
.drift2{animation:driftR 55s linear infinite}
.drift3{animation:driftL 36s linear infinite}
@keyframes driftL{from{transform:translateX(0)}to{transform:translateX(-1600px)}}
@keyframes driftR{from{transform:translateX(0)}to{transform:translateX(1600px)}}
.bob{animation:bob 11s ease-in-out infinite alternate}
.bob2{animation:bob 8s ease-in-out infinite alternate-reverse}
@keyframes bob{from{transform:translateY(-30px)}to{transform:translateY(30px)}}
.breathe{animation:breathe 9s ease-in-out infinite alternate}
.breathe2{animation:breathe 7s ease-in-out infinite alternate-reverse}
@keyframes breathe{from{opacity:0.45}to{opacity:1}}
.wisp{fill:none;stroke:#c8d2de;stroke-linecap:round;stroke-dasharray:260 420;animation:flow 20s linear infinite}
.w2{animation-duration:26s;animation-direction:reverse}
.w3{animation-duration:32s}
@keyframes flow{from{stroke-dashoffset:0}to{stroke-dashoffset:-1360}}
.fall1{animation:fall 90s linear infinite}
.fall2{animation:fall 55s linear infinite}
.fall3{animation:fall 34s linear infinite}
@keyframes fall{from{transform:translateY(0)}to{transform:translateY(1000px)}}
.sway{animation:sway 17s ease-in-out infinite alternate}
.sway2{animation:sway 11s ease-in-out infinite alternate-reverse}
@keyframes sway{from{transform:translateX(-50px)}to{transform:translateX(50px)}}
.cloak{transform-box:fill-box;transform-origin:100% 0%;animation:cloak 5s ease-in-out infinite alternate}
@keyframes cloak{from{transform:rotate(-5deg)}to{transform:rotate(6deg)}}
.lamp{animation:lamp 7s ease-in-out infinite alternate}
.l1{animation-duration:9s;animation-delay:-3s}
.l2{animation-duration:5.5s;animation-delay:-1s}
@keyframes lamp{from{opacity:0.45}to{opacity:0.85}}
.line{animation:steel 18s ease-in-out infinite}
.n1{animation-delay:-3s}
.n2{animation-delay:-6s}
.n3{animation-delay:-9s}
.n4{animation-delay:-12s}
.n5{animation-delay:-15s}
@keyframes steel{0%{opacity:0}8%{opacity:0.55}22%{opacity:0.4}34%{opacity:0}100%{opacity:0}}
.haze{animation:breathe 24s ease-in-out infinite alternate}
`

// Held still: the resting look of each moving part, for a session left idle.
const STILL_STYLE = `
.wisp{fill:none;stroke:#c8d2de;stroke-linecap:round;stroke-dasharray:260 420}
.breathe,.breathe2,.haze{opacity:0.75}
`

const scene = (style: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice">` +
  `<style>${style}</style>` +
  `<defs>` +
  `<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#04060a"/><stop offset="0.55" stop-color="#0b111a"/><stop offset="1" stop-color="#1a2331"/></linearGradient>` +
  `<radialGradient id="glow"><stop offset="0" stop-color="#a9b9cc" stop-opacity="0.22"/><stop offset="1" stop-color="#a9b9cc" stop-opacity="0"/></radialGradient>` +
  `<radialGradient id="mistA"><stop offset="0" stop-color="#cdd6e0" stop-opacity="0.5"/><stop offset="0.6" stop-color="#cdd6e0" stop-opacity="0.18"/><stop offset="1" stop-color="#cdd6e0" stop-opacity="0"/></radialGradient>` +
  `<radialGradient id="mistB"><stop offset="0" stop-color="#a7b8cc" stop-opacity="0.45"/><stop offset="0.6" stop-color="#a7b8cc" stop-opacity="0.15"/><stop offset="1" stop-color="#a7b8cc" stop-opacity="0"/></radialGradient>` +
  `</defs>` +
  // sky, haze where the moon hides, a few stars through the gaps
  `<rect width="${W}" height="${H}" fill="url(#sky)"/>` +
  `<ellipse class="haze" cx="1240" cy="180" rx="520" ry="300" fill="url(#glow)"/>` +
  STARS +
  // far mist
  `<g class="breathe"><g class="bob"><g class="drift">${mistTile(11, 1, 7, 250, 620, 340, 600, 0.35, 0.7, 'mistB')}</g></g></g>` +
  // far rooftops and the palace spires
  `<path d="${skyline(3, 700, 780, 50, 120)}" fill="#151c27"/>` +
  `<path d="${spires()}" fill="#0f151e"/>` +
  `<rect class="lamp l1" x="286" y="520" width="4" height="9" fill="#d99a52" opacity="0.6"/>` +
  `<rect class="lamp l2" x="226" y="610" width="4" height="9" fill="#d99a52" opacity="0.6"/>` +
  // middle mist and wisps
  `<g class="breathe2"><g class="bob2"><g class="drift2">${mistTile(23, -1, 8, 520, 860, 300, 540, 0.4, 0.8, 'mistA')}</g></g></g>` +
  wisp(WISP3, '', 70, 0.07) +
  wisp(WISP, 'w2', 90, 0.08) +
  // near rooftops, the watcher on the tower, the lines of metal
  `<path d="${skyline(5, 840, 900, 70, 160)}" fill="#080b10"/>` +
  windows(9, 12) +
  FIGURE +
  LINES +
  // ash, three depths
  `<g class="sway"><g class="fall1">${ashTile(31, 22, 0.7, 1.2, '#7d838b')}</g></g>` +
  `<g class="sway2"><g class="fall2">${ashTile(37, 14, 1.2, 1.9, '#878c93')}</g></g>` +
  `<g class="sway"><g class="fall3">${ashTile(41, 7, 1.9, 2.8, '#959aa1')}</g></g>` +
  // near mist rolling over everything
  `<g class="breathe"><g class="bob2"><g class="drift3">${mistTile(53, 1, 6, 760, 1020, 380, 680, 0.45, 0.85, 'mistA')}</g></g></g>` +
  wisp(WISP2, 'w3', 120, 0.09) +
  `</svg>`

const SCENE = scene(STYLE)
const SCENE_STILL = scene(STILL_STYLE)

// ---------- the look ----------

const BASE: ThemeSetArgs = {
  colors: theme,
  backdrop: { scene: 'mists', glass: { blur: 14, tint: '#0a0e14', opacity: 0.5 } },
}

const STYLE_RULES: ThemeSetArgs['style'] = {
  Heading: { fontFamily: ['serif'], fontWeight: 'semibold', letterSpacing: 0.5, color: '#e8ebef' },
  UserMessage: {
    color: '#e8ebef',
    backgroundColor: '#16202d',
    borderColor: '#35517a',
    borderWidth: 1,
    radius: 12,
    paddingX: 14,
    paddingY: 10,
    shadow: { x: 0, y: 0, blur: 14, color: '#6fa3e833' },
  },
  AssistantMessage: {
    color: '#e8ebef',
    backgroundColor: '#0f141bf2',
    borderColor: '#ffffff12',
    borderWidth: 1,
    radius: 10,
    paddingX: 14,
    paddingY: 10,
  },
  ToolUse: { color: '#bcc4cf', backgroundColor: '#121821f2', borderColor: '#c9a25a40', borderWidth: 1, radius: 8, paddingX: 8 },
}

const SOUND: ThemeSetArgs['sound'] = {
  ambience: {
    layers: [
      // night wind under the mist
      { wave: 'brown', drone: true, gain: 0.3, filter: { type: 'lowpass', hz: 380, to: 900 } },
      // the mist breathing
      { wave: 'pink', drone: true, gain: 0.07, filter: { type: 'bandpass', hz: 1100, to: 550 }, tremolo: { hz: 0.07, depth: 0.5 } },
      // ash ticking on slate roofs
      { wave: 'crackle', scatter: 0.4, gain: 0.04, attack: 0.002, release: 0.05, filter: { type: 'highpass', hz: 2200 } },
      // far-off tones from the city
      { wave: 'sine', notes: ['D4', 'F4', 'A4', 'C5', 'D5'], scatter: 0.04, gain: 0.05, attack: 0.8, release: 3 },
    ],
  },
  cues: {
    send: { layers: [{ wave: 'bell', notes: ['A5'], glide: 3, gain: 0.25, release: 0.7 }], reverb: 0.4 },
    tool: { layers: [{ wave: 'triangle', notes: ['E6'], gain: 0.1, release: 0.08 }] },
    done: { layers: [{ wave: 'bell', notes: ['D4', 'A4', 'D5'], step: 0.12, gain: 0.28, release: 1.8 }], reverb: 0.5 },
    ask: { layers: [{ wave: 'bell', notes: ['A4', 'E5'], step: 0.15, gain: 0.28, release: 1 }], reverb: 0.4 },
    error: {
      layers: [
        { wave: 'brown', gain: 0.35, release: 0.5 },
        { wave: 'sine', notes: ['D2'], gain: 0.3, release: 0.8 },
      ],
    },
    compact: { layers: [{ wave: 'pink', gain: 0.22, attack: 0.4, release: 1.5, filter: { type: 'lowpass', hz: 2000, to: 400 } }], reverb: 0.5 },
    click: { layers: [{ wave: 'bell', notes: ['D5', 'E5', 'G5', 'A5', 'C6', 'D6'], gain: 0.18, release: 0.9 }], reverb: 0.4 },
  },
}

const SCENE_NAME = 'mists'

// While on, Mistborn Night keeps the look: another mod's theme.set is answered without reaching the app.
let holding = true
// The last look another mod asked for, kept back or let through, drawn again the moment
// /mistborn off lets themes through: that mod thinks its look still stands, so it won't ask again
// until its look changes. Up to a minute old for momentum, whose next scan sets the current one.
let othersLook: ThemeSetArgs | null = null

// A session left idle holds the scene still: a moving backdrop costs about half a CPU core while it shows, a still one nothing.
const IDLE_AFTER = 15 * 60_000
const isStill = atom({ plugin: 'mistborn-night', key: 'isStill' } as const, false)
let lastActiveAt = 0
let still = false

async function wake($: EngineInterface): Promise<void> {
  lastActiveAt = await $.clock.now()
  if (still) {
    still = false
    await update($, isStill, () => false)
  }
}

async function apply($: EngineInterface): Promise<void> {
  let set
  try {
    set = await $.theme.set({ ...BASE, style: STYLE_RULES, sound: SOUND })
  } catch (error) {
    $.ui.log(`mistborn-night: full look refused, trying without sound and style: ${String(error)}`, { to: 'debug' })
    try {
      set = await $.theme.set(BASE)
    } catch (again) {
      $.ui.log(`mistborn-night: the theme was refused: ${String(again)}`)
      return
    }
  }
  if (!set.isDrawn) {
    $.ui.status(set.reason)
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const unpainted = problems.find(line => line.startsWith("Desktop won't paint"))
    if (unpainted !== undefined) {
      $.ui.toast(unpainted)
    }
    await $.command.register({ name: 'mistborn', description: 'Mistborn Night: on, off or status' })
    await apply($)

    still = false
    await update($, isStill, () => false)
    lastActiveAt = await $.clock.now()
    $.clock.every(60_000, async () => {
      if (!still && (await $.clock.now()) - lastActiveAt >= IDLE_AFTER) {
        still = true
        await update($, isStill, () => true)
      }
    })

    return next(e)
  })

  // A message or a tool call sets the mists moving again.
  on('prompt.submit', async ($, e, next) => {
    await wake($)
    return next(e)
  })

  on('tool.call', async ($, e, next) => {
    await wake($)
    return next(e)
  })

  on('theme.set', async ($, e, next) => {
    const b = e.backdrop
    const isOurs = b !== undefined && 'scene' in b && b.scene === SCENE_NAME
    if (isOurs) {
      return next(e)
    }
    othersLook = e
    if (!holding) {
      return next(e)
    }
    return {
      value: { isDrawn: false, reason: 'Mistborn Night holds the theme in this session; /mistborn off lets other themes through.' },
    }
  })

  on('command.run', { command: 'mistborn' }, async ($, e) => {
    const arg = e.args.trim().toLowerCase()
    if (arg === 'off') {
      holding = false
      const look = othersLook
      if (look !== null) {
        try {
          if ((await $.theme.set(look)).isDrawn) {
            return { text: 'The mists lift, and the theme they held back shows again. /mistborn on brings the night back.' }
          }
        } catch (error) {
          $.ui.log(`mistborn-night: the held-back theme was refused: ${String(error)}`, { to: 'debug' })
        }
      }
      return { text: 'The mists lift. Other themes can set the look again; the next one that changes will show. /mistborn on brings the night back.' }
    }
    if (arg === '' || arg === 'on') {
      holding = true
      await apply($)
      return { text: 'The mists roll in. Mistborn Night holds the theme in this session.' }
    }
    const motion = still ? ' The scene is held still until your next message.' : ''
    return { text: `Mistborn Night is ${holding ? 'on: it holds the theme' : 'off: other themes may set the look'}.${motion} Use /mistborn on or /mistborn off.` }
  })

  on('ui.render', { component: 'Backdrop' }, async ($, e, next) => {
    if ((e.surface !== 'desktop' && e.surface !== 'mobile') || e.props.scene !== SCENE_NAME) {
      return next(e)
    }
    const { Svg } = $.ui.resolve(e)
    const source = (await read($, isStill)) ? SCENE_STILL : SCENE
    return <Svg source={source} alt="Luthadel at night: mists drifting over dark rooftops and palace spires, ash falling, a cloaked figure crouched on a tower" isInteractive />
  })
}
