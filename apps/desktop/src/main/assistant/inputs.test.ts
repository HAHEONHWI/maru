import { describe, expect, it } from 'vitest'
import { parseSendInput } from './inputs'

const base = { sessionKey: 'agent:scout:main', text: 'Hello', attachments: [] }
const stored = { media: 'a'.repeat(64), name: 'clip.mov', type: 'video/quicktime', size: 900 }

describe('parseSendInput', () => {
  it('carries uploaded attachments, not file bytes', () => {
    expect(parseSendInput({ ...base, attachments: [stored] })).toEqual({
      ...base,
      attachments: [stored],
    })
    expect(parseSendInput({ ...base, files: [], attachments: undefined })).toBeNull()
  })

  it.each([
    { ...stored, media: 42 },
    { ...stored, size: -1 },
    { ...stored, name: '' },
    { name: 'clip.mov', mimeType: 'video/quicktime', data: new Uint8Array([1]) },
  ])('refuses a malformed attachment %#', (bad) => {
    expect(parseSendInput({ ...base, attachments: [bad] })).toBeNull()
  })

  it('keeps a well-formed client key', () => {
    const clientKey = '0f8c2b1e-0000-4000-8000-000000000001'
    expect(parseSendInput({ ...base, clientKey })).toMatchObject({ clientKey })
  })

  it.each(['', 'has space', '-leading', 'x'.repeat(129), 42])(
    'drops a malformed client key %j',
    (clientKey) => {
      expect(parseSendInput({ ...base, clientKey })).not.toHaveProperty('clientKey')
    },
  )
})
