import { describe, expect, it } from 'vitest'
import { parseSendInput } from './inputs'

const base = { sessionKey: 'agent:scout:main', text: 'Hello', files: [] }

describe('parseSendInput', () => {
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
