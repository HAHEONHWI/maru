import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  currentLanguage,
  currentLocale,
  formatDateTime,
  formatRelativeTime,
  onLanguageChange,
  setCurrentLanguage,
  t,
} from './index'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  setCurrentLanguage('en', [])
})

describe('i18n runtime', () => {
  it('translates with the current language and notifies on change', () => {
    let calls = 0
    const off = onLanguageChange(() => calls++)
    expect(t('common.cancel')).toBe('Cancel')
    setCurrentLanguage('ko', ['ko-KR'])
    expect(currentLanguage()).toBe('ko')
    expect(t('common.cancel')).toBe('취소')
    setCurrentLanguage('ko')
    expect(calls).toBe(1)
    off()
  })

  it('formats dates and relative times in the chosen locale', () => {
    const date = new Date(Date.UTC(2026, 0, 5, 12))
    const options = { month: 'long', timeZone: 'UTC' } as const
    expect(formatDateTime(date, options)).toBe('January')
    setCurrentLanguage('ko', ['en-US'])
    expect(currentLocale()).toBe('ko')
    expect(formatDateTime(date, options)).toBe('1월')
    expect(formatRelativeTime(-1, 'day')).toBe('어제')
  })

  it('builds a date formatter once per locale and options, and again after a minute', () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 5, 1) })
    const built = vi.spyOn(Intl, 'DateTimeFormat')
    const date = new Date(Date.UTC(2026, 0, 5, 12))
    const options = () => ({ weekday: 'long', timeZone: 'UTC' }) as const
    expect(formatDateTime(date, options())).toBe('Monday')
    expect(formatDateTime(date, options())).toBe('Monday')
    expect(built).toHaveBeenCalledTimes(1)
    expect(formatDateTime(date, { weekday: 'short', timeZone: 'UTC' })).toBe('Mon')
    expect(built).toHaveBeenCalledTimes(2)
    setCurrentLanguage('ko', ['ko-KR'])
    expect(formatDateTime(date, options())).toBe('월요일')
    expect(built).toHaveBeenCalledTimes(3)
    vi.advanceTimersByTime(61_000)
    expect(formatDateTime(date, options())).toBe('월요일')
    expect(built).toHaveBeenCalledTimes(4)
  })
})
