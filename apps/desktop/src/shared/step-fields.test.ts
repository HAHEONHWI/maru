import { describe, expect, it } from 'vitest'
import { stepBodies } from './step-fields'

describe('stepBodies', () => {
  it('uses arguments as the input and the result as the output', () => {
    expect(
      stepBodies({
        summary: '42% used',
        arguments: '{"command":"df -h"}',
        result: '42% used\n/dev/disk',
      }),
    ).toEqual({ input: '{"command":"df -h"}', output: '42% used\n/dev/disk' })
  })

  it('falls back to the summary when a step has arguments but no result', () => {
    expect(stepBodies({ summary: '42% used', arguments: '{"command":"df -h"}' })).toEqual({
      input: '{"command":"df -h"}',
      output: '42% used',
    })
  })

  it('treats a JSON summary as arguments and does not repeat it as the result', () => {
    expect(stepBodies({ summary: '{"command":"ls"}', arguments: '{}' })).toEqual({
      input: '{"command":"ls"}',
      output: null,
    })
    expect(stepBodies({ summary: '{"command":"ls"}', result: 'notes' })).toEqual({
      input: '{"command":"ls"}',
      output: 'notes',
    })
  })

  it('keeps a plain summary as the result when no arguments were stored', () => {
    expect(stepBodies({ summary: '42% used' })).toEqual({ input: null, output: '42% used' })
    expect(stepBodies({ summary: '' })).toEqual({ input: null, output: null })
  })
})
