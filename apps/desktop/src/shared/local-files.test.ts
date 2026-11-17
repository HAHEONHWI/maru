import { describe, expect, it } from 'vitest'
import { parseLocalFilePath } from './local-files'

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
