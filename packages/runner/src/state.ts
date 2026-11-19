import type { RunState } from './model.js'

export interface RunFacts {
  readonly stopped: boolean

  readonly ended: boolean
  readonly hasResult: boolean
  readonly exitCode: 'absent' | 'zero' | 'nonzero'

  readonly windowAlive: boolean
}

export function computeRunState(facts: RunFacts): RunState {
  if (facts.stopped) return 'stopped'
  if (facts.ended || facts.hasResult) {
    return facts.hasResult && facts.exitCode !== 'nonzero' ? 'succeeded' : 'failed'
  }
  return facts.windowAlive ? 'running' : 'interrupted'
}
