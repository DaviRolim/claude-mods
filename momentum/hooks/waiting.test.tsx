import { expect, mock, test } from 'claude-code/testing'

import type { Presence } from '../types'
import { ago, describe, liveOnly, rowsOf, waitingCount } from './presence'

const MINUTE = 60_000
const NOW = new Date(2026, 11, 11, 15, 0, 0).getTime()
const typed = { origin: { kind: 'composer' } as const, presentation: { isFullscreen: false, columns: 80 } }

const line = (over: Partial<Presence>): Presence => ({
  title: 't',
  folder: 'f',
  status: 'idle',
  since: NOW,
  seenAt: NOW,
  ...over,
})

test('the board drops closed sessions and puts the blocked ones first', () => {
  const board = {
    busy: line({ status: 'busy', since: NOW - 9 * MINUTE }),
    done: line({ status: 'idle', since: NOW - 20 * MINUTE }),
    asks: line({ status: 'waiting', waitingFor: 'permission prompt', since: NOW - 2 * MINUTE }),
    older: line({ status: 'waiting', since: NOW - 7 * MINUTE }),
    gone: line({ status: 'waiting', seenAt: NOW - 4 * MINUTE }),
  }
  const live = liveOnly(board, NOW)
  expect(Object.keys(live)).not.toContain('gone')
  expect(rowsOf(live).map(row => row.id)).toEqual(['older', 'asks', 'done', 'busy'])
  expect(waitingCount(live, 'asks')).toBe(1)

  expect(describe({ ...live.asks!, id: 'asks' }).text).toBe('asking permission')
  expect(describe({ ...live.older!, id: 'older' }).text).toBe('asked you something')
  expect(ago(30_000)).toBe('now')
  expect(ago(75 * MINUTE)).toBe('1h 15m')
})

test('a session says when it waits, and the pane and band show the others', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  // A store shared with other imagined sessions, which the test writes as them.
  const store = new Map<string, { value: unknown; version: number }>()
  on('store.get', (_, e) => {
    const held = store.get(e.key)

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

  // Two other sessions: one blocked on a permission prompt, one closed long ago.
  store.set('presence-v1', {
    value: {
      other: line({ title: 'Fix the API tests', folder: 'api', status: 'waiting', waitingFor: 'permission prompt', since: NOW - 3 * MINUTE }),
      closed: line({ title: 'Old one', status: 'waiting', seenAt: NOW - 30 * MINUTE }),
    },
    version: 1,
  })

  const tail =
    [
      JSON.stringify({ type: 'custom-title', customTitle: 'Build the waiting pane' }),
      JSON.stringify({ type: 'last-prompt', lastPrompt: 'build the waiting on you panel' }),
    ].join('\n') + '\n'
  on('session.id', () => ({ value: 'me' }))
  on('session.info', () => ({ value: { transcriptPath: '/Users/t/.claude/projects/p/me.jsonl' } as never }))
  on('fs.stat', () => ({ value: { kind: 'file' as const, size: tail.length, mtimeMs: NOW } as never }))
  on('fs.read', (_, e) => ({ value: tail.slice(e.offset ?? 0) }))
  on('fs.list', () => ({ value: [] }))
  on('command.register', () => ({ value: { command: 'momentum' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.state', (_, e) => ({ status: e.status }))
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('ui.open', () => ({ value: { isPlaced: true } as never }))

  await $.session.start({ cwd: '/Users/t/claude-mods', surface: 'desktop', isInteractive: false })
  await clock.advance(0)

  // This session is on the board under its own title; the closed one is swept off.
  const board = () => store.get('presence-v1')?.value as Record<string, Presence>
  expect(board().me).toMatchObject({ title: 'Build the waiting pane', folder: 'claude-mods', status: 'idle' })
  expect(board().me?.lastPrompt).toBe('build the waiting on you panel')
  expect(board().closed).toBeUndefined()

  // A permission prompt here goes on the board at once.
  await clock.advance(MINUTE)
  await $.session.state({ status: 'waiting', waitingFor: 'permission prompt' })
  expect(board().me).toMatchObject({ status: 'waiting', waitingFor: 'permission prompt', since: NOW + MINUTE })

  // A burst of changes, not awaited one by one, lands as the last of them.
  await Promise.all([
    $.session.state({ status: 'busy' }),
    $.session.state({ status: 'idle' }),
    $.session.state({ status: 'waiting', waitingFor: 'permission prompt' }),
  ])
  expect(board().me).toMatchObject({ status: 'waiting', waitingFor: 'permission prompt', since: NOW + MINUTE })

  const said = await $.command.run({ command: 'waiting', args: '', ...typed })
  expect('text' in said ? String(said.text) : '').toContain('Opened the waiting pane')

  const pane = await $.ui.mount({
    plugin: 'momentum',
    surface: 'desktop',
    component: 'Pane',
    requestId: 'waiting',
    props: {
      title: 'Waiting on you',
      isFocused: false,
      bodyColumns: 80,
      placement: 'dock',
      scroll: { offset: 0, bodyRows: 30 },
      view: {},
    },
  } as never)
  expect((await pane.find({ type: 'Text', text: /blocked on you/ }))?.text).toContain('2 sessions are blocked on you')
  // The longest wait first: the other session, waiting four minutes now.
  const texts = (await pane.findAll({ type: 'Text' })).map(node => node.text ?? '')
  const other = texts.findIndex(text => text.includes('Fix the API tests'))
  const me = texts.findIndex(text => text.includes('Build the waiting pane (this session)'))
  expect(other).toBeGreaterThan(-1)
  expect(me).toBeGreaterThan(other)
  expect(texts.some(text => text.includes('asking permission · 4m · api'))).toBe(true)
  await pane.unmount()

  // The band counts the other blocked session, not this one.
  const band = await $.ui.mount({
    plugin: 'momentum',
    surface: 'desktop',
    component: 'AbovePrompt',
    props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 120, scroll: { offset: 0, bodyRows: 10 }, view: {} },
  })
  expect((await band.find({ type: 'Text', text: /waiting/ }))?.text).toContain('🔴 1 waiting')
  await band.unmount()

  // Closing the session takes its line off.
  await $.session.end({ reason: 'other', sessionId: 'me' } as never)
  expect(board().me).toBeUndefined()
  expect(board().other).toBeDefined()
})
