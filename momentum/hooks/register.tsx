import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, ThemeColors } from 'claude-code'

import type { BoardView, Mood, Presence, Snapshot, Wins } from '../types'
import { makeColors } from './make-colors.js'
import {
  bar,
  chimeAsset,
  claimChime,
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
import type { Activity, Chime, Chimed } from './momentum'
import { ago, describe, loadBoard, publish, readLabels, rowsOf, waitingCount } from './presence'
import type { Board } from './presence'
import { addWins, emptyWins, FIX_WITHIN, isAhead, outcomeOf, winCount, winLines, winsOfDay, winToast } from './wins'
import type { Added, BashRecord, Win } from './wins'

const snapshot = atom({ plugin: 'momentum', key: 'snapshot' } as const, null, { shape: 'snap-1' })
const isHidden = atom({ plugin: 'momentum', key: 'isHidden' } as const, false)
const winsToday = atom({ plugin: 'momentum', key: 'wins' } as const, null as Wins | null)
const board = atom({ plugin: 'momentum', key: 'board' } as const, null as BoardView | null)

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
/** Today's wins, shared by every session. */
const WINS_KEY = 'wins-v1'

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

/** Today's wins as the store holds them. */
async function loadWins($: EngineInterface, now: number): Promise<Wins> {
  const day = startOfToday(now)

  return winsOfDay(await $.store.get(WINS_KEY), day) ?? emptyWins(day)
}

/** Adds wins to today's record, merging with any other session's save. Null when the store stayed busy. */
async function saveWins($: EngineInterface, list: readonly Win[], now: number): Promise<Added | null> {
  const day = startOfToday(now)

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const held = await $.store.get(WINS_KEY, { isVersioned: true })
    const added = addWins(winsOfDay(held.value, day) ?? emptyWins(day), list, now)
    if ((await $.store.set(WINS_KEY, added.wins, { ifVersion: held.version })).isSet) {
      return added
    }
  }

  return null
}

/** Set to true when someone turns chimes off, for every session. */
const SOUND_OFF_KEY = 'sound-off-v1'
/** The last chime of each kind any session played, so one session plays it, not all of them. */
const CHIME_KEY = 'chime-v1'

/**
 * Plays a chime unless sound is off or another session already played it. Only the claim is
 * awaited: the clip plays on while the caller goes on.
 */
/** Whether chimes are muted; a store that can't answer counts as not muted. */
async function isMuted($: EngineInterface): Promise<boolean> {
  try {
    return (await $.store.get(SOUND_OFF_KEY)) === true
  } catch {
    return false
  }
}

async function ring($: EngineInterface, chime: Chime): Promise<void> {
  try {
    if (await isMuted($)) {
      return
    }
    const held = await $.store.get(CHIME_KEY, { isVersioned: true })
    const claimed = claimChime((held.value ?? {}) as Chimed, chime)
    // Already played, or lost to another session that just wrote: that one plays it.
    if (claimed === null || !(await $.store.set(CHIME_KEY, claimed, { ifVersion: held.version })).isSet) {
      return
    }
    $.audio.play({ asset: chimeAsset(chime) }, { gain: 0.8 }).catch((error: unknown) => {
      $.ui.log(`momentum: chime not played: ${String(error)}`, { to: 'debug' })
    })
  } catch (error) {
    $.ui.log(`momentum: chime not played: ${String(error)}`, { to: 'debug' })
  }
}

type Toast = { text: string; timeoutMs: number; chime?: Chime }

const MILESTONES = [10, 25, 50, 100, 150, 200, 300]

const WAITING_PANE = 'waiting'
/** How often each session re-reads the board, and says it is alive. */
const BOARD_EVERY = 15_000
const HEARTBEAT_EVERY = 60_000

/** This session's line on the board, its id and transcript, and what the board last showed. */
let mine: Presence | null = null
let myId: string | null = null
let transcript = ''
let boardShown = ''

/** Shows the board, redrawing only when it changed or a minute went by (for its "3m" times). */
async function showBoard($: EngineInterface, sessions: Board, at: number): Promise<void> {
  const shown = `${Math.floor(at / 60_000)}:${myId}:${JSON.stringify(sessions)}`
  if (shown === boardShown) {
    return
  }
  boardShown = shown
  await update($, board, () => ({ sessions, me: myId, at }))
}

/** A `since` the next write fills in with its own time. */
const SINCE_NOW = -1

/** This session's board writes, one after another, so an older state never lands after a newer one. */
let writes: Promise<void> = Promise.resolve()

/**
 * Writes this session's line as it stands when the write runs. With `withLabels` (the minute's
 * heartbeat) it first reads the title and last prompt again, and follows a /clear to its new id.
 */
function sendLine($: EngineInterface, withLabels: boolean): Promise<void> {
  const run = async () => {
    if (mine === null) {
      return
    }
    try {
      const changes: Record<string, Presence | null> = {}
      if (withLabels) {
        const id = await $.session.id()
        if (myId !== null && myId !== id) {
          changes[myId] = null
          transcript = (await $.session.info()).transcriptPath
        }
        myId = id
        const labels = await readLabels($, transcript)
        if (mine !== null) {
          mine = { ...mine, title: labels.title ?? mine.title, lastPrompt: labels.lastPrompt ?? mine.lastPrompt }
        }
      }
      const at = await $.clock.now()
      if (mine === null || myId === null) {
        return
      }
      mine = { ...mine, since: mine.since === SINCE_NOW ? at : mine.since, seenAt: at }
      changes[myId] = mine
      const written = await publish($, changes, at)
      if (written !== null) {
        await showBoard($, written, at)
      }
    } catch (error) {
      $.ui.log(`momentum: the waiting board was not updated: ${String(error)}`, { to: 'debug' })
    }
  }
  writes = writes.then(run, run)

  return writes
}

export const register: Register = on => {
  let cache: Cache | null = null
  let isScanning = false
  let lastActivity: Activity | null = null
  let applied = ''
  let lastReason = ''
  let previous: Snapshot | null = null
  let rescan: ((isForced?: boolean) => Promise<void>) | null = null
  /** Redraws from the last scan with new wins, without scanning again. */
  let rewin: ((wins: Wins, lead: Toast | null) => Promise<void>) | null = null
  /** When a test run in this session last failed, so the next pass counts as a fix. */
  let redAt: number | null = null
  /** The fullest record of today's wins this session has drawn, so a scan that read the store before a save can't draw less. */
  let newest: Wins | null = null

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

    /** What changed since the last look worth a toast, if anything. */
    function celebration(now: Snapshot, was: Snapshot): Toast | null {
      const tier = tierOf(now.tier)

      if (now.tier > was.tier) {
        const { next: ahead } = progress(now)

        return {
          text: `${tier.icon} Level up! You reached ${tier.name}.${ahead === null ? ' Top of the sky.' : ` Next: ${ahead.name} at ${ahead.xp} XP.`}`,
          timeoutMs: 9000,
          chime: { kind: 'level', day: startOfToday(now.at), tier: now.tier },
        }
      }

      for (const mark of MILESTONES) {
        if (was.messages < mark && now.messages >= mark) {
          return { text: `💬 ${mark} messages today. Keep it going!`, timeoutMs: 6000 }
        }
      }

      if (now.mood === was.mood) {
        return null
      }
      if (now.mood === 'roll') {
        return {
          text:
            now.activeSessions >= 2
              ? `⚡ On a roll! ${now.activeSessions} sessions humming at once.`
              : `⚡ On a roll! ${now.recent} messages in the last 20 minutes.`,
          timeoutMs: 6000,
          chime: { kind: 'roll', at: now.at },
        }
      }
      if (now.mood === 'cooling' && (was.mood === 'active' || was.mood === 'roll')) {
        return { text: `🌡 Your ${tier.name} is cooling. Send a message to keep it lit.`, timeoutMs: 8000 }
      }
      if (now.mood === 'cold' && was.mood === 'cooling') {
        return {
          text: `🧊 Gone cold: the theme slipped to ${tierOf(now.visualTier).name}. One message relights ${tier.name}.`,
          timeoutMs: 8000,
        }
      }
      if ((was.mood === 'cold' || was.mood === 'cooling') && now.mood === 'active') {
        return { text: `${tier.icon} Relit! Back to ${tier.name}.`, timeoutMs: 6000 }
      }

      return null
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

    /** Draws a new snapshot; `lead` is a win's toast, said together with any level up it brought. */
    async function show(activity: Activity, at: number, stored: Wins, lead: Toast | null = null): Promise<void> {
      const wins = newest !== null && isAhead(newest, stored) ? newest : stored
      newest = wins
      const now = score(activity, at, wins.xp)
      const was = previous
      previous = now
      await update($, snapshot, () => now)
      await update($, winsToday, () => wins)
      $.ui.status(headline(now))
      await applyLook(now)

      const said = was === null ? null : celebration(now, was)
      const toast =
        lead === null || said === null
          ? (lead ?? said)
          : { text: `${lead.text} · ${said.text}`, timeoutMs: Math.max(lead.timeoutMs, said.timeoutMs) }
      if (toast !== null) {
        $.ui.toast(toast.text, { timeoutMs: toast.timeoutMs })
      }
      if (said?.chime !== undefined) {
        await ring($, said.chime)
      }
    }

    async function scan(isForced = false): Promise<void> {
      if (isScanning) {
        return
      }
      isScanning = true
      try {
        const at = await $.clock.now()
        lastActivity = await collect(at, isForced)
        await show(lastActivity, at, await loadWins($, at))
      } finally {
        isScanning = false
      }
    }

    rescan = scan
    rewin = async (wins, lead) => {
      if (lastActivity !== null) {
        await show(lastActivity, await $.clock.now(), wins, lead)
      } else if (lead !== null) {
        $.ui.toast(lead.text, { timeoutMs: lead.timeoutMs })
      }
    }
    await $.command.register({
      name: 'momentum',
      description: "Show today's momentum: level, XP, streak and sessions",
      argumentHint: '[sound on|off]',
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

    // The waiting board: say this session is here, then keep saying so and keep reading the others.
    await $.command.register({ name: 'waiting', description: 'Show which Claude sessions are waiting on you' })
    try {
      const at = await $.clock.now()
      const folder = e.cwd.split('/').filter(Boolean).at(-1) ?? '/'
      myId = await $.session.id()
      transcript = (await $.session.info()).transcriptPath
      mine = { title: folder, folder, status: 'idle', since: at, seenAt: at }
      await sendLine($, true)
    } catch (error) {
      $.ui.log(`momentum: the waiting board is off in this session: ${String(error)}`, { to: 'debug' })
    }
    $.clock.every(HEARTBEAT_EVERY, () => {
      void sendLine($, true)
    })
    $.clock.every(BOARD_EVERY, async () => {
      try {
        const at = await $.clock.now()
        await showBoard($, await loadBoard($, at), at)
      } catch {
        // The store was busy: the next read catches up.
      }
    })

    return next(e)
  })

  // Busy, waiting on a prompt, or idle: each change goes on the board at once.
  on('session.state', async ($, e, next) => {
    // Taken at once, so the write that follows, whenever it runs, carries the newest state.
    if (mine !== null && (e.status !== mine.status || e.waitingFor !== mine.waitingFor)) {
      // `since` is stamped by the write, which runs right after: nothing awaited before this line.
      mine = { ...mine, status: e.status, waitingFor: e.waitingFor, since: SINCE_NOW }
      await sendLine($, false)
    }

    return next(e)
  })

  on('session.end', async ($, e, next) => {
    if (mine !== null) {
      try {
        await publish($, { [e.sessionId]: null }, await $.clock.now())
      } catch {
        // Its line ages off the board in three minutes anyway.
      }
      // A /clear goes on in this process under a new id, which the next heartbeat writes.
      if (e.reason !== 'clear') {
        mine = null
      }
    }

    return next(e)
  })

  on('command.run', { command: 'waiting' }, async $ => {
    const { isPlaced } = await $.ui.open({ id: WAITING_PANE, title: 'Waiting on you' })

    return { text: isPlaced ? 'Opened the waiting pane.' : 'The waiting pane is open, but nothing here draws panes.' }
  })

  on('ui.render', { component: 'Pane', requestId: WAITING_PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const view = await read($, board)
    const rows = rowsOf(view?.sessions ?? {})
    const at = view?.at ?? 0
    const blocked = rows.filter(row => row.status === 'waiting').length

    if (e.props.placement === 'widget') {
      return <Text bold={blocked > 0}>{blocked > 0 ? `🔴 ${blocked} waiting on you` : '✓ nothing waiting'}</Text>
    }

    return (
      <Box flexDirection="column" gap={1}>
        <Text dimColor>
          {blocked === 0 ? 'Nothing is blocked on you.' : `${blocked} ${blocked === 1 ? 'session is' : 'sessions are'} blocked on you.`}{' '}
          Updated every 15 seconds.
        </Text>
        {rows.map(row => {
          const { icon, text } = describe(row)
          const isMe = row.id === view?.me

          return (
            <Box key={row.id} flexDirection="column">
              <Text bold={row.status === 'waiting'} dimColor={row.status === 'busy'}>
                {icon} {row.title}
                {isMe ? ' (this session)' : ''}
              </Text>
              <Text dimColor>
                {'   '}
                {text} · {ago(at - row.since)} · {row.folder}
              </Text>
              {row.lastPrompt === undefined ? null : (
                <Text dimColor>
                  {'   '}“{row.lastPrompt}”
                </Text>
              )}
            </Box>
          )
        })}
      </Box>
    )
  })

  on('prompt.submit', async ($, e, next) => {
    const result = await next(e)
    // The transcript gets the message a moment later.
    $.clock.after(4000, () => {
      void rescan?.(true)
    })

    return result
  })

  // Wins: commits, pushes, PRs and passing tests, read from each finished Bash call.
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const ran = await next(e)

    if (ran.deny !== undefined) {
      return ran
    }
    try {
      const at = await $.clock.now()
      const { wins, isRed } = outcomeOf(e.command, ran.result as BashRecord | undefined, ran.isError === true)

      if (isRed) {
        redAt = at
      } else if (wins.includes('green') && redAt !== null) {
        if (at - redAt <= FIX_WITHIN) {
          wins.push('fix')
        }
        redAt = null
      }
      if (wins.length > 0) {
        const added = await saveWins($, wins, at)

        if (added !== null) {
          const text = winToast(added)
          await rewin?.(added.wins, text === null ? null : { text, timeoutMs: added.badges.length > 0 ? 9000 : 5000 })
        }
      }
    } catch (error) {
      $.ui.log(`momentum: could not count a win: ${String(error)}`, { to: 'debug' })
    }

    return ran
  })

  on('command.run', { command: 'momentum' }, async ($, e) => {
    const args = e.args.trim()
    if (/^sound\b/i.test(args)) {
      const choice = /^sound(?:\s+(on|off))?$/i.exec(args)
      if (choice === null) {
        return { text: 'Usage: /momentum sound on, /momentum sound off, or /momentum sound to see which.' }
      }
      if (choice[1] !== undefined) {
        await $.store.set(SOUND_OFF_KEY, choice[1].toLowerCase() === 'off')
      }
      const isOff = await isMuted($)

      return {
        text: isOff
          ? '🔇 Momentum chimes are off in every session. /momentum sound on brings them back.'
          : '🔔 Momentum chimes are on: a level-up and going on a roll each play a short sound, in one session only. /momentum sound off mutes them.',
      }
    }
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
    const wins = await read($, winsToday)
    const lines = [
      `${tier.icon} ${tier.name} (level ${now.tier + 1} of ${TIERS.length}): ${now.xp} XP`,
      next === null ? 'Top level reached.' : `${bar(into / span, 20)} ${into}/${span} to ${next.icon} ${next.name}`,
      `${MOOD_LABEL[now.mood]}${idle === null ? '' : `, last message ${idle}m ago`}, heat ${now.heat}%`,
      `Today: ${now.messages} messages across ${now.sessions} sessions (${now.deepSessions} deep, longest ${now.longest} messages)`,
      streak > 0 ? `Current streak: ${streak} minutes` : 'No streak running. Send a message to start one.',
      ...winLines(wins ?? emptyWins(0)),
      'XP: 10 a message, 25 a session, 60 a deep session (8+ messages), 5 a combo (messages under 5 minutes apart).',
      'Wins: 20 a commit, 30 a push, 60 a PR opened, 80 a PR merged, 15 for passing tests (once per 10 minutes), 40 when failing tests pass again, 25 a badge.',
      (await isMuted($))
        ? 'Chimes: off (/momentum sound on)'
        : 'Chimes: on for level-ups and rolls (/momentum sound off)',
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
    const wins = await read($, winsToday)
    const view = await read($, board)
    const blocked = view === null ? 0 : waitingCount(view.sessions, view.me)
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
        {wins !== null && winCount(wins) > 0 ? (
          <Text color={accent}>
            · 🏆 {winCount(wins)}
          </Text>
        ) : null}
        {blocked > 0 ? (
          <Text color={accent} bold>
            · 🔴 {blocked} waiting (/waiting)
          </Text>
        ) : null}
        <Button key="hide" label="Hide" onPress={() => update($, isHidden, () => true)} />
      </Box>
    )
  })
}
