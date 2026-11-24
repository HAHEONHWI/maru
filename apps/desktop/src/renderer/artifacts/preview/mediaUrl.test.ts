import { describe, expect, it } from 'vitest'
import { previewImageSource, signedMediaUrl, type MediaSignature } from './mediaUrl'

const ID = 'ab'.repeat(32)

const SIGN: MediaSignature = {
  origin: 'https://example.com',
  device: 'desk',
  expires: 1_700_000_000,
  signature: 'c2ln',
}

describe('signedMediaUrl', () => {
  it('builds a GET /media query from the signature parts', () => {
    expect(signedMediaUrl(ID, SIGN)).toBe(
      `https://example.com/media/${ID}?device=desk&expires=1700000000&signature=c2ln`,
    )
  })

  it('refuses a bad id, origin, or signature', () => {
    expect(signedMediaUrl('abcd', SIGN)).toBeNull()
    expect(signedMediaUrl(ID, { ...SIGN, origin: 'file:///media' })).toBeNull()
    expect(signedMediaUrl(ID, { ...SIGN, signature: '  ' })).toBeNull()
  })
})

describe('previewImageSource', () => {
  it('signs a maru media address and passes http and data images through', () => {
    expect(previewImageSource(`maru://media/${ID}`, SIGN)).toBe(signedMediaUrl(ID, SIGN))
    expect(previewImageSource(`maru://media/${ID}`, null)).toBeNull()
    expect(previewImageSource('https://example.com/map.png', null)).toBe(
      'https://example.com/map.png',
    )
    expect(previewImageSource('data:image/svg+xml,abc', null)).toBe('data:image/svg+xml,abc')
    expect(previewImageSource('file:///map.png', null)).toBeNull()
  })
})
