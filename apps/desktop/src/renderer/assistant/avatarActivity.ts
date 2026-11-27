import type { Run } from '../../shared/assistant'
import { useAssistantState } from './context'
import { t } from '../i18n'

export function botHasRunningTurn(
  runs: Iterable<Pick<Run, 'agentId' | 'state'>>,
  agentId: string,
): boolean {
  for (const run of runs) {
    if (run.agentId === agentId && run.state === 'running') return true
  }
  return false
}

export function useBotWorking(agentId: string): boolean {
  const { runs } = useAssistantState()
  return botHasRunningTurn(Object.values(runs), agentId)
}

export function botPresence(
  agent: { readonly activity: string | null },
  working: boolean,
): string | null {
  if (agent.activity) return agent.activity
  if (working) return t('sidebar.working')
  return null
}
