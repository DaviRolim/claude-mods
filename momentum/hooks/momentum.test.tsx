import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { sceneSvg } from './momentum'

const MINUTE = 60_000
const NOW = new Date(2026, 11, 11, 15, 0, 0).getTime()
const ROOT = '/Users/t/.claude/projects'

function human(minutesBefore: number): string {
  const timestamp = new Date(NOW - minutesBefore * MINUTE).toISOString()

  return JSON.stringify({ type: 'user', origin: { kind: 'human' }, timestamp, message: { content: 'hi' } })
}

function toolResult(minutesBefore: number): string {
  const timestamp = new Date(NOW - minutesBefore * MINUTE).toISOString()

  return JSON.stringify({ type: 'user', timestamp, message: { content: [{ type: 'tool_result' }] } })
}

// Two sessions today: seven messages close together, so a roll at Kindling.
const FILES: Record<string, string> = {
  'a.jsonl': [human(10), toolResult(9), human(8), human(6), human(4)].join('\n') + '\n',
  'b.jsonl': [human(7), human(3), toolResult(2), human(1)].join('\n') + '\n',
}

const typed = { origin: { kind: 'composer' } as const, presentation: { isFullscreen: false, columns: 80 } }

/** What /momentum says about today: its messages and sessions line. */
async function today($: Engine): Promise<string> {
  const said = await $.command.run({ command: 'momentum', args: '', ...typed })
  const text = 'text' in said ? String(said.text) : ''

  return text.split('\n').find(line => line.startsWith('Today:')) ?? text
}

const BAND = {
  plugin: 'momentum',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 10,
    bodyColumns: 120,
    scroll: { offset: 0, bodyRows: 10 },
    view: {},
  },
} as const

test('the status line follows activity, then cools when idle, and the band stays empty', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  mock.store(on)
  mock.env(on, { HOME: '/Users/t' })

  on('command.register', () => ({ value: { command: 'momentum' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  const statuses: string[] = []
  on('ui.status', (_, e) => {
    statuses.push(e.text ?? '')
    return { value: undefined }
  })
  on('ui.toast', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('fs.list', (_, e) => {
    if (e.path === ROOT) {
      return { value: [{ name: 'p', kind: 'dir' as const, size: 0, mtimeMs: 0, isLink: false }] }
    }

    return {
      value: Object.entries(FILES).map(([name, text]) => ({
        name,
        kind: 'file' as const,
        isLink: false,
        size: text.length,
        mtimeMs: NOW - MINUTE,
      })),
    }
  })
  on('fs.read', (_, e) => {
    const text = FILES[e.path.split('/').at(-1) ?? ''] ?? ''
    const offset = e.offset ?? 0

    return { value: text.slice(offset, offset + (e.length ?? text.length)) }
  })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(0)

  expect(statuses.at(-1)).toBe('🌱 Kindling ▱▱▱▱▱▱▱▱▱▱ 0/150 → Flame · ⚡ On a roll')
  expect(await today($)).toContain('Today: 7 messages across 2 sessions')

  // Nothing is blocked on you, so the band above the prompt draws nothing of momentum's.
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect(await ui.find({ type: 'Text', text: /Kindling|🔴/ })).toBeUndefined()
    await ui.unmount()
  }

  // Thirty-one quiet minutes: cold, and the look slips a level.
  await clock.advance(31 * MINUTE)
  expect(statuses.at(-1)).toBe('🌱 Kindling ▱▱▱▱▱▱▱▱▱▱ 0/150 → Flame · 🧊 Embers 32m idle')
})

test('a cold scene holds still, a warm one moves', () => {
  expect(sceneSvg(2, 'cold')).not.toContain('@keyframes')
  expect(sceneSvg(2, 'cooling')).toContain('@keyframes')
  expect(sceneSvg(13, 'roll')).toContain('@keyframes')
})

test('between sweeps only busy folders are listed, and a fresh scan is shared', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  // A store shared with an imagined second session, which the test writes as that session.
  const store = new Map<string, { value: unknown; version: number }>()
  // Set to have that other session save its own scan between this one's read and write.
  let interfere = false
  on('store.get', (_, e) => {
    const held = store.get(e.key)
    if (interfere && e.isVersioned && e.key === 'transcripts-v1' && held !== undefined) {
      interfere = false
      const theirs = JSON.parse(JSON.stringify(held.value)) as { files: Record<string, unknown> }
      theirs.files[`${ROOT}/q/c.jsonl`] = { off: 50, mtime: NOW, ts: [NOW - 30_000] }
      store.set(e.key, { value: theirs, version: held.version + 1 })
    }

    return e.isVersioned ? { value: held?.value as never, version: held?.version ?? 0 } : { value: held?.value as never }
  })
  on('store.set', (_, e) => {
    const version = store.get(e.key)?.version ?? 0
    if (e.ifVersion !== undefined && e.ifVersion !== version) {
      return { value: { isSet: false, version } as never }
    }
    store.set(e.key, { value: JSON.parse(JSON.stringify(e.value)), version: version + 1 })

    return { value: { isSet: true, version: version + 1 } as never }
  })
  mock.env(on, { HOME: '/Users/t' })

  on('command.register', () => ({ value: { command: 'momentum' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  const listed: string[] = []
  on('fs.list', (_, e) => {
    listed.push(e.path.slice(ROOT.length))
    if (e.path === ROOT) {
      return {
        value: [
          { name: 'p', kind: 'dir' as const, size: 0, mtimeMs: NOW - 60 * MINUTE, isLink: false },
          { name: 'old', kind: 'dir' as const, size: 0, mtimeMs: 0, isLink: false },
        ],
      }
    }
    if (e.path.endsWith('/old')) {
      return { value: [] }
    }

    return {
      value: Object.entries(FILES).map(([name, text]) => ({ name, kind: 'file' as const, isLink: false, size: text.length, mtimeMs: NOW - MINUTE })),
    }
  })
  on('fs.read', (_, e) => {
    const text = FILES[e.path.split('/').at(-1) ?? ''] ?? ''
    const offset = e.offset ?? 0

    return { value: text.slice(offset, offset + (e.length ?? text.length)) }
  })

  // The first scan sweeps every folder.
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(0)
  expect(listed).toEqual(['', '/p', '/old'])

  // A minute on: the old folder, untouched today and holding nothing from today, is skipped.
  listed.length = 0
  await clock.advance(MINUTE)
  expect(listed).toEqual(['', '/p'])

  // Another session has just scanned: this one reads its result and lists nothing.
  listed.length = 0
  store.set('scan-lease-v1', { value: NOW + 2 * MINUTE, version: 99 })
  await clock.advance(MINUTE)
  expect(listed).toEqual([])

  // Ten minutes after the first, a full sweep again, saved while another session saves too:
  // its transcript is kept beside this one's.
  listed.length = 0
  interfere = true
  await clock.advance(8 * MINUTE)
  expect(listed).toContain('/old')
  expect(interfere).toBe(false)
  expect(await today($)).toContain('Today: 8 messages across 3 sessions')
})
