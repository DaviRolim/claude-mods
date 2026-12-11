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

/** One open session as it reported itself, on the board every session shares. */
export type Presence = {
  title: string
  folder: string
  status: 'busy' | 'waiting' | 'idle'
  /** What it waits on, while `status` is `waiting`: a permission prompt, input needed, a dialog. */
  waitingFor?: string
  /** The last thing asked of it, cut short. */
  lastPrompt?: string
  /** When `status` last changed. */
  since: number
  /** Its last heartbeat; a session silent for three minutes has closed. */
  seenAt: number
}

/** The board as this session last read it, and when. */
export type BoardView = { sessions: Record<string, Presence>; me: string | null; at: number }

declare module 'claude-code' {
  interface PluginState {
    momentum: { snapshot: Shaped<Snapshot | null>; isHidden: boolean; wins: Wins | null; board: BoardView | null }
  }
}
