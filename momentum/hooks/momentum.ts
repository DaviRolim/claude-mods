// The pure half of the momentum theme: scoring, levels, colors and the scene.
// Nothing here calls the engine, so it runs the same in a test.

import type { Mood, Snapshot } from '../types'

const MINUTE = 60_000

/** How long without a message before the theme starts cooling, then goes cold. */
export const COOLING_AFTER = 15 * MINUTE
export const COLD_AFTER = 30 * MINUTE
/** The window that decides whether you're on a roll. */
const ROLL_WINDOW = 20 * MINUTE

/** What a level adds to the scene beyond the embers. */
export type Extra = 'pulse' | 'nebula' | 'beams' | 'spiral' | 'horizon' | 'bang'

export type Tier = { name: string; icon: string; xp: number; hue: number; sat: number; extra?: Extra }

export const TIERS: readonly Tier[] = [
  { name: 'Pilot Light', icon: '🕯️', xp: 0, hue: 215, sat: 18 },
  { name: 'Spark', icon: '✨', xp: 60, hue: 188, sat: 62 },
  { name: 'Kindling', icon: '🌱', xp: 150, hue: 152, sat: 52 },
  { name: 'Flame', icon: '🔥', xp: 300, hue: 38, sat: 88 },
  { name: 'Blaze', icon: '☄️', xp: 500, hue: 20, sat: 86 },
  { name: 'Inferno', icon: '🌋', xp: 800, hue: 352, sat: 72 },
  { name: 'Starfire', icon: '💫', xp: 1200, hue: 300, sat: 58 },
  { name: 'Supernova', icon: '🌟', xp: 1800, hue: 262, sat: 72 },
  { name: 'Pulsar', icon: '🔷', xp: 2500, hue: 208, sat: 90, extra: 'pulse' },
  { name: 'Nebula', icon: '🌌', xp: 3300, hue: 322, sat: 62, extra: 'nebula' },
  { name: 'Quasar', icon: '⚪', xp: 4300, hue: 46, sat: 72, extra: 'beams' },
  { name: 'Galaxy', icon: '🌀', xp: 5500, hue: 236, sat: 66, extra: 'spiral' },
  { name: 'Event Horizon', icon: '🕳️', xp: 7000, hue: 40, sat: 80, extra: 'horizon' },
  { name: 'Big Bang', icon: '💥', xp: 9000, hue: 330, sat: 85, extra: 'bang' },
]

export function tierAt(xp: number): number {
  let index = 0
  TIERS.forEach((tier, i) => {
    if (xp >= tier.xp) {
      index = i
    }
  })

  return index
}

export function tierOf(index: number): Tier {
  return TIERS[Math.max(0, Math.min(TIERS.length - 1, index))] ?? TIERS[0]!
}

/** Each session's human messages sent today, as epoch milliseconds. */
export type Activity = Record<string, readonly number[]>

/** `bonusXp`: what today's wins and badges earned on top of the messages. */
export function score(activity: Activity, now: number, bonusXp = 0): Snapshot {
  const perSession = Object.values(activity).filter(list => list.length > 0)
  const all = perSession.flat().sort((a, b) => a - b)
  const messages = all.length
  const sessions = perSession.length
  const deepSessions = perSession.filter(list => list.length >= 8).length
  const longest = perSession.reduce((most, list) => Math.max(most, list.length), 0)
  const recent = all.filter(t => now - t <= ROLL_WINDOW).length
  const activeSessions = perSession.filter(list => list.some(t => now - t <= ROLL_WINDOW)).length
  const lastAt = all.at(-1) ?? null

  // A combo: a message within five minutes of the one before, in any session.
  let combos = 0
  for (let i = 1; i < all.length; i += 1) {
    if (all[i]! - all[i - 1]! <= 5 * MINUTE) {
      combos += 1
    }
  }

  // The streak: back from the latest message while every gap stays under the cooling mark.
  let streakStart: number | null = null
  if (lastAt !== null && now - lastAt < COOLING_AFTER) {
    streakStart = lastAt
    for (let i = all.length - 2; i >= 0; i -= 1) {
      if (all[i + 1]! - all[i]! >= COOLING_AFTER) {
        break
      }
      streakStart = all[i]!
    }
  }

  const xp = messages * 10 + sessions * 25 + deepSessions * 60 + combos * 5 + bonusXp
  const tier = tierAt(xp)
  const idle = lastAt === null ? Infinity : now - lastAt

  let mood: Mood = 'active'
  if (idle >= COLD_AFTER) {
    mood = 'cold'
  } else if (idle >= COOLING_AFTER) {
    mood = 'cooling'
  } else if (recent >= 6 || (activeSessions >= 2 && recent >= 3)) {
    mood = 'roll'
  }

  // Gone cold, the look slips a level, and another each half hour after.
  const slipped = mood === 'cold' ? 1 + Math.floor(Math.min(idle - COLD_AFTER, 10 * COLD_AFTER) / COLD_AFTER) : 0
  const visualTier = Math.max(0, tier - slipped)

  // Heat: each message warms things up, fading with a fifteen minute half-life.
  const heat = Math.min(
    100,
    Math.round((all.reduce((sum, t) => sum + Math.pow(0.5, (now - t) / COOLING_AFTER), 0) / 6) * 100),
  )

  return {
    at: now,
    sessions,
    messages,
    deepSessions,
    activeSessions,
    recent,
    lastAt,
    streakStart,
    longest,
    xp,
    tier,
    visualTier,
    mood,
    heat,
  }
}

export const MOOD_LABEL: Record<Mood, string> = {
  roll: '⚡ On a roll',
  active: '▶ Flowing',
  cooling: '🌡 Cooling',
  cold: '🧊 Embers',
}

export function minutesAgo(snapshot: Snapshot): number | null {
  return snapshot.lastAt === null ? null : Math.floor((snapshot.at - snapshot.lastAt) / MINUTE)
}

export function progress(snapshot: Snapshot): { next: Tier | null; into: number; span: number } {
  const here = tierOf(snapshot.tier)
  const next = TIERS[snapshot.tier + 1] ?? null

  if (next === null) {
    return { next, into: 1, span: 1 }
  }

  return { next, into: snapshot.xp - here.xp, span: next.xp - here.xp }
}

export function bar(fraction: number, cells: number, filled = '█', empty = '░'): string {
  const full = Math.max(0, Math.min(cells, Math.round(fraction * cells)))

  return filled.repeat(full) + empty.repeat(cells - full)
}

/** Momentum's one line, in the status line: level, progress to the next, mood and today's wins. */
export function headline(snapshot: Snapshot, wins = 0): string {
  const tier = tierOf(snapshot.tier)
  const { next, into, span } = progress(snapshot)
  const ahead = next === null ? `${snapshot.xp} XP · max level` : `${bar(into / span, 10, '▰', '▱')} ${into}/${span} → ${next.name}`
  const idle = minutesAgo(snapshot)
  let mood = MOOD_LABEL[snapshot.mood]

  if (snapshot.mood === 'cooling' || snapshot.mood === 'cold') {
    mood += idle === null ? '' : ` ${idle}m idle`
  }

  return `${tier.icon} ${tier.name} ${ahead} · ${mood}${wins > 0 ? ` · 🏆 ${wins}` : ''}`
}

// Colors

function hex(h: number, s: number, l: number): string {
  const hue = ((h % 360) + 360) % 360
  const sat = Math.max(0, Math.min(100, s)) / 100
  const light = Math.max(0, Math.min(100, l)) / 100
  const a = sat * Math.min(light, 1 - light)
  const channel = (n: number) => {
    const k = (n + hue / 30) % 12
    const value = light - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))

    return Math.round(value * 255)
      .toString(16)
      .padStart(2, '0')
  }

  return `#${channel(0)}${channel(8)}${channel(4)}`
}

const SATURATION: Record<Mood, number> = { roll: 1.12, active: 1, cooling: 0.62, cold: 0.3 }

/** The inputs `makeColors` takes for a level in a mood. */
export function paletteInputs(visualTier: number, mood: Mood) {
  const { hue: h, sat, name } = tierOf(visualTier)
  const s = sat * SATURATION[mood]

  return {
    label: `Momentum · ${name}`,
    roles: {
      accent: hex(h, Math.min(95, s), mood === 'roll' ? 54 : 50),
      danger: '#d64545',
      success: '#3f9d5a',
      warning: '#d4930f',
      pro: hex(h + 150, 50, 56),
    },
    light: {
      gray: {
        anchors: {
          'surface-0': hex(h, s * 0.4, 91.5),
          'surface-1': hex(h, s * 0.4, 95),
          'surface-2': hex(h, s * 0.35, 98),
          'surface-3': hex(h, s * 0.35, 98),
          'text-primary': hex(h, 30, 11),
          'text-secondary': hex(h, 20, 27),
          'text-muted': hex(h, 14, 36),
        },
      },
    },
    dark: {
      gray: {
        anchors: {
          'surface-0': hex(h, s * 0.32, 7),
          'surface-1': hex(h, s * 0.3, 9.5),
          'surface-2': hex(h, s * 0.28, 12),
          'surface-3': hex(h, s * 0.26, 14),
          'text-primary': hex(h, 15, 94),
          'text-secondary': hex(h, 12, 80),
          'text-muted': hex(h, 10, 67),
        },
      },
    },
  }
}

// The scene: embers rising up the sides, a glow breathing at the foot.

/** A small seeded random, so one level and mood always draws the same scene. */
function seeded(seed: number): () => number {
  let state = seed >>> 0

  return () => {
    state = (state * 1664525 + 1013904223) >>> 0

    return state / 4294967296
  }
}

const PACE: Record<Mood, { rise: number; breathe: number; count: number; glow: number }> = {
  roll: { rise: 9, breathe: 4, count: 1.6, glow: 0.7 },
  active: { rise: 14, breathe: 7, count: 1, glow: 0.5 },
  cooling: { rise: 22, breathe: 10, count: 0.6, glow: 0.32 },
  cold: { rise: 34, breathe: 14, count: 0.35, glow: 0.18 },
}

export function sceneName(visualTier: number, mood: Mood): string {
  return `momentum-${visualTier}-${mood}`
}

export function parseScene(name: string): { visualTier: number; mood: Mood } | null {
  const match = /^momentum-(\d+)-(roll|active|cooling|cold)$/.exec(name)

  if (match === null) {
    return null
  }

  return { visualTier: Number(match[1]), mood: match[2] as Mood }
}

const RAINBOW = [0, 32, 52, 140, 190, 250, 300]

/** The shapes a level adds behind its embers, and the styles they move by. */
function extraParts(
  extra: Extra | undefined,
  h: number,
  s: number,
  mood: Mood,
  random: () => number,
): { defs: string; style: string; parts: string[] } {
  const glow = PACE[mood].glow
  const core = hex(h + 18, Math.min(95, s + 10), 78)
  const ember = hex(h, Math.min(95, s + 10), 62)
  const parts: string[] = []

  if (extra === undefined || mood === 'cold') {
    return { defs: '', style: '', parts }
  }

  if (extra === 'pulse' || extra === 'bang') {
    // Rings swelling out of the lower corners, one at a time.
    const colors = extra === 'bang' ? [hex(0, 85, 65), hex(52, 90, 62), hex(190, 85, 60)] : [core, ember]
    colors.forEach((color, i) => {
      const delay = (-(i * 6) / colors.length).toFixed(1)
      for (const cx of [0, 1600]) {
        parts.push(
          `<circle class="ring" cx="${cx}" cy="1000" r="260" fill="none" stroke="${color}" stroke-width="3" opacity="0.4" style="animation-delay:${delay}s"/>`,
        )
      }
    })

    if (extra === 'bang') {
      // Rays from each lower corner in every color.
      RAINBOW.forEach((hue, i) => {
        // A fan kept to the corner, clear of the words in the middle.
        const angle = (-12 - i * 11) * (Math.PI / 180)
        const length = 380 + random() * 180
        const dx = Math.cos(angle) * length
        const dy = Math.sin(angle) * length
        const color = hex(hue, 85, 62)
        parts.push(
          `<line class="g" x1="0" y1="1000" x2="${dx.toFixed(0)}" y2="${(1000 + dy).toFixed(0)}" stroke="${color}" stroke-width="2" opacity="${(glow * 0.9).toFixed(2)}" style="animation-delay:-${i}s"/>`,
          `<line class="g" x1="1600" y1="1000" x2="${(1600 - dx).toFixed(0)}" y2="${(1000 + dy).toFixed(0)}" stroke="${color}" stroke-width="2" opacity="${(glow * 0.9).toFixed(2)}" style="animation-delay:-${i + 0.5}s"/>`,
        )
      })
    }

    return {
      defs: '',
      style:
        '.ring{transform-box:fill-box;transform-origin:center;animation:ring 6s ease-out infinite}' +
        '@keyframes ring{from{transform:scale(0.3);opacity:0.6}to{transform:scale(2.6);opacity:0}}',
      parts,
    }
  }

  if (extra === 'nebula') {
    const pink = hex(h, Math.min(95, s), 62)
    const teal = hex(h + 170, Math.min(95, s), 52)
    const clouds: [number, number, number, number, string][] = [
      [160, 240, 420, 260, 'n1'],
      [1450, 300, 400, 250, 'n2'],
      [220, 720, 380, 240, 'n2'],
      [1420, 760, 420, 260, 'n1'],
    ]
    clouds.forEach(([cx, cy, rx, ry, id], i) => {
      parts.push(
        `<ellipse class="cloud" cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="url(#${id})" style="animation-delay:-${i * 7}s"/>`,
      )
    })

    return {
      defs:
        `<radialGradient id="n1"><stop offset="0" stop-color="${pink}" stop-opacity="${(glow * 0.9).toFixed(2)}"/><stop offset="1" stop-color="${pink}" stop-opacity="0"/></radialGradient>` +
        `<radialGradient id="n2"><stop offset="0" stop-color="${teal}" stop-opacity="${(glow * 0.8).toFixed(2)}"/><stop offset="1" stop-color="${teal}" stop-opacity="0"/></radialGradient>`,
      style:
        '.cloud{animation:drift 28s ease-in-out infinite alternate}' +
        '@keyframes drift{from{transform:translate(0,0)}to{transform:translate(70px,-45px)}}',
      parts,
    }
  }

  if (extra === 'beams') {
    // Light pouring up the left and right edges.
    for (const x of [70, 1530]) {
      parts.push(
        `<rect class="g" x="${x - 60}" y="0" width="120" height="1000" fill="url(#beam)" opacity="0.5"/>`,
        `<rect class="g" x="${x - 3}" y="0" width="6" height="1000" fill="url(#beam)" style="animation-delay:-3s"/>`,
      )
    }

    return {
      defs: `<linearGradient id="beam" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="${ember}" stop-opacity="${Math.min(1, glow * 1.6).toFixed(2)}"/><stop offset="0.6" stop-color="${ember}" stop-opacity="${glow.toFixed(2)}"/><stop offset="1" stop-color="${ember}" stop-opacity="0"/></linearGradient>`,
      style: '',
      parts,
    }
  }

  if (extra === 'spiral') {
    // Two slowly turning spiral galaxies, upper left and lower right.
    const arms: string[] = []
    for (let arm = 0; arm < 2; arm += 1) {
      for (let k = 0; k < 34; k += 1) {
        const angle = arm * Math.PI + k * 0.3
        const radius = 14 + k * 7
        const x = Math.cos(angle) * radius + (random() - 0.5) * 10
        const y = Math.sin(angle) * radius * 0.6 + (random() - 0.5) * 8
        const r = Math.max(1.4, 4.6 - k * 0.09).toFixed(1)
        arms.push(`<circle cx="${x.toFixed(0)}" cy="${y.toFixed(0)}" r="${r}" fill="${k % 3 === 0 ? core : ember}" opacity="0.75"/>`)
      }
    }
    const galaxy = arms.join('')
    parts.push(
      `<ellipse cx="210" cy="230" rx="170" ry="110" fill="url(#glow)"/>`,
      `<g transform="translate(210 230)"><g class="spin">${galaxy}</g></g>`,
      `<ellipse cx="1400" cy="780" rx="170" ry="110" fill="url(#glow)"/>`,
      `<g transform="translate(1400 780) scale(0.8)"><g class="spin" style="animation-duration:120s">${galaxy}</g></g>`,
    )

    return {
      defs: '',
      style: '.spin{animation:spin 90s linear infinite}@keyframes spin{to{transform:rotate(360deg)}}',
      parts,
    }
  }

  // The event horizon: a dark disk ringed with gold, upper right.
  const shadow = hex(h, 25, 5)
  parts.push(
    `<ellipse cx="1360" cy="260" rx="330" ry="160" fill="url(#glow)"/>`,
    `<g transform="translate(1360 260) rotate(-14)">`,
    `<ellipse class="orbit" cx="0" cy="0" rx="250" ry="62" fill="none" stroke="${ember}" stroke-width="7" stroke-dasharray="40 14" opacity="0.75"/>`,
    `<ellipse class="orbit" cx="0" cy="0" rx="190" ry="44" fill="none" stroke="${core}" stroke-width="3" stroke-dasharray="22 10" opacity="0.8" style="animation-duration:14s"/>`,
    `<circle cx="0" cy="0" r="104" fill="${shadow}"/>`,
    `<circle cx="0" cy="0" r="110" fill="none" stroke="${core}" stroke-width="3" opacity="0.85"/>`,
    `<path d="M-250 0 A250 62 0 0 0 250 0" fill="none" stroke="${ember}" stroke-width="7" stroke-dasharray="40 14" opacity="0.75"/>`,
    '</g>',
  )

  return {
    defs: '',
    style: '.orbit{animation:orbit 20s linear infinite}@keyframes orbit{to{stroke-dashoffset:-540}}',
    parts,
  }
}

export function sceneSvg(visualTier: number, mood: Mood): string {
  const { hue: h, sat, extra } = tierOf(visualTier)
  const s = sat * SATURATION[mood]
  const pace = PACE[mood]
  const random = seeded(visualTier * 31 + mood.length * 7 + 3)
  const ember = hex(h, Math.min(95, s + 10), 62)
  const core = hex(h + 18, Math.min(95, s + 10), 78)
  const glow = hex(h, Math.min(95, s), 52)
  const count = Math.round((10 + Math.min(visualTier, 8) * 4) * pace.count)
  const added = extraParts(extra, h, s, mood, random)
  const parts: string[] = [...added.parts]
  const isRainbow = extra === 'bang' && mood !== 'cold'

  for (let i = 0; i < count; i += 1) {
    const isLeft = i % 2 === 0
    const x = isLeft ? 20 + random() * 340 : 1240 + random() * 340
    const y = 760 + random() * 260
    const r = (1.5 + random() * 4.5).toFixed(1)
    const duration = (pace.rise * (0.7 + random() * 0.6)).toFixed(1)
    const delay = (-random() * pace.rise).toFixed(1)
    const tint = random() < 0.3 ? core : ember
    const fill = isRainbow ? hex(RAINBOW[i % RAINBOW.length]!, 85, 66) : tint
    parts.push(
      `<circle class="p" cx="${x.toFixed(0)}" cy="${y.toFixed(0)}" r="${r}" fill="${fill}" opacity="0.7" style="animation-duration:${duration}s;animation-delay:${delay}s"/>`,
    )
  }

  // The top levels get a sky: stars twinkling in the upper corners.
  if (visualTier >= 6 && mood !== 'cold') {
    for (let i = 0; i < 24; i += 1) {
      const isLeft = i % 2 === 0
      const x = isLeft ? 30 + random() * 380 : 1190 + random() * 380
      const y = 30 + random() * 260
      const duration = (5 + random() * 5).toFixed(1)
      const delay = (-random() * 8).toFixed(1)
      parts.push(
        `<circle class="t" cx="${x.toFixed(0)}" cy="${y.toFixed(0)}" r="${(1 + random() * 1.6).toFixed(1)}" fill="${core}" opacity="0.6" style="animation-duration:${duration}s;animation-delay:${delay}s"/>`,
      )
    }
  }

  const lightTop = hex(h, s * 0.45, 96)
  const lightFoot = hex(h, s * 0.55, 88)
  const darkTop = hex(h, s * 0.3, 5)
  const darkFoot = hex(h, s * 0.45, 11)
  // Gone cold, the scene holds still: a moving scene costs about half a CPU core while it shows, a still one nothing.
  const motion =
    mood === 'cold'
      ? []
      : [
          '.p{animation-name:rise;animation-timing-function:linear;animation-iteration-count:infinite}',
          '@keyframes rise{0%{transform:translateY(0);opacity:0}12%{opacity:0.85}100%{transform:translateY(-1100px);opacity:0}}',
          `.g{animation:breathe ${pace.breathe}s ease-in-out infinite alternate}`,
          '@keyframes breathe{from{opacity:0.6}to{opacity:1}}',
          '.t{animation-name:twinkle;animation-timing-function:ease-in-out;animation-iteration-count:infinite;animation-direction:alternate}',
          '@keyframes twinkle{from{opacity:0.15}to{opacity:0.8}}',
        ]

  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice">',
    '<defs>',
    `<radialGradient id="glow" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="${glow}" stop-opacity="${pace.glow}"/><stop offset="1" stop-color="${glow}" stop-opacity="0"/></radialGradient>`,
    '<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="top"/><stop offset="1" class="foot"/></linearGradient>',
    added.defs,
    '</defs>',
    '<style>',
    `.top{stop-color:${lightTop}}.foot{stop-color:${lightFoot}}`,
    `@media (prefers-color-scheme: dark){.top{stop-color:${darkTop}}.foot{stop-color:${darkFoot}}}`,
    ...motion,
    added.style,
    '</style>',
    '<rect width="1600" height="1000" fill="url(#sky)"/>',
    '<ellipse class="g" cx="0" cy="1000" rx="720" ry="560" fill="url(#glow)"/>',
    `<ellipse class="g" cx="1600" cy="1000" rx="720" ry="560" fill="url(#glow)" style="animation-delay:-${(pace.breathe / 2).toFixed(1)}s"/>`,
    ...parts,
    '</svg>',
  ].join('')
}

/** A sound worth playing: a level reached today, or going on a roll. */
export type Chime = { kind: 'level'; day: number; tier: number } | { kind: 'roll'; at: number }
/** The last chime of each kind any session played. */
export type Chimed = { level?: { day: number; tier: number }; rollAt?: number }

/** Going on a roll chimes at most this often. */
export const ROLL_CHIME_EVERY = 15 * MINUTE
/** The first cosmic level, which gets the grander chime. */
const COSMIC = TIERS.findIndex(tier => tier.extra !== undefined)

/** The record with this chime claimed, or null when it already played: each level once a day. */
export function claimChime(last: Chimed, chime: Chime): Chimed | null {
  if (chime.kind === 'level') {
    const played = last.level
    return played !== undefined && played.day === chime.day && played.tier >= chime.tier
      ? null
      : { ...last, level: { day: chime.day, tier: chime.tier } }
  }

  return last.rollAt !== undefined && chime.at - last.rollAt < ROLL_CHIME_EVERY ? null : { ...last, rollAt: chime.at }
}

export function chimeAsset(chime: Chime): string {
  if (chime.kind === 'roll') {
    return 'sounds/roll.wav'
  }

  return chime.tier >= COSMIC ? 'sounds/level-up-cosmic.wav' : 'sounds/level-up.wav'
}
