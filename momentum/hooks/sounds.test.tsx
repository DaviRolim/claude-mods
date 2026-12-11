import { expect, mock, test } from 'claude-code/testing'

import { chimeAsset, claimChime, ROLL_CHIME_EVERY } from './momentum'

const MINUTE = 60_000
const NOW = new Date(2026, 11, 11, 15, 0, 0).getTime()
const DAY = new Date(2026, 11, 11).getTime()
const typed = { origin: { kind: 'composer' } as const, presentation: { isFullscreen: false, columns: 80 } }

test('each level chimes once a day, and a roll at most every fifteen minutes', () => {
  const level = { kind: 'level', day: DAY, tier: 3 } as const
  const claimed = claimChime({}, level)
  expect(claimed).toEqual({ level: { day: DAY, tier: 3 } })
  expect(claimChime(claimed!, level)).toBeNull()
  expect(claimChime(claimed!, { ...level, tier: 2 })).toBeNull()
  expect(claimChime(claimed!, { ...level, tier: 4 })).not.toBeNull()
  expect(claimChime(claimed!, { ...level, day: DAY + 24 * 60 * MINUTE, tier: 1 })).not.toBeNull()

  const rolled = claimChime(claimed!, { kind: 'roll', at: NOW })
  expect(rolled).toEqual({ level: { day: DAY, tier: 3 }, rollAt: NOW })
  expect(claimChime(rolled!, { kind: 'roll', at: NOW + 5 * MINUTE })).toBeNull()
  expect(claimChime(rolled!, { kind: 'roll', at: NOW + ROLL_CHIME_EVERY })).not.toBeNull()

  expect(chimeAsset({ kind: 'roll', at: NOW })).toBe('sounds/roll.wav')
  expect(chimeAsset(level)).toBe('sounds/level-up.wav')
  expect(chimeAsset({ ...level, tier: 8 })).toBe('sounds/level-up-cosmic.wav')
})

test('a level-up plays its chime once, skips one another session played, and stays quiet when muted', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  // A store shared with an imagined second session, which the test writes as that session.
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

  const played: string[] = []
  on('audio.play', (_, e) => {
    played.push(e.clip.asset ?? '')
    return { value: undefined }
  })
  on('command.register', () => ({ value: { command: 'momentum' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('fs.list', () => ({ value: [] }))

  const git: Record<string, object> = {
    'git commit -m a && git push': { commit: { kind: 'committed' }, push: { branch: 'main' } },
    'gh pr create': { pr: { action: 'created' } },
    'gh pr merge 1': { pr: { action: 'merged' } },
  }
  on('tool.call', { tool: 'Bash' }, (_, e) => {
    const gitOperation = git[e.command]

    return { result: { stdout: '', stderr: '', interrupted: false, gitOperation }, isError: false } as never
  })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(0)

  // 100 XP: Spark, and its chime.
  await $.tool.call({ tool: 'Bash', command: 'git commit -m a && git push' })
  expect(played).toEqual(['sounds/level-up.wav'])

  // Another session reached Kindling first and played it; this one stays quiet.
  store.set('chime-v1', { value: { level: { day: DAY, tier: 2 } }, version: 50 })
  await $.tool.call({ tool: 'Bash', command: 'gh pr create' })
  expect(played).toHaveLength(1)

  const wrong = await $.command.run({ command: 'momentum', args: 'sound loud', ...typed })
  expect('text' in wrong ? String(wrong.text) : '').toContain('Usage: /momentum sound on')

  // Muted: Flame comes without a sound.
  const said = await $.command.run({ command: 'momentum', args: 'sound off', ...typed })
  expect('text' in said ? String(said.text) : '').toContain('off in every session')
  await $.tool.call({ tool: 'Bash', command: 'gh pr merge 1' })
  expect(played).toHaveLength(1)
  const shown = await $.command.run({ command: 'momentum', args: '', ...typed })
  expect('text' in shown ? String(shown.text) : '').toContain('Flame')
})
