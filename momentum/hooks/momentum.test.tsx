import { expect, mock, test } from 'claude-code/testing'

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

test('the band and look follow activity, then cool when idle', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  mock.store(on)
  mock.env(on, { HOME: '/Users/t' })

  on('command.register', () => ({ value: { command: 'momentum' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.status', () => ({ value: undefined }))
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

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect((await ui.find({ type: 'Text', text: /Kindling/ }))?.text).toContain('Kindling')
    expect(await ui.find({ type: 'Text', text: /On a roll/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /0\/150 XP → Flame/ })).toBeDefined()
    expect((await ui.find({ type: 'Text', text: /sessions/ }))?.text).toContain('7 · 2 sessions')
    await ui.unmount()
  }

  // Thirty-one quiet minutes: cold, and the look slips a level.
  await clock.advance(31 * MINUTE)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /Embers/ }))?.text).toContain('Embers 32m')
  expect(await ui.find({ type: 'Text', text: /Kindling/ })).toBeDefined()
  await ui.unmount()
})
