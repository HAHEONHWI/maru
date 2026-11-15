import type { RunState } from '../../shared/runs'

/** What disk and tmux say about a run that has `started_at`. */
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
