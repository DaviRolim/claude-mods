export type Mood = 'roll' | 'active' | 'cooling' | 'cold'

/** Today's activity across every Claude Code session on this machine. */
export type Snapshot = {
  at: number
  sessions: number
  messages: number
  deepSessions: number
  activeSessions: number
  recent: number
  lastAt: number | null
  streakStart: number | null
  longest: number
  xp: number
  tier: number
  visualTier: number
  mood: Mood
  heat: number
}

/** Today's wins from the commands Claude ran, in every session; reset each day. */
export type Wins = {
  day: number
  commits: number
  pushes: number
  prs: number
  merges: number
  greens: number
  fixes: number
  xp: number
  /** When a passing test run last earned XP. */
  greenAt: number
  badges: string[]
}

declare module 'claude-code' {
  interface PluginState {
    momentum: { snapshot: Shaped<Snapshot | null>; isHidden: boolean; wins: Wins | null }
  }
}
