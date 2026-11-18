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
    const icon = container.querySelector('.avatar-icon')
    expect(icon?.firstElementChild?.getAttribute('data-part')).toBe('body')
    expect(Array.from(icon?.children ?? [], (child) => child.tagName)).toEqual([
      'path',
      'ellipse',
      'ellipse',
      'circle',
      'circle',
    ])
    expect(container.querySelector('.avatar')?.getAttribute('style')).toBeNull()
  })

  it('uses a saved override for color and icon', async () => {
    const api = createFakeAgentAppearanceApi()
    agentAppearanceStore.use(api)
    await agentAppearanceStore.start()
    await agentAppearanceStore.set('main', {
      avatarId: 'square',
      colorSlot: 4,
      displayName: 'Chief',
    })
    const { container } = render(<AgentAvatar id="main" name="Chief of Staff" size="lg" />)
    expect(container.querySelector('[data-part="body"]')?.getAttribute('fill')).toBe('#CC6A08')
    expect(container.querySelector('[data-part="eye"]')?.getAttribute('fill')).toBe('#5C3004')
    expect(agentAppearanceStore.resolve('main', 'Chief of Staff').displayName).toBe('Chief')
    expect(agentAppearanceStore.resolve('main', 'Chief of Staff').avatarId).toBe('square')
  })
})
