// The pure half of the momentum theme: scoring, levels, colors and the scene.
// Nothing here calls the engine, so it runs the same in a test.

import type { Mood, Snapshot } from '../types'

const MINUTE = 60_000

/** How long without a message before the theme starts cooling, then goes cold. */
export const COOLING_AFTER = 15 * MINUTE
export const COLD_AFTER = 30 * MINUTE
/** The window that decides whether you're on a roll. */
const ROLL_WINDOW = 20 * MINUTE

export type Tier = { name: string; icon: string; xp: number; hue: number; sat: number }

export const TIERS: readonly Tier[] = [
  { name: 'Pilot Light', icon: '🕯️', xp: 0, hue: 215, sat: 18 },
  { name: 'Spark', icon: '✨', xp: 60, hue: 188, sat: 62 },
  { name: 'Kindling', icon: '🌱', xp: 150, hue: 152, sat: 52 },
  { name: 'Flame', icon: '🔥', xp: 300, hue: 38, sat: 88 },
  { name: 'Blaze', icon: '☄️', xp: 500, hue: 20, sat: 86 },
  { name: 'Inferno', icon: '🌋', xp: 800, hue: 352, sat: 72 },
  { name: 'Starfire', icon: '💫', xp: 1200, hue: 300, sat: 58 },
  { name: 'Supernova', icon: '🌟', xp: 1800, hue: 262, sat: 72 },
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

export function score(activity: Activity, now: number): Snapshot {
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

  const xp = messages * 10 + sessions * 25 + deepSessions * 60 + combos * 5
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

export function bar(fraction: number, cells: number): string {
  const full = Math.max(0, Math.min(cells, Math.round(fraction * cells)))

  return '█'.repeat(full) + '░'.repeat(cells - full)
}

/** One line for the status bar. */
export function headline(snapshot: Snapshot): string {
  const tier = tierOf(snapshot.tier)
  const { next, into, span } = progress(snapshot)
  const ahead = next === null ? 'max level' : `${span - into} XP to ${next.name}`
  const idle = minutesAgo(snapshot)
  let mood = MOOD_LABEL[snapshot.mood]

  if (snapshot.mood === 'cooling' || snapshot.mood === 'cold') {
    mood += idle === null ? '' : ` ${idle}m idle`
  }

  return `${tier.icon} ${tier.name} · ${snapshot.xp} XP (${ahead}) · ${mood}`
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

export function sceneSvg(visualTier: number, mood: Mood): string {
  const { hue: h, sat } = tierOf(visualTier)
  const s = sat * SATURATION[mood]
  const pace = PACE[mood]
  const random = seeded(visualTier * 31 + mood.length * 7 + 3)
  const ember = hex(h, Math.min(95, s + 10), 62)
  const core = hex(h + 18, Math.min(95, s + 10), 78)
  const glow = hex(h, Math.min(95, s), 52)
  const count = Math.round((10 + visualTier * 4) * pace.count)
  const parts: string[] = []

  for (let i = 0; i < count; i += 1) {
    const isLeft = i % 2 === 0
    const x = isLeft ? 20 + random() * 340 : 1240 + random() * 340
    const y = 760 + random() * 260
    const r = (1.5 + random() * 4.5).toFixed(1)
    const duration = (pace.rise * (0.7 + random() * 0.6)).toFixed(1)
    const delay = (-random() * pace.rise).toFixed(1)
    const fill = random() < 0.3 ? core : ember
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

  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice">',
    '<defs>',
    `<radialGradient id="glow" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="${glow}" stop-opacity="${pace.glow}"/><stop offset="1" stop-color="${glow}" stop-opacity="0"/></radialGradient>`,
    '<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="top"/><stop offset="1" class="foot"/></linearGradient>',
    '</defs>',
    '<style>',
    `.top{stop-color:${lightTop}}.foot{stop-color:${lightFoot}}`,
    `@media (prefers-color-scheme: dark){.top{stop-color:${darkTop}}.foot{stop-color:${darkFoot}}}`,
    '.p{animation-name:rise;animation-timing-function:linear;animation-iteration-count:infinite}',
    '@keyframes rise{0%{transform:translateY(0);opacity:0}12%{opacity:0.85}100%{transform:translateY(-1100px);opacity:0}}',
    `.g{animation:breathe ${pace.breathe}s ease-in-out infinite alternate}`,
    '@keyframes breathe{from{opacity:0.6}to{opacity:1}}',
    '.t{animation-name:twinkle;animation-timing-function:ease-in-out;animation-iteration-count:infinite;animation-direction:alternate}',
    '@keyframes twinkle{from{opacity:0.15}to{opacity:0.8}}',
    '</style>',
    '<rect width="1600" height="1000" fill="url(#sky)"/>',
    '<ellipse class="g" cx="0" cy="1000" rx="720" ry="560" fill="url(#glow)"/>',
    `<ellipse class="g" cx="1600" cy="1000" rx="720" ry="560" fill="url(#glow)" style="animation-delay:-${(pace.breathe / 2).toFixed(1)}s"/>`,
    ...parts,
    '</svg>',
  ].join('')
}
