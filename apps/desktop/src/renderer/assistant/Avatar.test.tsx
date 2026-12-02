// @vitest-environment jsdom
import { act, cleanup, render, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { agentAppearanceStore, createFakeAgentAppearanceApi, useBotAccent } from './agentAppearance'
import { AgentAvatar, AvatarPreview } from './Avatar'
import { AVATAR_SHAPES } from './avatarShapes'

afterEach(() => {
  cleanup()
  agentAppearanceStore.use(createFakeAgentAppearanceApi())
})

describe('AgentAvatar', () => {
  it('renders a still dimensional character by default', async () => {
    agentAppearanceStore.use(createFakeAgentAppearanceApi())
    await agentAppearanceStore.start()
    const { container } = render(<AgentAvatar id="main" name="Chief of Staff" size="md" />)
    const icon = container.querySelector('.avatar-character')
    expect(icon).not.toBeNull()
    expect(icon?.hasAttribute('data-animated')).toBe(false)
    expect(icon?.querySelectorAll('.avatar-character-eye')).toHaveLength(2)
    expect(icon?.querySelector('.avatar-character-cheeks')).not.toBeNull()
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
    expect(container.querySelector('clipPath path')?.getAttribute('d')).toBe(
      AVATAR_SHAPES.square.body,
    )
    expect(container.querySelector('stop[stop-color="#FEE176"]')).not.toBeNull()
    expect(agentAppearanceStore.resolve('main', 'Chief of Staff').displayName).toBe('Chief')
    expect(agentAppearanceStore.resolve('main', 'Chief of Staff').avatarId).toBe('square')
  })

  it('uses the dimensional character in bot form previews', () => {
    const { container } = render(<AvatarPreview avatarId="cloud" colorSlot={0} size="xl" />)
    expect(container.querySelector('.avatar-character clipPath path')?.getAttribute('d')).toBe(
      AVATAR_SHAPES.cloud.body,
    )
  })
})

it('uses the selected bot color and follows changes to its appearance', async () => {
  agentAppearanceStore.use(createFakeAgentAppearanceApi())
  const stop = await agentAppearanceStore.start()
  await agentAppearanceStore.set('chief', { colorSlot: 4 })
  await agentAppearanceStore.set('scout', { colorSlot: 7 })

  try {
    const { rerender } = renderHook<
      ReturnType<typeof useBotAccent>,
      Parameters<typeof useBotAccent>[0]
    >((agent) => useBotAccent(agent), { initialProps: { id: 'chief', name: 'Chief' } })
    const style = document.documentElement.style
    expect(style.getPropertyValue('--accent')).toBe('#FEE176')
    expect(style.getPropertyValue('--on-accent')).toBe('var(--ink-dark)')

    rerender({ id: 'scout', name: 'Scout' })
    expect(style.getPropertyValue('--accent')).toBe('#353438')
    expect(style.getPropertyValue('--on-accent')).toBe('var(--ink-light)')

    await act(() => agentAppearanceStore.set('scout', { colorSlot: 5 }))
    expect(style.getPropertyValue('--accent')).toBe('#FEB4D3')
    rerender(null)
    expect(style.getPropertyValue('--accent')).toBe('')
  } finally {
    stop()
  }
})
