import { describe, expect, it, beforeEach } from 'vitest'
import {
  resetSpeakUpSeen,
  speakUpForBudget,
  speakUpForCleanupAsk,
  speakUpOnce,
} from './memorySpeakUp'

beforeEach(() => {
  resetSpeakUpSeen()
})

describe('memorySpeakUp', () => {
  it('emits budget speaks-up once per detail', () => {
    const assessment = {
      totalChars: 17_000,
      budgetChars: 20_000,
      ratio: 0.85,
      warn: true,
      exceedsBudget: false,
      warnings: ['near budget'],
      parts: [],
    }
    const first = speakUpForBudget('chief', assessment, 1)
    const second = speakUpForBudget('chief', assessment, 2)
    expect(first?.event.kind).toBe('memory-speak-up')
    expect(first?.event.actions?.some((action) => action.id === 'open-memory')).toBe(true)
    expect(second).toBeNull()
  })

  it('emits cleanup approval once per reason', () => {
    const first = speakUpForCleanupAsk('chief', 'Bot over 2GB', 1)
    const again = speakUpForCleanupAsk('chief', 'Bot over 2GB', 2)
    expect(first?.event.speakUpCase).toBe('cleanup-approval')
    expect(again).toBeNull()
  })

  it('allows different details for the same case', () => {
    expect(speakUpOnce('chief', 'site-path', 'example.com', 'a', 'a', [], 1)).not.toBeNull()
    expect(speakUpOnce('chief', 'site-path', 'other.test', 'b', 'b', [], 2)).not.toBeNull()
  })
})
