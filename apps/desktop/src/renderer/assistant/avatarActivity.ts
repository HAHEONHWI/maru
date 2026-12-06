import type { Run } from '../../shared/assistant'
import { useAssistantSelector } from './context'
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
  return useAssistantSelector((state) => botHasRunningTurn(Object.values(state.runs), agentId))
}

export function botPresence(
  agent: { readonly activity: string | null },
  working: boolean,
): string | null {
  if (agent.activity) return agent.activity
  if (working) return t('sidebar.working')
  return null
}
