import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAgentAppearanceStore } from './store'

let dir: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'maru-agent-appearance-'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(async () => {
  vi.restoreAllMocks()
  await rm(dir, { recursive: true, force: true })
})

describe('agent appearance store', () => {
  it('starts empty, saves an override, and clears it', async () => {
    const file = join(dir, 'agent-appearance.json')
    const store = createAgentAppearanceStore(file)
    expect(await store.load()).toEqual({})

    await store.set('main', { avatarId: 'square', colorSlot: 3, displayName: 'Chief' })
    expect(await store.load()).toEqual({
      main: { avatarId: 'square', colorSlot: 3, displayName: 'Chief' },
    })
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({
      agents: { main: { avatarId: 'square', colorSlot: 3, displayName: 'Chief' } },
    })
    expect((await stat(file)).mode & 0o777).toBe(0o600)

    await store.set('main', null)
    expect(await store.load()).toEqual({})
  })

  it('ignores a broken file', async () => {
    const file = join(dir, 'agent-appearance.json')
    await writeFile(file, '{ nope')
    expect(await createAgentAppearanceStore(file).load()).toEqual({})
  })
})
