import { describe, expect, it } from 'vitest'
import { DISCORD_PRESENCE_DEFAULTS, parseDiscordPresenceSettings } from './discord-presence'

describe('parseDiscordPresenceSettings', () => {
  it('is off by default', () => {
    expect(DISCORD_PRESENCE_DEFAULTS).toEqual({ enabled: false })
    expect(parseDiscordPresenceSettings({})).toEqual({ enabled: false })
    expect(parseDiscordPresenceSettings({ enabled: true })).toEqual({ enabled: true })
  })

  it('rejects a value that is not on or off', () => {
    expect(parseDiscordPresenceSettings(null)).toBe('Discord presence settings are missing.')
    expect(parseDiscordPresenceSettings({ enabled: 'yes' })).toBe(
      'Discord presence must be on or off.',
    )
  })
})
