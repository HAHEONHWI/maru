import { describe, expect, it } from 'vitest'
import {
  defaultAvatarId,
  defaultColorSlot,
  parseAgentAppearanceMap,
  parseAgentAppearanceOverride,
  resolveAgentAppearance,
} from './agent-appearance'

describe('agent appearance', () => {
  it('picks a stable default avatar and color for an agent id', () => {
    expect(defaultAvatarId('main')).toBe(defaultAvatarId('main'))
    expect(defaultColorSlot('main')).toBe(defaultColorSlot('main'))
    expect(defaultAvatarId('main')).not.toBe(defaultAvatarId('research'))
  })

  it('resolves overrides over Gateway defaults', () => {
    expect(
      resolveAgentAppearance('main', 'Chief of Staff', {
        avatarId: 'spects',
        colorSlot: 4,
        displayName: 'Chief',
      }),
    ).toEqual({ avatarId: 'spects', colorSlot: 4, displayName: 'Chief' })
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
        agents: { main: { avatarId: 'spects', colorSlot: 2, displayName: 'Chief' } },
      }),
    ).toEqual({ main: { avatarId: 'spects', colorSlot: 2, displayName: 'Chief' } })
    expect(parseAgentAppearanceOverride({ avatarId: 'nope' })).toBe('unknown avatar')
    expect(parseAgentAppearanceOverride({ colorSlot: 99 })).toBe('color out of range')
    expect(parseAgentAppearanceMap({ agents: [] })).toBe('agents must be an object')
  })
})
