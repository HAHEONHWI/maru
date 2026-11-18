import { describe, expect, it } from 'vitest'
import { isExternalUrl } from './browser'

describe('isExternalUrl', () => {
  it('allows http, https and mailto', () => {
    expect(isExternalUrl('http://example.com/')).toBe(true)
    expect(isExternalUrl('https://example.com/a?b=c')).toBe(true)
    expect(isExternalUrl('mailto:test@example.com')).toBe(true)
  })

  it('rejects file:, javascript: and other schemes or non-URLs', () => {
    expect(isExternalUrl('file:///etc/hosts')).toBe(false)
    expect(isExternalUrl('javascript:alert(1)')).toBe(false)
    expect(isExternalUrl('ftp://example.com/')).toBe(false)
    expect(isExternalUrl('example.com')).toBe(false)
  })
})
