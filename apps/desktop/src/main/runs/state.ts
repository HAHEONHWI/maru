import type { RunState } from '../../shared/runs'

export interface RunFacts {
  readonly stopped: boolean
  readonly ended: boolean
  readonly hasResult: boolean
  readonly exitCode: 'absent' | 'zero' | 'nonzero'
  /**
   * The run directory convention records no wrapper pid yet, so window
   * liveness is the only liveness signal the desktop can observe.
   */
  readonly windowAlive: boolean
}

/** Spec 0005 state table, top-down, first match wins. */
export function computeRunState(facts: RunFacts): RunState {
  if (facts.stopped) return 'stopped'
  if (facts.ended) return facts.hasResult && facts.exitCode !== 'nonzero' ? 'succeeded' : 'failed'
  return facts.windowAlive ? 'running' : 'interrupted'
}
