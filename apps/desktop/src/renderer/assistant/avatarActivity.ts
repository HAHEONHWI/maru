import type { Run } from '../../shared/assistant'
import { useAssistantState } from './context'

/** True while this bot has a turn the app has received as a running run. */
export function botHasRunningTurn(
  runs: Iterable<Pick<Run, 'agentId' | 'state'>>,
  agentId: string,
): boolean {
  for (const run of runs) {
    if (run.agentId === agentId && run.state === 'running') return true
  }
  return false
}

/** Subscribes to whether this bot currently has a running turn. */
export function useBotWorking(agentId: string): boolean {
  const { runs } = useAssistantState()
  return botHasRunningTurn(Object.values(runs), agentId)
}

/** Spoken status. Idle says nothing; a running turn says Working unless a live action is set. */
export function botPresence(
  agent: { readonly activity: string | null },
  working: boolean,
): string | null {
  if (agent.activity) return agent.activity
  if (working) return 'Working'
  return null
}
