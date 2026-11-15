import { describe, expect, it } from 'vitest'
import { parseRunId, runName } from './runs'

describe('parseRunId', () => {
  it.each([
    '20261115-1800-prompt',
    '20261115-1800-a',
    '20261115-1800-fix-ci-2',
    `20261115-1800-a${'b'.repeat(62)}`,
  ])('accepts %s', (raw) => {
    expect(parseRunId(raw)).toBe(raw)
  })

  it.each([
    ['too short a date', '2026115-1800-prompt'],
    ['no slug', '20261115-1800-'],
    ['slug starts with a dash', '20261115-1800--x'],
    ['uppercase', '20261115-1800-Prompt'],
    ['path traversal', '20261115-1800-x/../../etc'],
    ['dot segment', '..'],
    ['slug too long', `20261115-1800-a${'b'.repeat(63)}`],
    ['trailing newline', '20261115-1800-prompt\n'],
    ['space', '20261115-1800-a b'],
  ])('rejects %s', (_name, raw) => {
    expect(parseRunId(raw)).toBeNull()
  })

  it.each([undefined, null, 42, {}, ['20261115-1800-prompt']])('rejects non-string %j', (raw) => {
    expect(parseRunId(raw)).toBeNull()
  })
})

describe('runName', () => {
  it('is the slug after the timestamp', () => {
    const id = parseRunId('20261115-1800-fix-ci')
    expect(id && runName(id)).toBe('fix-ci')
  })
})
