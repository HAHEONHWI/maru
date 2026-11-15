import { describe, expect, it } from 'vitest'
import { INPUT_MAX_BYTES } from '../../shared/runs'
import { chunkInput } from './runTransport'

describe('chunkInput', () => {
  it('sends short input as one message', () => {
    expect(chunkInput('ls -la\r')).toEqual(['ls -la\r'])
  })

  it('keeps every chunk of a large paste under the bridge limit and loses nothing', () => {
    const paste = '한글 emoji 👨‍👩‍👧 '.repeat(20_000)
    const chunks = chunkInput(paste)
    expect(chunks.length).toBeGreaterThan(1)
    expect(chunks.join('')).toBe(paste)
    const bytes = (text: string) => new TextEncoder().encode(text).length
    for (const chunk of chunks) expect(bytes(chunk)).toBeLessThanOrEqual(INPUT_MAX_BYTES)
  })

  it('never splits a surrogate pair', () => {
    const chunks = chunkInput('a😀b', 2)
    expect(chunks).toEqual(['a', '😀', 'b'])
  })
})
