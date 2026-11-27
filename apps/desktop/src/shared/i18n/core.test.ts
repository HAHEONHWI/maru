import { describe, expect, it } from 'vitest'
import {
  createTranslator,
  defineMessages,
  formatMessage,
  localeTag,
  missingKeys,
  placeholders,
  resolveLanguage,
  systemLanguage,
  type Language,
} from './core'

describe('systemLanguage', () => {
  it('picks Korean only when the first preferred language is Korean', () => {
    expect(systemLanguage(['ko-KR', 'en-US'])).toBe('ko')
    expect(systemLanguage(['ko'])).toBe('ko')
    expect(systemLanguage(['ko_KR'])).toBe('ko')
    expect(systemLanguage(['en-US', 'ko-KR'])).toBe('en')
    expect(systemLanguage(['ja-JP'])).toBe('en')
    expect(systemLanguage([])).toBe('en')
  })

  it('lets an explicit choice win over the system', () => {
    expect(resolveLanguage('en', ['ko-KR'])).toBe('en')
    expect(resolveLanguage('ko', ['en-US'])).toBe('ko')
    expect(resolveLanguage('system', ['ko-KR'])).toBe('ko')
  })
})

describe('localeTag', () => {
  it('keeps the regional system locale when it matches the language', () => {
    expect(localeTag('en', ['en-GB'])).toBe('en-GB')
    expect(localeTag('ko', ['ko-KR'])).toBe('ko-KR')
    expect(localeTag('ko', ['en-GB'])).toBe('ko')
    expect(localeTag('en', ['ko-KR'])).toBe('en')
  })
})

describe('formatMessage', () => {
  it('fills placeholders and leaves unknown ones', () => {
    expect(formatMessage('Hi {name}, {name}!', 'en', { name: 'Test Person' })).toBe(
      'Hi Test Person, Test Person!',
    )
    expect(formatMessage('Hi {name}', 'en', {})).toBe('Hi {name}')
  })

  it('picks the plural form by count', () => {
    const files = { one: '{count} file', other: '{count} files' }
    expect(formatMessage(files, 'en', { count: 1 })).toBe('1 file')
    expect(formatMessage(files, 'en', { count: 0 })).toBe('0 files')
    expect(formatMessage(files, 'en', { count: 3 })).toBe('3 files')
    expect(
      formatMessage({ one: '파일 {count}개', other: '파일 {count}개' }, 'ko', { count: 1 }),
    ).toBe('파일 1개')
  })

  it('lists placeholders of both plural forms', () => {
    expect(placeholders({ one: '{count} in {place}', other: '{count} in {place}s' })).toEqual([
      'count',
      'place',
    ])
  })
})

describe('createTranslator', () => {
  const catalog = defineMessages(
    { 'a.greet': 'Hello {name}', 'a.only': 'English only' },
    { 'a.greet': '{name}님, 안녕하세요' },
  )

  it('switches language at once and falls back to English', () => {
    let language: Language = 'en'
    const t = createTranslator(catalog, () => language)
    expect(t('a.greet', { name: 'Test' })).toBe('Hello Test')
    language = 'ko'
    expect(t('a.greet', { name: 'Test' })).toBe('Test님, 안녕하세요')
    expect(t('a.only')).toBe('English only')
  })

  it('reports the keys Korean is missing', () => {
    expect(missingKeys(catalog)).toEqual(['a.only'])
  })
})
