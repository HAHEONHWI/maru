import { describe, expect, it } from 'vitest'
import { detectHttpUrlsInLine, httpLinkFromHref, isOpenableHttpUrl } from './httpLink'

describe('httpLinkFromHref', () => {
  it('keeps http and https URLs', () => {
    expect(httpLinkFromHref('https://example.com/path')).toBe('https://example.com/path')
    expect(httpLinkFromHref('http://localhost:3000/')).toBe('http://localhost:3000/')
  })

  it('rejects other schemes and empty values', () => {
    expect(httpLinkFromHref('javascript:alert(1)')).toBeNull()
    expect(httpLinkFromHref('file:///tmp/x')).toBeNull()
    expect(httpLinkFromHref('mailto:test@example.com')).toBeNull()
    expect(httpLinkFromHref('')).toBeNull()
    expect(httpLinkFromHref(undefined)).toBeNull()
  })
})

describe('isOpenableHttpUrl', () => {
  it('accepts only http(s)', () => {
    expect(isOpenableHttpUrl('https://example.com')).toBe(true)
    expect(isOpenableHttpUrl('ftp://example.com')).toBe(false)
  })
})

describe('detectHttpUrlsInLine', () => {
  it('finds http(s) URLs and strips trailing punctuation', () => {
    expect(detectHttpUrlsInLine('see https://example.com/docs.')).toEqual([
      { url: 'https://example.com/docs', start: 4, end: 27 },
    ])
    expect(detectHttpUrlsInLine('a http://127.0.0.1:8080/x and https://ex.com')).toEqual([
      { url: 'http://127.0.0.1:8080/x', start: 2, end: 24 },
      { url: 'https://ex.com', start: 30, end: 43 },
    ])
  })

  it('ignores non-http schemes', () => {
    expect(detectHttpUrlsInLine('mailto:test@example.com ftp://x file:///tmp')).toEqual([])
  })
})
