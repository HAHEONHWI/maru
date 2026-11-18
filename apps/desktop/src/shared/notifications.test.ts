import { describe, expect, it } from 'vitest'
import { NOTIFICATION_DEFAULTS, parseNotificationSettings, withAgentMuted } from './notifications'

describe('parseNotificationSettings', () => {
  it('reads every field and drops repeated muted bots', () => {
    expect(
      parseNotificationSettings({
        enabled: false,
        sound: false,
        preview: false,
        mutedAgents: ['chief', 'research', 'chief'],
      }),
    ).toEqual({ enabled: false, sound: false, preview: false, mutedAgents: ['chief', 'research'] })
  })

  it('fills fields an older file does not have with the defaults', () => {
    expect(parseNotificationSettings({})).toEqual(NOTIFICATION_DEFAULTS)
    expect(parseNotificationSettings({ sound: false })).toEqual({
      ...NOTIFICATION_DEFAULTS,
      sound: false,
    })
  })

  it('rejects values of the wrong type', () => {
    expect(typeof parseNotificationSettings(null)).toBe('string')
    expect(typeof parseNotificationSettings({ enabled: 'yes' })).toBe('string')
    expect(typeof parseNotificationSettings({ mutedAgents: 'chief' })).toBe('string')
    expect(typeof parseNotificationSettings({ mutedAgents: ['chief', 3] })).toBe('string')
    expect(typeof parseNotificationSettings({ mutedAgents: [''] })).toBe('string')
  })
})

describe('withAgentMuted', () => {
  it('mutes a bot once and unmutes it', () => {
    const muted = withAgentMuted(NOTIFICATION_DEFAULTS, 'chief', true)
    expect(muted.mutedAgents).toEqual(['chief'])
    expect(withAgentMuted(muted, 'chief', true).mutedAgents).toEqual(['chief'])
    expect(withAgentMuted(muted, 'chief', false).mutedAgents).toEqual([])
  })
})
