// @vitest-environment jsdom
import { act, cleanup, render, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import {
  botAppearanceStore,
  createFakeBotAppearanceApi,
  useBotAccent,
  useBotAccentStyle,
} from './botAppearance'
import { AgentAvatar, AvatarPreview } from './Avatar'
import { AVATAR_SHAPES } from './avatarShapes'

afterEach(() => {
  cleanup()
  botAppearanceStore.use(createFakeBotAppearanceApi())
})

describe('AgentAvatar', () => {
  it('renders a still dimensional character by default', async () => {
    botAppearanceStore.use(createFakeBotAppearanceApi())
    await botAppearanceStore.start()
    const { container } = render(<AgentAvatar id="main" name="Chief of Staff" size="md" />)
    const icon = container.querySelector('.avatar-character')
    expect(icon).not.toBeNull()
    expect(icon?.hasAttribute('data-animated')).toBe(false)
    expect(icon?.querySelectorAll('.avatar-character-eye')).toHaveLength(2)
    expect(icon?.querySelector('.avatar-character-cheeks')).not.toBeNull()
    expect(container.querySelector('.avatar')?.getAttribute('style')).toBeNull()
  })

  it('uses a saved override for color and icon', async () => {
    const api = createFakeBotAppearanceApi()
    botAppearanceStore.use(api)
    await botAppearanceStore.start()
    await botAppearanceStore.set('main', {
      avatarId: 'square',
      colorSlot: 4,
      displayName: 'Chief',
    })
    const { container } = render(<AgentAvatar id="main" name="Chief of Staff" size="lg" />)
    expect(container.querySelector('clipPath path')?.getAttribute('d')).toBe(
      AVATAR_SHAPES.square.body,
    )
    expect(container.querySelector('stop[stop-color="#FEE176"]')).not.toBeNull()
    expect(botAppearanceStore.resolve('main', 'Chief of Staff').displayName).toBe('Chief')
    expect(botAppearanceStore.resolve('main', 'Chief of Staff').avatarId).toBe('square')
  })

  it('uses the dimensional character in bot form previews', () => {
    const { container } = render(<AvatarPreview avatarId="cloud" colorSlot={0} size="xl" />)
    expect(container.querySelector('.avatar-character clipPath path')?.getAttribute('d')).toBe(
      AVATAR_SHAPES.cloud.body,
    )
  })
})

it('uses the selected bot color and follows changes to its appearance', async () => {
  botAppearanceStore.use(createFakeBotAppearanceApi())
  const stop = await botAppearanceStore.start()
  await botAppearanceStore.set('chief', { colorSlot: 4 })
  await botAppearanceStore.set('scout', { colorSlot: 7 })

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

    await act(() => botAppearanceStore.set('scout', { colorSlot: 5 }))
    expect(style.getPropertyValue('--accent')).toBe('#FEB4D3')
    rerender(null)
    expect(style.getPropertyValue('--accent')).toBe('')
  } finally {
    stop()
  }
})

it('leaves the accent to the neutral token when no bot is in view', () => {
  const style = document.documentElement.style
  const { rerender } = renderHook<ReturnType<typeof useBotAccent>, Parameters<typeof useBotAccent>[0]>(
    (agent) => useBotAccent(agent),
    { initialProps: { id: 'chief', name: 'Chief' } },
  )
  expect(style.getPropertyValue('--accent')).not.toBe('')
  rerender(null)
  expect(style.getPropertyValue('--accent')).toBe('')
  expect(style.getPropertyValue('--on-accent')).toBe('')
})

it('gives each bot its own accent variables for local use', () => {
  const { result } = renderHook(() => [
    useBotAccentStyle('chief', 'Chief'),
    useBotAccentStyle(null),
  ])
  const [bot, none] = result.current
  expect(bot).toMatchObject({
    '--accent': expect.stringMatching(/^#/),
    '--on-accent': expect.stringContaining('var(--ink-'),
  })
  expect(none).toBeUndefined()
})
