import { expect, mock, test } from 'claude-code/testing'

const MINUTE = 60_000
const NOW = new Date(2026, 11, 11, 15, 0, 0).getTime()
const drawn = { value: { isDrawn: true as const, requestId: 'backdrop' } }
const typed = { origin: { kind: 'composer' } as const, presentation: { isFullscreen: false, columns: 80 } }

test('the whole look is accepted, and /mistborn on sets it again', async ($, on) => {
  mock.clock(on, { now: NOW })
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

  // The test's $ carries no theme noun, so another mod's call can't be played here: with nothing
  // held back, /mistborn off sets nothing and says so; on sets the mists again.
  const off = await $.command.run({ command: 'mistborn', args: 'off', ...typed })
  expect(reached).toEqual(['mists'])
  expect('text' in off ? String(off.text) : '').toContain('the next one that changes will show')

  await $.command.run({ command: 'mistborn', args: 'on', ...typed })
  expect(reached).toEqual(['mists', 'mists'])
  expect(logs).toEqual([])
})

test('the backdrop draws only the mists scene', async ($, on) => {
  mock.clock(on, { now: NOW })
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

test('an idle session holds the mists still, and a message sets them moving', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  on('command.register', () => ({ value: { command: 'mistborn' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('theme.set', () => drawn)
  on('prompt.submit', (_, e) => ({ text: e.text }))

  const backdrop = { plugin: 'mistborn-night', component: 'Backdrop', requestId: 'backdrop', surface: 'desktop', props: { plugin: 'mistborn-night', glass: false, scene: 'mists' } } as const
  const source = async () => {
    const ui = await $.ui.mount(backdrop)
    const svg = String((await ui.find({ type: 'Svg' }))?.props.source)
    await ui.unmount()
    return svg
  }

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect(await source()).toContain('@keyframes')

  await clock.advance(14 * MINUTE)
  expect(await source()).toContain('@keyframes')

  await clock.advance(2 * MINUTE)
  expect(await source()).not.toContain('@keyframes')

  await $.prompt.submit({ text: 'back', wait: false, origin: typed.origin })
  expect(await source()).toContain('@keyframes')
})
