import { describe, expect, it } from 'vitest'
import {
  isRemoteMedia,
  parseLocalFilePath,
  parseServerMediaRef,
  serverMediaRef,
} from './local-files'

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

describe('parseServerMediaRef', () => {
  const id = 'f'.repeat(64)

  it('reads a media id', () => {
    expect(serverMediaRef(id)).toBe(`media://${id}`)
    expect(parseServerMediaRef(`media://${id}`)).toBe(id)
    expect(parseServerMediaRef('media://inbound/a.png')).toBeNull()
    expect(parseServerMediaRef(`media://${id.toUpperCase()}`)).toBeNull()
    expect(parseServerMediaRef(`media://${id}/x`)).toBeNull()
    expect(isRemoteMedia(`media://${id}`)).toBe(true)
    expect(isRemoteMedia('media://inbound/a.png')).toBe(false)
    expect(isRemoteMedia('/tmp/a.png')).toBe(false)
  })
})
