import { describe, expect, it } from 'vitest'
import { displayHost, normalizeAddress } from './browser-address'
import { BROWSER_INPUT_MAX } from './browser'

describe('normalizeAddress', () => {
  it('maps localhost and loopback to http', () => {
    expect(normalizeAddress('localhost')).toEqual({
      kind: 'url',
      url: 'http://localhost/',
    })
    expect(normalizeAddress('localhost:5173')).toEqual({
      kind: 'url',
      url: 'http://localhost:5173/',
    })
    expect(normalizeAddress('127.0.0.1:3000/app')).toEqual({
      kind: 'url',
      url: 'http://127.0.0.1:3000/app',
    })
    expect(normalizeAddress('[::1]:8080')).toEqual({
      kind: 'url',
      url: 'http://[::1]:8080/',
    })
  })

  it('keeps explicit http and https URLs', () => {
    expect(normalizeAddress('https://example.com/path')).toEqual({
      kind: 'url',
      url: 'https://example.com/path',
    })
    expect(normalizeAddress('http://example.com')).toEqual({
      kind: 'url',
      url: 'http://example.com/',
    })
  })

  it('prefixes bare domains with https', () => {
    expect(normalizeAddress('example.com')).toEqual({
      kind: 'url',
      url: 'https://example.com/',
    })
    expect(normalizeAddress('docs.example.com/guide')).toEqual({
      kind: 'url',
      url: 'https://docs.example.com/guide',
    })
  })

  it('searches when the text has spaces or no dot', () => {
    expect(normalizeAddress('hello world')).toEqual({
      kind: 'search',
      query: 'hello world',
      url: 'https://www.google.com/search?q=hello%20world',
    })
    expect(normalizeAddress('nodot')).toEqual({
      kind: 'search',
      query: 'nodot',
      url: 'https://www.google.com/search?q=nodot',
    })
  })

  it('refuses non-http schemes and empty or oversized input', () => {
    expect(normalizeAddress('javascript:alert(1)')).toEqual({
      kind: 'refuse',
      reason: 'scheme not allowed',
    })
    expect(normalizeAddress('data:text/html,hi')).toEqual({
      kind: 'refuse',
      reason: 'scheme not allowed',
    })
    expect(normalizeAddress('file:///tmp/x')).toEqual({
      kind: 'refuse',
      reason: 'scheme not allowed',
    })
    expect(normalizeAddress('   ')).toEqual({ kind: 'refuse', reason: 'empty' })
    expect(normalizeAddress('a'.repeat(BROWSER_INPUT_MAX + 1))).toEqual({
      kind: 'refuse',
      reason: 'too long',
    })
  })
})

describe('displayHost', () => {
  it('returns the host for http(s) URLs', () => {
    expect(displayHost('https://localhost:5173/clean-v4')).toBe('localhost:5173')
    expect(displayHost('not a url')).toBe('not a url')
  })
})
