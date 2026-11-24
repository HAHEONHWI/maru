import { describe, expect, it } from 'vitest'
import { titleFieldText } from './titleField'

describe('titleFieldText', () => {
  it('stores one NFC line', () => {
    const composed = '계획'
    const decomposed = composed.normalize('NFD')
    expect(decomposed).not.toBe(composed)
    expect(titleFieldText(`${decomposed}\r\n`)).toBe(composed)
    expect(titleFieldText('a\nb')).toBe('ab')
    expect(titleFieldText('Plan')).toBe('Plan')
  })
})
