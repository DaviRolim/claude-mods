import { expect, test } from 'claude-code/testing'

const drawn = { value: { isDrawn: true as const, requestId: 'backdrop' } }
const typed = { origin: { kind: 'composer' } as const, presentation: { isFullscreen: false, columns: 80 } }

test('the whole look is accepted, and /mistborn on sets it again', async ($, on) => {
  // Each hook here stands for the engine beneath the mod.
  const reached: string[] = []
  on('command.register', () => ({ value: { command: 'mistborn' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('theme.set', (_, e) => {
    const b = e.backdrop
    reached.push(b !== undefined && 'scene' in b ? String(b.scene) : 'none')
    return drawn
  })
  on('command.run', () => ({ text: '' }))
  const logs: string[] = []
  on('ui.log', (_, e) => {
    logs.push(e.text)
    return { value: undefined }
  })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect(logs).toEqual([])
  expect(reached).toEqual(['mists'])

  // The test's $ carries no theme noun, so another mod's call can't be played here: /mistborn off sets nothing, on sets the mists again.
  await $.command.run({ command: 'mistborn', args: 'off', ...typed })
  expect(reached).toEqual(['mists'])

  await $.command.run({ command: 'mistborn', args: 'on', ...typed })
  expect(reached).toEqual(['mists', 'mists'])
  expect(logs).toEqual([])
})

test('the backdrop draws only the mists scene', async ($, on) => {
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })

  const props = { plugin: 'mistborn-night', glass: false } as const
  const mists = await $.ui.mount({ plugin: 'mistborn-night', component: 'Backdrop', requestId: 'backdrop', surface: 'desktop', props: { ...props, scene: 'mists' } })
  expect(await mists.find({ type: 'Svg' })).toBeTruthy()
  await mists.unmount()

  const other = await $.ui.mount({ plugin: 'mistborn-night', component: 'Backdrop', requestId: 'backdrop', surface: 'desktop', props: { ...props, plugin: 'momentum', scene: 'embers' } })
  expect((await other.find({ type: 'Text' }))?.text).toBe('engine')
  await other.unmount()
})
