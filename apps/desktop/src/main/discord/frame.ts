export const OP_HANDSHAKE = 0
export const OP_FRAME = 1
export const OP_CLOSE = 2
export const OP_PING = 3
export const OP_PONG = 4

const HEADER_BYTES = 8
const MAX_FRAME_BYTES = 1024 * 1024

export type IpcFrame = {
  op: number
  payload: unknown
}

export function encodeFrame(op: number, payload: unknown): Buffer {
  const body = Buffer.from(JSON.stringify(payload), 'utf8')
  const header = Buffer.alloc(HEADER_BYTES)
  header.writeUInt32LE(op, 0)
  header.writeUInt32LE(body.length, 4)
  return Buffer.concat([header, body])
}

export function createFrameDecoder(): (chunk: Buffer) => IpcFrame[] {
  let buffer = Buffer.alloc(0)
  return (chunk) => {
    buffer = Buffer.concat([buffer, chunk])
    const frames: IpcFrame[] = []
    while (buffer.length >= HEADER_BYTES) {
      const op = buffer.readUInt32LE(0)
      const length = buffer.readUInt32LE(4)
      if (length > MAX_FRAME_BYTES) {
        buffer = Buffer.alloc(0)
        throw new Error('Discord frame is too large.')
      }
      if (buffer.length < HEADER_BYTES + length) break
      const body = buffer.subarray(HEADER_BYTES, HEADER_BYTES + length)
      buffer = buffer.subarray(HEADER_BYTES + length)
      let payload: unknown
      try {
        payload = JSON.parse(body.toString('utf8'))
      } catch {
        buffer = Buffer.alloc(0)
        throw new Error('Discord frame is not JSON.')
      }
      frames.push({ op, payload })
    }
    return frames
  }
}
