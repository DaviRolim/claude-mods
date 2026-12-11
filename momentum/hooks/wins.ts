// Achievements: wins spotted in the commands Claude runs, and the badges they earn today.
// Pure, like momentum.ts: nothing here calls the engine.

import type { Wins } from '../types'

const MINUTE = 60_000

export type Win = 'commit' | 'push' | 'pr' | 'merge' | 'green' | 'fix'

/** What one finished Bash call earned, and whether it was a test run that failed. */
export type Outcome = { wins: Win[]; isRed: boolean }

/** The part of the Bash tool's record this reads; the engine classifies git and gh itself. */
export type BashRecord = {
  stdout?: string
  stderr?: string
  backgroundTaskId?: string
  interrupted?: boolean
  gitOperation?: {
    commit?: { kind: 'committed' | 'amended' | 'cherry-picked' }
    push?: { branch: string }
    pr?: { action: string; changed?: boolean }
  }
}

export const WIN_XP: Record<Win, number> = { commit: 20, push: 30, pr: 60, merge: 80, green: 15, fix: 40 }
export const BADGE_XP = 25
/** Passing test runs earn XP at most this often, so a loop of reruns doesn't farm it. */
export const GREEN_EVERY = 10 * MINUTE
/** A failing run this recent, then a passing one, is a fix. */
export const FIX_WITHIN = 60 * MINUTE

export const WIN_LABEL: Record<Win, string> = {
  commit: '✔ Commit',
  push: '⬆ Push',
  pr: '📬 PR opened',
  merge: '🎉 PR merged',
  green: '🟢 Tests pass',
  fix: '🩹 Tests green again',
}

export type Badge = { id: string; icon: string; name: string; hint: string; isEarned: (wins: Wins) => boolean }

export const BADGES: readonly Badge[] = [
  { id: 'opening-move', icon: '🌅', name: 'Opening move', hint: 'a first commit', isEarned: w => w.commits >= 1 },
  { id: 'steady-hands', icon: '🧱', name: 'Steady hands', hint: '5 commits', isEarned: w => w.commits >= 5 },
  { id: 'commit-machine', icon: '⚙️', name: 'Commit machine', hint: '15 commits', isEarned: w => w.commits >= 15 },
  { id: 'shipped', icon: '🚀', name: 'Shipped', hint: 'a push', isEarned: w => w.pushes >= 1 },
  { id: 'open-door', icon: '🚪', name: 'Open door', hint: 'open a PR', isEarned: w => w.prs >= 1 },
  { id: 'merged', icon: '🎉', name: 'Merged', hint: 'merge a PR', isEarned: w => w.merges >= 1 },
  {
    id: 'full-loop',
    icon: '🔁',
    name: 'Full loop',
    hint: 'commit, push and open a PR',
    isEarned: w => w.commits >= 1 && w.pushes >= 1 && w.prs >= 1,
  },
  { id: 'all-green', icon: '🟢', name: 'All green', hint: '5 passing test runs', isEarned: w => w.greens >= 5 },
  { id: 'bug-squasher', icon: '🩹', name: 'Bug squasher', hint: 'tests pass after failing', isEarned: w => w.fixes >= 1 },
  { id: 'exterminator', icon: '🐞', name: 'Exterminator', hint: 'turn tests green 5 times', isEarned: w => w.fixes >= 5 },
]

const TEST_RUN = new RegExp(
  '(?:^|[\\s;&|(])(?:' +
    [
      '(?:npm|pnpm|yarn|bun)\\s+(?:run\\s+)?test(?::[\\w:-]+)?',
      '(?:npx\\s+)?(?:vitest|jest|mocha|ava)\\b',
      'pytest\\b',
      'python3?\\s+-m\\s+(?:pytest|unittest)\\b',
      'go\\s+test\\b',
      'cargo\\s+(?:test|nextest)\\b',
      '(?:mix|swift|dotnet|deno)\\s+test\\b',
      'rspec\\b',
      'phpunit\\b',
      '(?:\\./)?gradlew?\\s+test\\b',
      'mvn\\s+test\\b',
      'make\\s+test\\b',
      'claude\\s+plugin\\s+test\\b',
      'xcodebuild\\b[^;&|]*\\stest\\b',
    ].join('|') +
    ')(?=$|[\\s;&|)])',
)
const NOT_A_RUN = /\s--(?:help|version|collect-only|list\w*|watch)\b/
/**
 * A runner's own summary of a failure. A piped run (`npm test | tail`) exits with the last
 * command's status, so the output is read too. Only whole summary lines count, never a
 * passing test's name: bun's " 1 fail", mocha's "2 failing", jest's "Tests: 1 failed",
 * pytest's "=== 1 failed, 4 passed ===", "FAIL src/…", go's "--- FAIL", TAP's "not ok",
 * bun's "(fail) name" and cargo's "test result: FAILED".
 */
const FAILED =
  /^\s*(?:[1-9]\d*\s+(?:fail|failing)\s*$|Tests?:?\s+[1-9]\d*\s+failed\b|=+\s.*\b[1-9]\d*\s+failed\b|FAIL(?:ED)?\b|--- FAIL\b|not ok\b|\(fail\))|test result: FAILED/m
/** Runners print their summary last, so only the end of a long output is read. */
const TAIL = 20_000

export function hasFailed(output: string): boolean {
  return FAILED.test(output.slice(-TAIL))
}

/**
 * The command with quoted text and heredocs taken out, so a commit message that mentions
 * pytest is not a test run. A quoted path keeps its last part: "$HOME/…/claude" is claude.
 */
function bare(command: string): string {
  const keepTail = (text: string) => (/\/[\w.-]+$/.test(text) ? text.slice(text.lastIndexOf('/') + 1) : '')

  return command
    .replace(/<<-?\s*['"]?(\w+)['"]?[\s\S]*?\n\s*\1\b/g, '')
    .replace(/"((?:\\.|[^"\\])*)"/g, (_, text: string) => keepTail(text))
    .replace(/'([^']*)'/g, (_, text: string) => keepTail(text))
}

export function isTestRun(command: string): boolean {
  const text = bare(command)

  return TEST_RUN.test(text) && !NOT_A_RUN.test(text)
}

export function outcomeOf(command: string, record: BashRecord | undefined, isError: boolean): Outcome {
  const wins: Win[] = []

  if (record?.backgroundTaskId !== undefined || record?.interrupted === true) {
    return { wins, isRed: false }
  }
  const git = record?.gitOperation
  if (git?.commit !== undefined && git.commit.kind !== 'amended') {
    wins.push('commit')
  }
  if (git?.push !== undefined) {
    wins.push('push')
  }
  if (git?.pr?.changed !== false) {
    if (git?.pr?.action === 'created') {
      wins.push('pr')
    } else if (git?.pr?.action === 'merged') {
      wins.push('merge')
    }
  }
  const isRun = isTestRun(command)
  const isRed = isRun && (isError || hasFailed(`${record?.stderr ?? ''}\n${record?.stdout ?? ''}`))
  if (isRun && !isRed) {
    wins.push('green')
  }

  return { wins, isRed }
}

export function emptyWins(day: number): Wins {
  return { day, commits: 0, pushes: 0, prs: 0, merges: 0, greens: 0, fixes: 0, xp: 0, greenAt: 0, badges: [] }
}

/** A stored copy, if it is a well-formed record of today. */
export function winsOfDay(value: unknown, day: number): Wins | null {
  const wins = value as Wins | undefined

  return wins?.day === day && Array.isArray(wins.badges) && typeof wins.xp === 'number' ? wins : null
}

export type Added = { wins: Wins; gained: { win: Win; xp: number }[]; badges: Badge[] }

export function addWins(base: Wins, list: readonly Win[], now: number): Added {
  const wins: Wins = { ...base, badges: [...base.badges] }
  const gained: { win: Win; xp: number }[] = []

  for (const win of list) {
    let xp = WIN_XP[win]
    if (win === 'commit') {
      wins.commits += 1
    } else if (win === 'push') {
      wins.pushes += 1
    } else if (win === 'pr') {
      wins.prs += 1
    } else if (win === 'merge') {
      wins.merges += 1
    } else if (win === 'fix') {
      wins.fixes += 1
    } else {
      wins.greens += 1
      // A fix in the same call already paid for this run.
      if (list.includes('fix') || now - wins.greenAt < GREEN_EVERY) {
        xp = 0
      } else {
        wins.greenAt = now
      }
    }
    wins.xp += xp
    gained.push({ win, xp })
  }

  const badges = BADGES.filter(badge => !wins.badges.includes(badge.id) && badge.isEarned(wins))
  for (const badge of badges) {
    wins.badges.push(badge.id)
    wins.xp += BADGE_XP
  }

  return { wins, gained, badges }
}

/** The toast for what one call earned, or null when it earned nothing worth a word. */
export function winToast(added: Added): string | null {
  const parts = added.gained.filter(g => g.xp > 0).map(g => `${WIN_LABEL[g.win]} +${g.xp} XP`)
  for (const badge of added.badges) {
    parts.push(`🏅 Badge: ${badge.icon} ${badge.name} +${BADGE_XP} XP`)
  }

  return parts.length === 0 ? null : parts.join(' · ')
}

export function winCount(wins: Wins): number {
  return wins.commits + wins.pushes + wins.prs + wins.merges + wins.greens
}

/**
 * Whether `a` holds more of the same day than `b`. Every save adds to one shared record, so
 * XP and counts only grow through a day: the larger is the later.
 */
export function isAhead(a: Wins, b: Wins): boolean {
  const weight = (w: Wins) => w.xp + winCount(w) + w.fixes

  return a.day === b.day && weight(a) > weight(b)
}

/** The lines /momentum shows about today's wins. */
export function winLines(wins: Wins): string[] {
  const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
  const earned = BADGES.filter(b => wins.badges.includes(b.id))
  const left = BADGES.filter(b => !wins.badges.includes(b.id))

  return [
    `Wins today: ${plural(wins.commits, 'commit')}, ${plural(wins.pushes, 'push', 'pushes')}, ${plural(wins.prs, 'PR')} opened, ${wins.merges} merged, ${plural(wins.greens, 'passing test run')} (+${wins.xp} XP)`,
    `Badges ${earned.length}/${BADGES.length}: ${earned.length === 0 ? 'none yet' : earned.map(b => `${b.icon} ${b.name}`).join(', ')}`,
    ...(left.length === 0 ? [] : [`Still to earn: ${left.slice(0, 3).map(b => `${b.icon} ${b.name} (${b.hint})`).join(', ')}`]),
  ]
}
