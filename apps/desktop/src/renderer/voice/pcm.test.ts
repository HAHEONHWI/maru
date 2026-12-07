import { describe, expect, it } from 'vitest'
import { createPcmChunker } from './pcm'

function samples(bytes: Uint8Array): number[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return Array.from({ length: bytes.byteLength / 2 }, (_, index) => view.getInt16(index * 2, true))
}

describe('PCM chunker', () => {
  it('turns float samples into signed 16-bit little-endian, clipping out-of-range values', () => {
    const chunker = createPcmChunker(6)
    const [chunk] = chunker.push(Float32Array.of(0, 1, -1, 0.5, 2, -3))
    expect(chunk && Array.from(chunk.subarray(0, 4))).toEqual([0, 0, 0xff, 0x7f])
    expect(chunk && samples(chunk)).toEqual([0, 32_767, -32_768, 16_384, 32_767, -32_768])
  })

  it('hands out full chunks as they fill and the rest on flush', () => {
    const chunker = createPcmChunker(4)
    expect(chunker.push(Float32Array.of(0.1, 0.1, 0.1))).toEqual([])
    const full = chunker.push(Float32Array.of(0.1, 0.2, 0.2, 0.2, 0.2, 0.3))
    expect(full.map((chunk) => chunk.byteLength)).toEqual([8, 8])
    const rest = chunker.flush()
    expect(rest && samples(rest)).toEqual([Math.round(0.3 * 0x7fff)])
    expect(chunker.flush()).toBeNull()
  })
})
