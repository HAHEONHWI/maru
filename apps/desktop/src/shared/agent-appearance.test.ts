import { describe, expect, it } from 'vitest'
import {
  AVATAR_COLORS,
  AVATAR_IDS,
  avatarColor,
  colorSlotOf,
  defaultAvatarId,
  defaultColorSlot,
  mentionColor,
  parseAgentAppearanceMap,
  parseAgentAppearanceOverride,
  resolveAgentAppearance,
} from './agent-appearance'

describe('agent appearance', () => {
  it('picks a stable default avatar and color for an agent id', () => {
    expect(defaultAvatarId('main')).toBe(defaultAvatarId('main'))
    expect(defaultColorSlot('main')).toBe(1)
    expect(defaultColorSlot('research')).toBe(3)
    expect(defaultAvatarId('main')).not.toBe(defaultAvatarId('research'))
  })

  it('resolves overrides over the agent name', () => {
    expect(
      resolveAgentAppearance('main', 'Chief of Staff', {
        avatarId: 'square',
        colorSlot: 4,
        displayName: 'Chief',
      }),
    ).toEqual({ avatarId: 'square', colorSlot: 4, displayName: 'Chief' })
    expect(resolveAgentAppearance('main', 'Chief of Staff', undefined).displayName).toBe(
      'Chief of Staff',
    )
    expect(
      resolveAgentAppearance('main', 'Chief of Staff', { displayName: '  ' }).displayName,
    ).toBe('Chief of Staff')
  })

  it('parses a valid map and rejects bad values', () => {
    expect(
      parseAgentAppearanceMap({
        agents: { main: { avatarId: 'square', colorSlot: 2, displayName: 'Chief' } },
      }),
    ).toEqual({ main: { avatarId: 'square', colorSlot: 2, displayName: 'Chief' } })
    expect(parseAgentAppearanceOverride({ avatarId: 'nope' })).toBe('unknown avatar')
    expect(parseAgentAppearanceOverride({ colorSlot: 11 })).toEqual({ colorSlot: 11 })
    expect(parseAgentAppearanceOverride({ colorSlot: 99 })).toBe('color out of range')
    expect(parseAgentAppearanceMap({ agents: [] })).toBe('agents must be an object')
  })

  it('maps avatar ids saved before the v2 set to a current shape', () => {
    expect(parseAgentAppearanceOverride({ avatarId: 'spects' })).toEqual({ avatarId: 'square' })
    expect(parseAgentAppearanceOverride({ avatarId: 'flower' })).toEqual({ avatarId: 'flower' })
    const legacyIds = ['plain', 'sprout', 'beanie', 'bow', 'antenna', 'spark', 'phones', 'lens']
    for (const legacy of [...legacyIds, 'cone', 'leaf', 'blush', 'ribbon', 'crown', 'moon']) {
      const parsed = parseAgentAppearanceOverride({ avatarId: legacy })
      expect(AVATAR_IDS).toContain(typeof parsed === 'object' ? parsed.avatarId : parsed)
    }
    expect(parseAgentAppearanceMap({ agents: { main: { avatarId: 'moon' } } })).toEqual({
      main: { avatarId: 'bean' },
    })
  })

  it('offers the avatar palette in order', () => {
    expect(AVATAR_IDS).toHaveLength(12)
    expect(AVATAR_COLORS.map(({ slot }) => slot)).toEqual([1, 5, 2, 10, 4, 8, 7, 3, 11])
    expect(AVATAR_COLORS.map(({ body }) => body)).toEqual([
      '#66CDF9',
      '#FEB4D3',
      '#C7A7F5',
      '#F54F50',
      '#FEE176',
      '#DADBEA',
      '#353438',
      '#9AF6BE',
      '#EE7C37',
    ])
    expect(avatarColor(7)).toMatchObject({ eye: '#F4F3F7', lightEyes: true })
    expect(avatarColor(99)).toEqual(avatarColor(1))
    expect(mentionColor('research', 'Research', { colorSlot: 5 })).toBe(avatarColor(5).body)
    expect(mentionColor('research', 'Research', undefined)).toBe(
      avatarColor(defaultColorSlot('research')).body,
    )
  })

  it('resolves previously saved slot numbers and hex colors to the current palette', () => {
    expect(resolveAgentAppearance('main', 'Chief', { colorSlot: 6 }).colorSlot).toBe(3)
    expect(resolveAgentAppearance('main', 'Chief', { colorSlot: 9 }).colorSlot).toBe(3)
    expect(colorSlotOf('#0d9488')).toBe(3)
    expect(colorSlotOf('#5a940c')).toBe(3)
    expect(colorSlotOf('#8b5cf6')).toBe(2)
    expect(colorSlotOf('#ef4444')).toBe(10)
    expect(colorSlotOf('#ffffff')).toBeUndefined()
    for (const { slot, body } of AVATAR_COLORS) expect(colorSlotOf(body.toLowerCase())).toBe(slot)
  })
})
