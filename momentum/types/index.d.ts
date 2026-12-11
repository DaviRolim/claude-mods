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

declare module 'claude-code' {
  interface PluginState {
    momentum: { snapshot: Shaped<Snapshot | null>; isHidden: boolean }
  }
}
