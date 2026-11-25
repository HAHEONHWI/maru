import { describe, expect, it } from 'vitest'
import { DISCORD_PRESENCE_DEFAULTS, parseDiscordPresenceSettings } from './discord-presence'

describe('parseDiscordPresenceSettings', () => {
  it('is on by default', () => {
    expect(DISCORD_PRESENCE_DEFAULTS).toEqual({ enabled: true })
    expect(parseDiscordPresenceSettings({})).toEqual({ enabled: true })
    expect(parseDiscordPresenceSettings({ enabled: true })).toEqual({ enabled: true })
  })

  it('rejects a value that is not on or off', () => {
    expect(parseDiscordPresenceSettings(null)).toBe('Discord presence settings are missing.')
    expect(parseDiscordPresenceSettings({ enabled: 'yes' })).toBe(
      'Discord presence must be on or off.',
    )
  })
})
