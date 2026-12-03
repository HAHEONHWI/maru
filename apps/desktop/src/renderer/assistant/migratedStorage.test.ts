// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { readMigrated } from './migratedStorage'

describe('readMigrated', () => {
  beforeEach(() => window.localStorage.clear())

  it('moves a legacy value to the new key once and removes the old key', () => {
    window.localStorage.setItem('old', '["a"]')
    expect(readMigrated('new', 'old')).toBe('["a"]')
    expect(window.localStorage.getItem('new')).toBe('["a"]')
    expect(window.localStorage.getItem('old')).toBeNull()
    expect(readMigrated('new', 'old')).toBe('["a"]')
  })

  it('keeps the new value when both keys exist', () => {
    window.localStorage.setItem('old', '["a"]')
    window.localStorage.setItem('new', '["b"]')
    expect(readMigrated('new', 'old')).toBe('["b"]')
    expect(window.localStorage.getItem('old')).toBeNull()
  })

  it('returns null when neither key exists', () => {
    expect(readMigrated('new', 'old')).toBeNull()
  })
})
