import { expect, mock, test } from 'claude-code/testing'

import type { Presence } from '../types'
import { ago, alertLine, blockedOthers, describe, liveOnly, rowsOf } from './presence'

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
  expect(blockedOthers(live, 'asks').map(row => row.id)).toEqual(['older'])
  expect(alertLine(blockedOthers(live, null), NOW)).toBe('🔴 t · asked you something · 7m (+1 more, /waiting)')
  expect(alertLine([], NOW)).toBeNull()

  expect(describe({ ...live.asks!, id: 'asks' }).text).toBe('asking permission')
  expect(describe({ ...live.older!, id: 'older' }).text).toBe('asked you something')
  expect(ago(30_000)).toBe('now')
  expect(ago(75 * MINUTE)).toBe('1h 15m')
})

test('a session says when it waits, and the band, a toast and /waiting tell the others', async ($, on) => {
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
  const toasts: string[] = []
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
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

  // The band names the other blocked session, not this one, on a row of its own.
  const mountBand = () =>
    $.ui.mount({
      plugin: 'momentum',
      surface: 'desktop',
      component: 'AbovePrompt',
      props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 120, scroll: { offset: 0, bodyRows: 10 }, view: {} },
    })
  await clock.advance(15_000)
  let band = await mountBand()
  expect((await band.find({ type: 'Text', text: /🔴/ }))?.text).toBe('🔴 Fix the API tests · asking permission · 4m')
  await band.unmount()
  // It was blocked before this session looked: no toast for it.
  expect(toasts.filter(text => text.startsWith('🔴'))).toEqual([])

  // A third session gets blocked: one toast, and the band counts it.
  const held = store.get('presence-v1')!
  store.set('presence-v1', {
    value: { ...(held.value as object), third: line({ title: 'Docs cleanup', status: 'waiting', waitingFor: 'input needed', since: NOW + MINUTE, seenAt: NOW + MINUTE }) },
    version: held.version + 1,
  })
  await clock.advance(15_000)
  expect(toasts.filter(text => text.startsWith('🔴'))).toEqual(['🔴 Docs cleanup: asked you something. It\'s waiting on you.'])
  band = await mountBand()
  expect((await band.find({ type: 'Text', text: /🔴/ }))?.text).toContain('(+1 more, /waiting)')
  await band.unmount()

  // /waiting lists every session, blocked ones first.
  const said = await $.command.run({ command: 'waiting', args: '', ...typed })
  const text = 'text' in said ? String(said.text) : ''
  expect(text).toContain('2 other sessions are waiting on you.')
  expect(text.indexOf('Fix the API tests')).toBeLessThan(text.indexOf('Build the waiting pane (this session)'))
  expect(text).toContain('“build the waiting on you panel”')

  // Closing the session takes its line off.
  await $.session.end({ reason: 'other', sessionId: 'me' } as never)
  expect(board().me).toBeUndefined()
  expect(board().other).toBeDefined()
})
