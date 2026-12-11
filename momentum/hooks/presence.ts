// The waiting-on-you board: each open session writes its own line to the store, and every
// session reads them all. The pure half, and the reads and writes, live here.

import type { EngineInterface } from 'claude-code'

import type { Presence } from '../types'

const MINUTE = 60_000

export const PRESENCE_KEY = 'presence-v1'
/** A session that hasn't sent a heartbeat for this long has closed, or crashed. */
export const GONE_AFTER = 3 * MINUTE

export type Board = Record<string, Presence>
export type Row = Presence & { id: string }

/** The board without sessions that stopped sending heartbeats. */
export function liveOnly(board: Board, now: number): Board {
  const live: Board = {}
  for (const [id, presence] of Object.entries(board)) {
    if (now - presence.seenAt < GONE_AFTER) {
      live[id] = presence
    }
  }

  return live
}

const RANK: Record<Presence['status'], number> = { waiting: 0, idle: 1, busy: 2 }

/** Waiting on you first, then the ones whose turn is yours, then the busy ones; longest wait first in each. */
export function rowsOf(board: Board): Row[] {
  return Object.entries(board)
    .map(([id, presence]) => ({ ...presence, id }))
    .sort((a, b) => RANK[a.status] - RANK[b.status] || a.since - b.since)
}

/** The other sessions blocked on a prompt, longest wait first; this one's prompt is already in front of you. */
export function blockedOthers(board: Board, me: string | null): Row[] {
  return rowsOf(board).filter(row => row.id !== me && row.status === 'waiting')
}

/** A title short enough for one line beside the others. */
export function clip(text: string, room = 48): string {
  return text.length > room ? `${text.slice(0, room - 1)}…` : text
}

/** The band's line: the longest-waiting blocked session by name, and how many more. */
export function alertLine(blocked: readonly Row[], at: number): string | null {
  const first = blocked[0]
  if (first === undefined) {
    return null
  }
  const more = blocked.length > 1 ? ` (+${blocked.length - 1} more, /waiting)` : ''

  return `🔴 ${clip(first.title)} · ${describe(first).text} · ${ago(at - first.since)}${more}`
}

/** What /waiting prints: every open session, blocked ones first. */
export function boardText(board: Board, me: string | null, at: number): string {
  const rows = rowsOf(board)
  const blocked = rows.filter(row => row.status === 'waiting' && row.id !== me).length
  const lines = rows.map(row => {
    const { icon, text } = describe(row)
    const prompt = row.lastPrompt === undefined ? '' : `\n   “${row.lastPrompt}”`

    return `${icon} ${clip(row.title, 60)}${row.id === me ? ' (this session)' : ''}\n   ${text} · ${ago(at - row.since)}${prompt}`
  })
  const head = blocked === 0 ? 'No other session is waiting on you.' : `${blocked} other ${blocked === 1 ? 'session is' : 'sessions are'} waiting on you.`

  return [head, '', ...lines].join('\n')
}

export function ago(ms: number): string {
  const minutes = Math.floor(ms / MINUTE)
  if (minutes < 1) {
    return 'now'
  }
  if (minutes < 60) {
    return `${minutes}m`
  }

  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}

export function describe(row: Row): { icon: string; text: string } {
  if (row.status === 'waiting') {
    const what = row.waitingFor ?? 'input needed'
    return { icon: '🔴', text: what === 'permission prompt' ? 'asking permission' : what === 'input needed' ? 'asked you something' : what }
  }
  if (row.status === 'idle') {
    return { icon: '🟡', text: 'done, your turn' }
  }

  return { icon: '▶', text: 'working' }
}

function lastField(text: string, field: string): string | undefined {
  const pattern = new RegExp(`"${field}":"((?:\\\\.|[^"\\\\])*)"`, 'g')
  let found: string | undefined
  for (const match of text.matchAll(pattern)) {
    found = match[1]
  }
  if (found === undefined) {
    return undefined
  }
  try {
    return JSON.parse(`"${found}"`) as string
  } catch {
    return undefined
  }
}

/** How far back in its transcript a session looks for its own title and last prompt. */
const TAIL = 128 * 1024

/** A session's title and last prompt, from the end of its transcript, where both are written each turn. */
export async function readLabels($: EngineInterface, transcript: string): Promise<{ title?: string; lastPrompt?: string }> {
  if (transcript === '') {
    return {}
  }
  try {
    const { size } = await $.fs.stat(transcript)
    const offset = Math.max(0, size - TAIL)
    const text = await $.fs.read(transcript, { offset, length: size - offset })
    const prompt = lastField(text, 'lastPrompt')?.replace(/\s+/g, ' ').trim()

    return {
      title: lastField(text, 'customTitle') ?? lastField(text, 'agentName'),
      lastPrompt: prompt === undefined || prompt === '' ? undefined : prompt.length > 80 ? `${prompt.slice(0, 79)}…` : prompt,
    }
  } catch {
    return {}
  }
}

export async function loadBoard($: EngineInterface, now: number): Promise<Board> {
  const stored = (await $.store.get(PRESENCE_KEY)) as Board | undefined

  return liveOnly(stored ?? {}, now)
}

/**
 * Writes this session's lines: a Presence sets one, null removes it. Closed sessions are swept
 * out on the way. Null when the store stayed busy.
 */
export async function publish($: EngineInterface, changes: Record<string, Presence | null>, now: number): Promise<Board | null> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const held = await $.store.get(PRESENCE_KEY, { isVersioned: true })
    const board = liveOnly((held.value as Board | undefined) ?? {}, now)
    for (const [id, presence] of Object.entries(changes)) {
      if (presence === null) {
        delete board[id]
      } else {
        board[id] = presence
      }
    }
    if ((await $.store.set(PRESENCE_KEY, board, { ifVersion: held.version })).isSet) {
      return board
    }
  }

  return null
}
