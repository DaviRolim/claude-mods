import { expect, mock, test } from 'claude-code/testing'

import { addWins, emptyWins, isAhead, isTestRun, outcomeOf } from './wins'

const MINUTE = 60_000
const NOW = new Date(2026, 11, 11, 15, 0, 0).getTime()
const typed = { origin: { kind: 'composer' } as const, presentation: { isFullscreen: false, columns: 80 } }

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

test('test runs are told from commands that only mention tests', () => {
  expect(isTestRun('npm test')).toBe(true)
  expect(isTestRun('cd app && pnpm run test -- --run')).toBe(true)
  expect(isTestRun('python -m pytest -q tests/')).toBe(true)
  expect(isTestRun('"$HOME/Library/Application Support/Claude/claude" plugin test ./momentum')).toBe(true)
  expect(isTestRun('git commit -m "make pytest pass"')).toBe(false)
  expect(isTestRun("git commit -F - <<'EOF'\nFix go test flake\nEOF")).toBe(false)
  expect(isTestRun('pytest --collect-only')).toBe(false)
  expect(isTestRun('npx vitest --watch')).toBe(false)
  expect(isTestRun('cat jest.config.js')).toBe(false)
  expect(isTestRun('npm run test:unit -- --run')).toBe(true)
  expect(isTestRun('npm run testing')).toBe(false)
})

test('git wins come from the engine’s own reading of the command', () => {
  const git = (gitOperation: object) => ({ gitOperation })

  expect(outcomeOf('git commit -m x', git({ commit: { kind: 'committed' } }), false).wins).toEqual(['commit'])
  expect(outcomeOf('git commit --amend', git({ commit: { kind: 'amended' } }), false).wins).toEqual([])
  expect(
    outcomeOf('git commit -m x && git push', git({ commit: { kind: 'committed' }, push: { branch: 'main' } }), false).wins,
  ).toEqual(['commit', 'push'])
  expect(outcomeOf('gh pr create', git({ pr: { action: 'created' } }), false).wins).toEqual(['pr'])
  expect(outcomeOf('gh pr merge 3', git({ pr: { action: 'merged', changed: false } }), false).wins).toEqual([])
  expect(outcomeOf('npm test', {}, true)).toEqual({ wins: [], isRed: true })
  expect(outcomeOf('npm test', { backgroundTaskId: 'b1' }, false).wins).toEqual([])
})

test('a piped test run is judged by what the runner printed', () => {
  // `| tail` exits 0 whatever the tests did.
  expect(outcomeOf('npm test 2>&1 | tail -5', { stdout: ' 6 pass\n 1 fail\nRan 7 tests' }, false)).toEqual({ wins: [], isRed: true })
  expect(outcomeOf('pytest | tail -3', { stdout: '==== 1 failed, 4 passed in 0.2s ====' }, false).isRed).toBe(true)
  expect(outcomeOf('go test ./... | tail', { stdout: '--- FAIL: TestX (0.00s)\nFAIL' }, false).isRed).toBe(true)
  expect(outcomeOf('npx jest | tail', { stdout: 'Tests:       1 failed, 9 passed, 10 total' }, false).isRed).toBe(true)
  expect(outcomeOf('npx mocha | tail', { stdout: '  9 passing (20ms)\n  2 failing' }, false).isRed).toBe(true)
  expect(outcomeOf('cargo test | tail', { stdout: 'test result: FAILED. 3 passed; 1 failed' }, false).isRed).toBe(true)
  expect(outcomeOf('npm test | tail', { stdout: ' 7 pass\n 0 fail\n(pass) handles 2 failures in input' }, false)).toEqual({
    wins: ['green'],
    isRed: false,
  })
})

test('a draw never goes back to fewer wins than it already showed', () => {
  const one = addWins(emptyWins(0), ['commit'], NOW).wins
  const two = addWins(one, ['green'], NOW).wins
  const noXp = addWins(two, ['green'], NOW + MINUTE).wins

  expect(isAhead(two, one)).toBe(true)
  expect(isAhead(one, two)).toBe(false)
  expect(isAhead(noXp, two)).toBe(true)
  expect(isAhead(two, emptyWins(1))).toBe(false)
})

test('passing tests pay once per ten minutes, and badges once a day', () => {
  let wins = emptyWins(0)
  const first = addWins(wins, ['green'], NOW)
  wins = first.wins
  expect(first.gained).toEqual([{ win: 'green', xp: 15 }])

  const again = addWins(wins, ['green'], NOW + 2 * MINUTE)
  expect(again.gained).toEqual([{ win: 'green', xp: 0 }])
  expect(addWins(again.wins, ['green'], NOW + 11 * MINUTE).gained[0]?.xp).toBe(15)

  const commit = addWins(emptyWins(0), ['commit'], NOW)
  expect(commit.badges.map(b => b.id)).toEqual(['opening-move'])
  expect(commit.wins.xp).toBe(20 + 25)
  expect(addWins(commit.wins, ['commit'], NOW).badges).toEqual([])
})

test('a commit, a push and a fixed test run earn XP, toasts and badges', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  mock.store(on)
  mock.env(on, { HOME: '/Users/t' })
  const toasts: string[] = []

  on('command.register', () => ({ value: { command: 'momentum' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  on('ui.log', () => ({ value: undefined }))
  on('fs.list', () => ({ value: [] }))

  // The test stands for the shell: each command's record, and whether it failed.
  const records: Record<string, { record: object; isError: boolean }> = {
    'git commit -m "Add wins" && git push': {
      record: { gitOperation: { commit: { kind: 'committed', sha: 'abc' }, push: { branch: 'main' } } },
      isError: false,
    },
    'npm test': { record: {}, isError: true },
    'npm test -- --run': { record: {}, isError: false },
    ls: { record: {}, isError: false },
  }
  on('tool.call', { tool: 'Bash' }, (_, e) => {
    const { record, isError } = records[e.command] ?? { record: {}, isError: false }

    return { result: { stdout: '', stderr: '', interrupted: false, ...record }, isError } as never
  })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(0)

  await $.tool.call({ tool: 'Bash', command: 'ls' })
  expect(toasts).toEqual([])

  await $.tool.call({ tool: 'Bash', command: 'git commit -m "Add wins" && git push' })
  expect(toasts.at(-1)).toContain('✔ Commit +20 XP · ⬆ Push +30 XP')
  expect(toasts.at(-1)).toContain('🌅 Opening move')
  expect(toasts.at(-1)).toContain('🚀 Shipped')
  // 20 + 30 + two badges is 100 XP: Spark, said in the same toast.
  expect(toasts.at(-1)).toContain('Level up! You reached Spark')
  expect(toasts).toHaveLength(1)

  // Red, then green within the hour: a fix, worth more than a plain pass.
  await $.tool.call({ tool: 'Bash', command: 'npm test' })
  await clock.advance(3 * MINUTE)
  await $.tool.call({ tool: 'Bash', command: 'npm test -- --run' })
  expect(toasts.at(-1)).toContain('🩹 Tests green again +40 XP')
  expect(toasts.at(-1)).toContain('🩹 Bug squasher')

  // 20 + 30 + 40 + three badges: 165 XP, past Spark (60) and Kindling (150).
  expect(toasts.some(t => t.includes('Level up! You reached Kindling'))).toBe(true)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /🏆/ }))?.text).toContain('🏆 3')
  await ui.unmount()

  const shown = await $.command.run({ command: 'momentum', args: '', ...typed })
  const text = 'text' in shown ? String(shown.text) : ''
  expect(text).toContain('Wins today: 1 commit, 1 push, 0 PRs opened, 0 merged, 1 passing test run (+165 XP)')
  expect(text).toContain('Badges 3/10: 🌅 Opening move, 🚀 Shipped, 🩹 Bug squasher')
})
