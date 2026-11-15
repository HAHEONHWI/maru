// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { agentAppearanceStore, createFakeAgentAppearanceApi } from './agentAppearance'
import { AgentAvatar } from './Avatar'

afterEach(() => {
  cleanup()
  agentAppearanceStore.use(createFakeAgentAppearanceApi())
})

describe('AgentAvatar', () => {
  it('renders the default face for an agent id', async () => {
    agentAppearanceStore.use(createFakeAgentAppearanceApi())
    await agentAppearanceStore.start()
    const { container } = render(<AgentAvatar id="main" name="Chief of Staff" size="md" />)
    expect(container.querySelector('.avatar-icon')).not.toBeNull()
    expect(container.querySelector('.avatar')?.getAttribute('style')).toMatch(/--avatar-\d/)
  })

  it('uses a saved override for color and icon', async () => {
    const api = createFakeAgentAppearanceApi()
    agentAppearanceStore.use(api)
    await agentAppearanceStore.start()
    await agentAppearanceStore.set('main', {
      avatarId: 'spects',
      colorSlot: 4,
      displayName: 'Chief',
    })
    const { container } = render(<AgentAvatar id="main" name="Chief of Staff" size="lg" />)
    expect(container.querySelector('.avatar')?.getAttribute('style')).toContain('--avatar-4')
    expect(agentAppearanceStore.resolve('main', 'Chief of Staff').displayName).toBe('Chief')
    expect(agentAppearanceStore.resolve('main', 'Chief of Staff').avatarId).toBe('spects')
  })
})
