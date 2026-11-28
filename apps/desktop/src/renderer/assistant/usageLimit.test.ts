import { afterEach, describe, expect, it } from 'vitest'
import { setCurrentLanguage } from '../../shared/i18n/runtime'
import { formatDateTime } from '../i18n'
import { usageLimitText, usageLimitTitle } from './usageLimit'

const RESET = '2026-11-28T15:00:00.000Z'
const LIMITED = `Claude usage limit reached, resets at ${RESET}`
const TIME = { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' } as const

afterEach(() => {
  setCurrentLanguage('en')
})

describe('usageLimitText', () => {
  it('names the reset in the reader language', () => {
    expect(usageLimitText(LIMITED)).toBe(
      `Claude usage limit reached, resets at ${formatDateTime(Date.parse(RESET), TIME)}`,
    )
    setCurrentLanguage('ko')
    expect(usageLimitText(LIMITED)).toBe(
      `Claude 사용량 한도에 도달했어요 · ${formatDateTime(Date.parse(RESET), TIME)}에 초기화돼요`,
    )
  })

  it('reads a limit with no reset and leaves other errors alone', () => {
    expect(usageLimitText('Claude usage limit reached')).toBe('Claude usage limit reached')
    expect(usageLimitText('no event for 120 seconds')).toBeNull()
    expect(usageLimitText(null)).toBeNull()
  })
})

describe('usageLimitTitle', () => {
  const attempt = (outcome: 'failed' | 'skipped' | 'answered', error: string | null) => ({
    account: 'claude',
    accountLabel: 'Claude',
    model: 'claude-sonnet',
    outcome,
    error,
  })

  it('titles a turn whose every failed attempt hit the limit', () => {
    expect(
      usageLimitTitle({
        error: LIMITED,
        model: null,
        attempts: [attempt('failed', LIMITED), attempt('skipped', LIMITED)],
      }),
    ).toBe(usageLimitText(LIMITED))
    expect(usageLimitTitle({ error: 'Claude usage limit reached', model: null })).toBe(
      'Claude usage limit reached',
    )
  })

  it('keeps the usual title when another model failed for another reason', () => {
    expect(
      usageLimitTitle({
        error: LIMITED,
        model: null,
        attempts: [attempt('failed', LIMITED), attempt('failed', 'rate limit')],
      }),
    ).toBeNull()
  })
})
