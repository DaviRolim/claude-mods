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
type Cache = { v: 1; files: Record<string, FileCache>; sweptAt?: number }

const CACHE_KEY = 'transcripts-v1'
/** When a session last scanned for all of them, so the others read its result instead of scanning too. */
const LEASE_KEY = 'scan-lease-v1'
const CHUNK = 2 * 1024 * 1024
const SCAN_EVERY = 60_000
/** A scan this recent, by any session, is fresh enough to share. */
const SHARE_FOR = 50_000
/** Between full sweeps only folders that changed today or hold today's transcripts are listed. */
const SWEEP_EVERY = 10 * 60_000

const encoder = new TextEncoder()

/** Today's message times per transcript, from a cache any session wrote. */
function activityOf(files: Record<string, FileCache>, dayStart: number): Activity {
  const activity: Activity = {}
  for (const [path, file] of Object.entries(files)) {
    const ts = file.ts.filter(t => t >= dayStart)
    if (ts.length > 0 || file.mtime >= dayStart) {
      activity[path] = ts
    }
  }

  return activity
}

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
  let rescan: ((isForced?: boolean) => Promise<void>) | null = null

  on('session.start', async ($, e, next) => {
    /** The shared cache as it stands in the store, which other sessions write too. */
    async function loadCache(): Promise<Cache> {
      const stored = (await $.store.get(CACHE_KEY)) as Cache | undefined
      if (stored?.v === 1) {
        cache = stored
      }

      return cache ?? { v: 1, files: {} }
    }

    /**
     * Reads what each transcript touched today has gained since the last look. Unless forced,
     * a scan another session made in the last minute is shared rather than repeated.
     */
    async function collect(now: number, isForced: boolean): Promise<Activity> {
      const dayStart = startOfToday(now)

      let isShared = false
      try {
        if (isForced) {
          await $.store.set(LEASE_KEY, now)
        } else {
          const lease = await $.store.get(LEASE_KEY, { isVersioned: true })
          const at = typeof lease.value === 'number' ? lease.value : 0
          const isFresh = now - at < SHARE_FOR
          isShared = isFresh || !(await $.store.set(LEASE_KEY, now, { ifVersion: lease.version })).isSet
        }
      } catch {
        // The store's lock was busy: scan anyway.
      }

      if (isShared) {
        return activityOf((await loadCache()).files, dayStart)
      }

      const known = await loadCache()
      const home = (await $.env.get('CLAUDE_CONFIG_DIR')) ?? `${(await $.env.get('HOME')) ?? ''}/.claude`
      const root = `${home}/projects`
      const fresh: Record<string, FileCache> = {}
      const isSweep = known.sweptAt === undefined || known.sweptAt < dayStart || now - known.sweptAt >= SWEEP_EVERY
      let isChanged = isSweep

      // Folders holding a transcript touched today; a new transcript changes its folder's time.
      const hot = new Set<string>()
      for (const path of Object.keys(known.files)) {
        hot.add(path.slice(root.length + 1, path.lastIndexOf('/')))
      }

      let projects: { name: string; kind: string; mtimeMs: number }[] = []
      try {
        projects = await $.fs.list(root)
      } catch (error) {
        $.ui.log(`momentum: cannot list ${root}: ${String(error)}`)
        return {}
      }

      for (const project of projects) {
        if (project.kind !== 'dir' || (!isSweep && project.mtimeMs < dayStart && !hot.has(project.name))) {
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
        // Another session may have saved since this scan began: keep whichever copy of each
        // transcript read further, and write only if nobody saved in between.
        for (let attempt = 0; attempt < 3; attempt += 1) {
          const held = await $.store.get(CACHE_KEY, { isVersioned: true })
          const latest = (held.value as Cache | undefined)?.v === 1 ? (held.value as Cache) : undefined
          const files = { ...fresh }
          for (const [path, file] of Object.entries(latest?.files ?? {})) {
            const mine = files[path]
            if (file.mtime >= dayStart && (mine === undefined || file.off > mine.off)) {
              files[path] = file
            }
          }
          const sweptAt = Math.max(isSweep ? now : (known.sweptAt ?? 0), latest?.sweptAt ?? 0)
          cache = { v: 1, files, sweptAt }
          if ((await $.store.set(CACHE_KEY, cache, { ifVersion: held.version })).isSet) {
            break
          }
        }

        return activityOf(cache?.files ?? fresh, dayStart)
      }

      return activityOf(fresh, dayStart)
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

    async function scan(isForced = false): Promise<void> {
      if (isScanning) {
        return
      }
      isScanning = true
      try {
        const at = await $.clock.now()
        const now = score(await collect(at, isForced), at)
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
      void rescan?.(true)
    })

    return result
  })

  on('command.run', { command: 'momentum' }, async $ => {
    await update($, isHidden, () => false)
    await rescan?.(true)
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
