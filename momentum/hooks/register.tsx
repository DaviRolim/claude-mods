import { atom, read, update } from 'claude-code'
import type { Register, ThemeColors } from 'claude-code'

import type { Mood, Snapshot } from '../types'
import { makeColors } from './make-colors.js'
import {
  bar,
  headline,
  minutesAgo,
  MOOD_LABEL,
  paletteInputs,
  parseScene,
  progress,
  sceneName,
  sceneSvg,
  score,
  tierOf,
  TIERS,
} from './momentum'
import type { Activity } from './momentum'

const snapshot = atom({ plugin: 'momentum', key: 'snapshot' } as const, null, { shape: 'snap-1' })
const isHidden = atom({ plugin: 'momentum', key: 'isHidden' } as const, false)

/** What the last scan learned about each transcript, kept across sessions. */
type FileCache = { off: number; mtime: number; ts: number[] }
type Cache = { v: 1; files: Record<string, FileCache> }

const CACHE_KEY = 'transcripts-v1'
const CHUNK = 2 * 1024 * 1024
const SCAN_EVERY = 60_000

const encoder = new TextEncoder()

function startOfToday(now: number): number {
  const day = new Date(now)
  day.setHours(0, 0, 0, 0)

  return day.getTime()
}

/** A human message's time, or null for anything else in a transcript. */
function humanMessageTime(line: string): number | null {
  if (!line.includes('"type":"user"')) {
    return null
  }
  const hasOrigin = line.includes('"origin":')

  // Newer transcripts tag what a person typed; older ones are judged by shape.
  if (hasOrigin ? !line.includes('"kind":"human"') : line.includes('"tool_result"')) {
    return null
  }

  try {
    const row = JSON.parse(line) as {
      type?: string
      isMeta?: boolean
      isSidechain?: boolean
      timestamp?: string
      origin?: { kind?: string }
      message?: { content?: unknown }
    }

    if (row.type !== 'user' || row.isMeta === true || row.isSidechain === true) {
      return null
    }
    if (!hasOrigin) {
      const content = row.message?.content
      const text = typeof content === 'string' ? content : ''

      if (typeof content !== 'string' || text.startsWith('<')) {
        return null
      }
    } else if (row.origin?.kind !== 'human') {
      return null
    }
    const at = Date.parse(row.timestamp ?? '')

    return Number.isFinite(at) ? at : null
  } catch {
    return null
  }
}

const colorCache = new Map<string, ThemeColors>()

function colorsFor(visualTier: number, mood: Mood): ThemeColors {
  const key = sceneName(visualTier, mood)
  let colors = colorCache.get(key)

  if (colors === undefined) {
    colors = makeColors(paletteInputs(visualTier, mood)).theme
    colorCache.set(key, colors)
  }

  return colors
}

const sceneCache = new Map<string, string>()

function sceneFor(name: string): string | null {
  const parsed = parseScene(name)

  if (parsed === null) {
    return null
  }
  let svg = sceneCache.get(name)

  if (svg === undefined) {
    svg = sceneSvg(parsed.visualTier, parsed.mood)
    sceneCache.set(name, svg)
  }

  return svg
}

const MILESTONES = [10, 25, 50, 100, 150, 200, 300]

export const register: Register = on => {
  let cache: Cache | null = null
  let isScanning = false
  let applied = ''
  let lastReason = ''
  let previous: Snapshot | null = null
  let rescan: (() => Promise<void>) | null = null

  on('session.start', async ($, e, next) => {
    async function loadCache(): Promise<Cache> {
      if (cache !== null) {
        return cache
      }
      const stored = (await $.store.get(CACHE_KEY)) as Cache | undefined
      cache = stored?.v === 1 ? stored : { v: 1, files: {} }

      return cache
    }

    /** Reads what each transcript touched today has gained since the last look. */
    async function collect(now: number): Promise<Activity> {
      const known = await loadCache()
      const dayStart = startOfToday(now)
      const home = (await $.env.get('CLAUDE_CONFIG_DIR')) ?? `${(await $.env.get('HOME')) ?? ''}/.claude`
      const root = `${home}/projects`
      const fresh: Record<string, FileCache> = {}
      let isChanged = false

      let projects: { name: string; kind: string }[] = []
      try {
        projects = await $.fs.list(root)
      } catch (error) {
        $.ui.log(`momentum: cannot list ${root}: ${String(error)}`)
        return {}
      }

      for (const project of projects) {
        if (project.kind !== 'dir') {
          continue
        }
        let entries: { name: string; kind: string; size: number; mtimeMs: number }[] = []
        try {
          entries = await $.fs.list(`${root}/${project.name}`)
        } catch {
          continue
        }

        for (const entry of entries) {
          if (entry.kind !== 'file' || !entry.name.endsWith('.jsonl') || entry.mtimeMs < dayStart) {
            continue
          }
          const path = `${root}/${project.name}/${entry.name}`
          const seen = known.files[path]
          let off = seen !== undefined && seen.off <= entry.size ? seen.off : 0
          const ts = (off === 0 ? [] : (seen?.ts ?? [])).filter(t => t >= dayStart)

          if (seen === undefined || seen.mtime !== entry.mtimeMs || off < entry.size) {
            isChanged = true
            while (off < entry.size) {
              const length = Math.min(CHUNK, entry.size - off)
              let text = ''
              try {
                text = await $.fs.read(path, { offset: off, length })
              } catch {
                break
              }
              const end = text.lastIndexOf('\n')

              if (end === -1) {
                // One line longer than a chunk: step past it rather than stall.
                if (length < CHUNK) {
                  break
                }
                off += length
                continue
              }
              for (const line of text.slice(0, end).split('\n')) {
                const at = humanMessageTime(line)

                if (at !== null && at >= dayStart) {
                  ts.push(at)
                }
              }
              off += encoder.encode(text.slice(0, end + 1)).length
            }
          }
          fresh[path] = { off, mtime: entry.mtimeMs, ts }
        }
      }

      if (isChanged || Object.keys(fresh).length !== Object.keys(known.files).length) {
        cache = { v: 1, files: fresh }
        await $.store.set(CACHE_KEY, cache)
      }

      const activity: Activity = {}
      for (const [path, file] of Object.entries(fresh)) {
        activity[path] = file.ts
      }

      return activity
    }

    function celebrate(now: Snapshot, was: Snapshot): void {
      const tier = tierOf(now.tier)

      if (now.tier > was.tier) {
        const { next: ahead } = progress(now)
        $.ui.toast(
          `${tier.icon} Level up! You reached ${tier.name}.${ahead === null ? " Top of the sky." : ` Next: ${ahead.name} at ${ahead.xp} XP.`}`,
          { timeoutMs: 9000 },
        )

        return
      }

      for (const mark of MILESTONES) {
        if (was.messages < mark && now.messages >= mark) {
          $.ui.toast(`💬 ${mark} messages today. Keep it going!`, { timeoutMs: 6000 })

          return
        }
      }

      if (now.mood === was.mood) {
        return
      }
      if (now.mood === 'roll') {
        $.ui.toast(
          now.activeSessions >= 2
            ? `⚡ On a roll! ${now.activeSessions} sessions humming at once.`
            : `⚡ On a roll! ${now.recent} messages in the last 20 minutes.`,
          { timeoutMs: 6000 },
        )
      } else if (now.mood === 'cooling' && (was.mood === 'active' || was.mood === 'roll')) {
        $.ui.toast(`🌡 Your ${tier.name} is cooling. Send a message to keep it lit.`, { timeoutMs: 8000 })
      } else if (now.mood === 'cold' && was.mood === 'cooling') {
        $.ui.toast(
          `🧊 Gone cold: the theme slipped to ${tierOf(now.visualTier).name}. One message relights ${tier.name}.`,
          { timeoutMs: 8000 },
        )
      } else if ((was.mood === 'cold' || was.mood === 'cooling') && now.mood === "active") {
        $.ui.toast(`${tier.icon} Relit! Back to ${tier.name}.`, { timeoutMs: 6000 })
      }
    }

    async function applyLook(now: Snapshot): Promise<void> {
      const name = sceneName(now.visualTier, now.mood)

      if (name === applied) {
        return
      }
      applied = name
      try {
        const set = await $.theme.set({
          colors: colorsFor(now.visualTier, now.mood),
          backdrop: { scene: name, glass: { blur: 20, opacity: 0.72 } },
        })

        if (!set.isDrawn) {
          // Not drawn (another mod holds the look, or no client draws it): try again at the next scan, logging each reason once.
          applied = ''
          if (set.reason !== lastReason) {
            lastReason = set.reason
            $.ui.log(`momentum: theme not drawn (${set.reason})`)
          }
        } else {
          lastReason = ''
        }
      } catch (error) {
        applied = ''
        $.ui.log(`momentum: ${String(error)}`)
      }
    }

    async function scan(): Promise<void> {
      if (isScanning) {
        return
      }
      isScanning = true
      try {
        const at = await $.clock.now()
        const now = score(await collect(at), at)
        await update($, snapshot, () => now)
        $.ui.status(headline(now))
        await applyLook(now)

        if (previous !== null) {
          celebrate(now, previous)
        }
        previous = now
      } finally {
        isScanning = false
      }
    }

    rescan = scan
    await $.command.register({
      name: 'momentum',
      description: "Show today's momentum: level, XP, streak and sessions",
    })

    // Draw the last known look at once, then catch up with the transcripts.
    const last = await read($, snapshot)
    if (last !== null) {
      await applyLook(last)
    }
    void scan()
    $.clock.every(SCAN_EVERY, () => {
      void rescan?.()
    })

    return next(e)
  })

  on('prompt.submit', async ($, e, next) => {
    const result = await next(e)
    // The transcript gets the message a moment later.
    $.clock.after(4000, () => {
      void rescan?.()
    })

    return result
  })

  on('command.run', { command: 'momentum' }, async $ => {
    await update($, isHidden, () => false)
    await rescan?.()
    const now = await read($, snapshot)

    if (now === null) {
      return { text: 'No activity read yet.' }
    }
    const tier = tierOf(now.tier)
    const { next, into, span } = progress(now)
    const idle = minutesAgo(now)
    const streak = now.streakStart === null ? 0 : Math.round((now.at - now.streakStart) / 60_000)
    const lines = [
      `${tier.icon} ${tier.name} (level ${now.tier + 1} of ${TIERS.length}): ${now.xp} XP`,
      next === null ? 'Top level reached.' : `${bar(into / span, 20)} ${into}/${span} to ${next.icon} ${next.name}`,
      `${MOOD_LABEL[now.mood]}${idle === null ? '' : `, last message ${idle}m ago`}, heat ${now.heat}%`,
      `Today: ${now.messages} messages across ${now.sessions} sessions (${now.deepSessions} deep, longest ${now.longest} messages)`,
      streak > 0 ? `Current streak: ${streak} minutes` : 'No streak running. Send a message to start one.',
      'XP: 10 a message, 25 a session, 60 a deep session (8+ messages), 5 a combo (messages under 5 minutes apart).',
      'Idle 15 minutes and the colors cool; 30 and the theme slips a level each half hour until you are back.',
    ]

    return { text: lines.join('\n') }
  })

  on('ui.render', { component: 'Backdrop' }, ($, e, next) => {
    if (e.surface !== 'desktop' && e.surface !== 'mobile') {
      return next(e)
    }
    const svg = sceneFor(e.props.scene)

    if (svg === null) {
      return next(e)
    }
    const { Svg } = $.ui.resolve(e)

    return <Svg source={svg} alt="Embers rising from a warm glow" />
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const now = await read($, snapshot)

    if (e.props.hasSurvey || now === null || (await read($, isHidden))) {
      return next(e)
    }
    const { Box, Button, Text } = $.ui.resolve(e)
    const tier = tierOf(now.tier)
    const accent = paletteInputs(now.visualTier, now.mood).roles.accent
    const { next: ahead, into, span } = progress(now)
    const idle = minutesAgo(now)
    const mood =
      now.mood === 'cooling' || now.mood === 'cold'
        ? `${MOOD_LABEL[now.mood]} ${idle ?? 0}m`
        : MOOD_LABEL[now.mood]

    return (
      <Box flexDirection="row" gap={1}>
        <Text color={accent} bold>
          {tier.icon} {tier.name}
        </Text>
        <Text color={accent}>
          {bar(into / span, 12)}
        </Text>
        <Text dimColor>
          {ahead === null ? `${now.xp} XP · max level` : `${into}/${span} XP → ${ahead.name}`}
        </Text>
        <Text color={now.mood === 'roll' ? accent : undefined} dimColor={now.mood !== 'roll'}>
          {mood}
        </Text>
        <Text dimColor>
          · 💬 {now.messages} · {now.sessions} sessions
        </Text>
        <Button key="hide" label="Hide" onPress={() => update($, isHidden, () => true)} />
      </Box>
    )
  })
}
