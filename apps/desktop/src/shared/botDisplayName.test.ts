import { describe, expect, it } from 'vitest'
import { ANOTHER_BOT, botDisplayName, isHumanSlug, readableBotName } from './botDisplayName'

const UUID = 'f4b979ba-4c21-4b6e-8a10-111111111111'

describe('botDisplayName', () => {
  it('uses the bot name and skips a UUID id and a session key', () => {
    expect(botDisplayName('Field Notes', UUID)).toBe('Field Notes')
    expect(botDisplayName(`agent:${UUID}:main`, 'Brief')).toBe('Brief')
    expect(botDisplayName(UUID, `agent:${UUID}:main`)).toBe(ANOTHER_BOT)
    expect(botDisplayName('  ', null)).toBe(ANOTHER_BOT)
    expect(readableBotName('Field Notes')).toBe('Field Notes')
    expect(readableBotName(UUID)).toBeNull()
  })

  it('treats a short slug as human-readable and a UUID as not', () => {
    expect(isHumanSlug('brief')).toBe(true)
    expect(isHumanSlug('dgsw')).toBe(true)
    expect(isHumanSlug('helper-a')).toBe(true)
    expect(isHumanSlug('ko-planner')).toBe(true)
    expect(isHumanSlug(UUID)).toBe(false)
    expect(isHumanSlug(`agent:${UUID}:main`)).toBe(false)
    expect(isHumanSlug('research')).toBe(true)
  })
})
