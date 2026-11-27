import { afterEach, describe, expect, it } from 'vitest'
import {
  currentLanguage,
  currentLocale,
  formatDateTime,
  formatRelativeTime,
  onLanguageChange,
  setCurrentLanguage,
  t,
} from './index'

afterEach(() => setCurrentLanguage('en', []))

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
})
