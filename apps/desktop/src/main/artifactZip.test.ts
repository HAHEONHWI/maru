import { crc32 } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { zipStore } from './artifactZip'

const LOCAL = 0x04034b50
const EOCD = 0x06054b50

function readStore(bytes: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const files = new Map<string, Uint8Array>()
  let offset = 0
  while (offset + 30 <= bytes.byteLength) {
    if (view.getUint32(offset, true) !== LOCAL) break
    expect(view.getUint16(offset + 6, true)).toBe(0x0800)
    expect(view.getUint16(offset + 8, true)).toBe(0)
    const storedCrc = view.getUint32(offset + 14, true)
    const size = view.getUint32(offset + 18, true)
    const nameLength = view.getUint16(offset + 26, true)
    const extraLength = view.getUint16(offset + 28, true)
    const nameStart = offset + 30
    const name = new TextDecoder().decode(bytes.subarray(nameStart, nameStart + nameLength))
    const dataStart = nameStart + nameLength + extraLength
    const data = bytes.slice(dataStart, dataStart + size)
    expect(crc32(data) >>> 0).toBe(storedCrc)
    files.set(name, data)
    offset = dataStart + size
  }
  expect(view.getUint32(bytes.byteLength - 22, true)).toBe(EOCD)
  expect(view.getUint16(bytes.byteLength - 12, true)).toBe(files.size)
  expect(view.getUint16(bytes.byteLength - 2, true)).toBe(0)
  return files
}

describe('zipStore', () => {
  it('stores each file and repeats the same bytes', () => {
    const entries = [
      { path: 'index.html', bytes: new TextEncoder().encode('<p>hi</p>') },
      { path: 'js/app.js', bytes: new TextEncoder().encode('var n = 1') },
      { path: 'empty.txt', bytes: new Uint8Array() },
    ]
    const zip = zipStore(entries)
    const read = readStore(zip)
    expect(read.size).toBe(3)
    expect(new TextDecoder().decode(read.get('index.html'))).toBe('<p>hi</p>')
    expect(new TextDecoder().decode(read.get('js/app.js'))).toBe('var n = 1')
    expect(read.get('empty.txt')).toEqual(new Uint8Array())
    expect(zipStore(entries)).toEqual(zip)
  })

  it('refuses a path that leaves the folder', () => {
    for (const path of ['../secret', '/etc/passwd', 'a\\b', 'js/../../x', '']) {
      expect(() => zipStore([{ path, bytes: new Uint8Array([1]) }])).toThrow(
        'A zip path must stay inside the folder.',
      )
    }
  })
})
