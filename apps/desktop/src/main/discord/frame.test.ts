import { describe, expect, it } from 'vitest'
import { createFrameDecoder, encodeFrame, OP_FRAME, OP_HANDSHAKE } from './frame'

describe('Discord IPC frames', () => {
  it('round-trips a frame and accepts it in pieces', () => {
    const encoded = encodeFrame(OP_HANDSHAKE, { v: 1, client_id: 'app' })
    const decode = createFrameDecoder()
    expect(decode(encoded.subarray(0, 3))).toEqual([])
    expect(decode(encoded.subarray(3, 8))).toEqual([])
    expect(decode(encoded.subarray(8))).toEqual([
      { op: OP_HANDSHAKE, payload: { v: 1, client_id: 'app' } },
    ])
  })

  it('reads two frames from one chunk', () => {
    const chunk = Buffer.concat([
      encodeFrame(OP_HANDSHAKE, { v: 1 }),
      encodeFrame(OP_FRAME, { cmd: 'SET_ACTIVITY' }),
    ])
    expect(createFrameDecoder()(chunk)).toEqual([
      { op: OP_HANDSHAKE, payload: { v: 1 } },
      { op: OP_FRAME, payload: { cmd: 'SET_ACTIVITY' } },
    ])
  })

  it('rejects a frame that is not JSON or is too large', () => {
    const broken = Buffer.alloc(8)
    broken.writeUInt32LE(OP_FRAME, 0)
    broken.writeUInt32LE(2, 4)
    expect(() => createFrameDecoder()(Buffer.concat([broken, Buffer.from('{{')]))).toThrow(
      'not JSON',
    )

    const huge = Buffer.alloc(8)
    huge.writeUInt32LE(OP_FRAME, 0)
    huge.writeUInt32LE(1024 * 1024 + 1, 4)
    expect(() => createFrameDecoder()(huge)).toThrow('too large')
  })
})
