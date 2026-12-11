/** Whether this session's scene is held still, after 15 minutes with no message or tool call. */
export type IsStill = boolean

declare module 'claude-code' {
  interface PluginState {
    'mistborn-night': { isStill: IsStill }
  }
}
