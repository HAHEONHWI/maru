import { describe, expect, it } from 'vitest'
import { parseInboundMediaId, parseLocalFilePath } from './local-files'

describe('parseLocalFilePath', () => {
  it('accepts absolute unix paths', () => {
    expect(parseLocalFilePath('/tmp/shot.png')).toBe('/tmp/shot.png')
  })

  it('accepts file URLs', () => {
    expect(parseLocalFilePath('file:///tmp/shot.png')).toBe('/tmp/shot.png')
  })

  it('rejects relative paths, empty values, and media refs', () => {
    expect(parseLocalFilePath('shot.png')).toBeNull()
    expect(parseLocalFilePath('')).toBeNull()
    expect(parseLocalFilePath('media://inbound/shot---1.png')).toBeNull()
    expect(parseLocalFilePath('https://example.com/a.png')).toBeNull()
    expect(parseLocalFilePath('/tmp/has\0null.png')).toBeNull()
  })
})

describe('parseInboundMediaId', () => {
  it('reads the stored file id from a Gateway inbound media ref', () => {
    expect(parseInboundMediaId('media://inbound/shot---1.png')).toBe('shot---1.png')
    expect(
      parseInboundMediaId('media://inbound/Screenshot 2026-11-18 at 7.33.20 PM---ab12.png'),
    ).toBe('Screenshot 2026-11-18 at 7.33.20 PM---ab12.png')
    expect(parseInboundMediaId('media://inbound/a%20b.png')).toBe('a b.png')
  })

  it('rejects other buckets, nested ids, and non-media values', () => {
    expect(parseInboundMediaId('media://outbound/shot.png')).toBeNull()
    expect(parseInboundMediaId('media://inbound/../openclaw.json')).toBeNull()
    expect(parseInboundMediaId('media://inbound/a/b.png')).toBeNull()
    expect(parseInboundMediaId('media://inbound/a%2Fb.png')).toBeNull()
    expect(parseInboundMediaId('media://inbound/..')).toBeNull()
    expect(parseInboundMediaId('media://inbound/')).toBeNull()
    expect(parseInboundMediaId('media://inbound/a.png?x=1')).toBeNull()
    expect(parseInboundMediaId('/tmp/shot.png')).toBeNull()
    expect(parseInboundMediaId(42)).toBeNull()
  })
})
