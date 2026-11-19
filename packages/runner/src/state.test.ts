import { describe, expect, it } from 'vitest'
import { computeRunState, type RunFacts } from './state.js'

const base: RunFacts = {
  stopped: false,
  ended: false,
  hasResult: false,
  exitCode: 'absent',
  windowAlive: false,
}

describe('computeRunState', () => {
  it.each<[string, Partial<RunFacts>, string]>([
    ['stopped', { stopped: true }, 'stopped'],
    ['ended with result and no exit code', { ended: true, hasResult: true }, 'succeeded'],
    [
      'ended with result and exit code 0',
      { ended: true, hasResult: true, exitCode: 'zero' },
      'succeeded',
    ],
    ['ended without result', { ended: true, exitCode: 'zero' }, 'failed'],
    [
      'ended with result but nonzero exit',
      { ended: true, hasResult: true, exitCode: 'nonzero' },
      'failed',
    ],
    ['not ended, window alive', { windowAlive: true }, 'running'],
    ['not ended, window gone', {}, 'interrupted'],
  ])('%s → %s', (_name, facts, expected) => {
    expect(computeRunState({ ...base, ...facts })).toBe(expected)
  })

  it('stopped wins over every other row', () => {
    expect(computeRunState({ ...base, stopped: true, ended: true, hasResult: true })).toBe(
      'stopped',
    )
    expect(computeRunState({ ...base, stopped: true, windowAlive: true })).toBe('stopped')
  })

  it('an ended run never reads as running, even with its window still open', () => {
    expect(computeRunState({ ...base, ended: true, hasResult: true, windowAlive: true })).toBe(
      'succeeded',
    )
    expect(computeRunState({ ...base, ended: true, windowAlive: true })).toBe('failed')
  })

  it('a result without ended_at ends the run, even with its agent still open', () => {
    expect(computeRunState({ ...base, hasResult: true, windowAlive: true })).toBe('succeeded')
    expect(computeRunState({ ...base, hasResult: true })).toBe('succeeded')
    expect(computeRunState({ ...base, hasResult: true, exitCode: 'nonzero' })).toBe('failed')
  })
})
