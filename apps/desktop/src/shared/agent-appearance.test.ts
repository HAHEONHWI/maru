import { describe, expect, it } from 'vitest'
import {
  AVATAR_COLORS,
  AVATAR_IDS,
  appearanceSlot,
  avatarColor,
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
    expect(defaultColorSlot('main')).toBe(appearanceSlot('color:main', 10))
    expect(defaultColorSlot('research')).toBe(appearanceSlot('color:research', 10))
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

  it('offers twelve shapes and eleven colours with darker eyes', () => {
    expect(AVATAR_IDS).toHaveLength(12)
    expect(AVATAR_COLORS).toHaveLength(11)
    expect(avatarColor(11).body).toBe('#EE7C37')
    expect(parseAgentAppearanceOverride({ colorSlot: 11 })).toEqual({ colorSlot: 11 })
    expect(avatarColor(1)).toEqual({ body: '#3B82F6', eye: '#1E3A8A' })
    expect(avatarColor(2)).toEqual({ body: '#8B5CF6', eye: '#3F296F' })
    expect(avatarColor(99)).toEqual(avatarColor(1))
    expect(mentionColor('research', 'Research', { colorSlot: 5 })).toBe(avatarColor(5).body)
    expect(mentionColor('research', 'Research', undefined)).toBe(
      avatarColor(defaultColorSlot('research')).body,
    )
    for (const { body, eye } of AVATAR_COLORS) {
      const brightness = (hex: string) =>
        [1, 3, 5].reduce((sum, at) => sum + Number.parseInt(hex.slice(at, at + 2), 16), 0)
      expect(brightness(eye)).toBeLessThan(brightness(body) * 0.55)
    }
  })
})
