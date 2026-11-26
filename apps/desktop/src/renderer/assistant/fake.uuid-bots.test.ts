import { afterEach, describe, expect, it, vi } from 'vitest'
import { createFakeAssistant, FAKE_UUID_BOT_ID } from './fake'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('createFakeAssistant uuid bots', () => {
  it('adds them only when asked, just after the chief', async () => {
    vi.stubGlobal('window', { setTimeout: () => 0 })
    const plain = await createFakeAssistant().snapshot()
    expect(plain.index.agents.some((agent) => agent.id === FAKE_UUID_BOT_ID)).toBe(false)

    const withBots = await createFakeAssistant({ uuidBots: true }).snapshot()
    const chief = withBots.index.agents.findIndex((agent) => agent.id === 'chief')
    expect(withBots.index.agents[chief + 1]).toMatchObject({
      id: FAKE_UUID_BOT_ID,
      name: 'Field Notes',
    })
    expect(withBots.index.agents[chief + 2]).toMatchObject({
      id: 'brief',
      name: 'Morning brief',
    })
  })
})
