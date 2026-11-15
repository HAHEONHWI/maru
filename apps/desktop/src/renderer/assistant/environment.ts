import type { AgentAppearanceApi } from '../../shared/agent-appearance'
import type { AssistantApi } from '../../shared/assistant'
import type { MaruBridge } from '../../shared/bridge'
import type { ConnectionApi } from '../../shared/connection'
import { agentAppearanceStore, createFakeAgentAppearanceApi } from './agentAppearance'

export type ResolvedEnvironment = {
  api: AssistantApi
  platform: string
  versions: MaruBridge['versions'] | null
  /** Approvals talk to the main process directly, so they need the preload bridge. */
  hasApprovals: boolean
  /** Gateway connection settings live in the main process, so the browser preview has none. */
  connection: ConnectionApi | null
  agentAppearance: AgentAppearanceApi
}

/**
 * Uses the preload bridge when it exists. Falls back to synthetic data when the
 * bridge is missing (plain browser) or the URL asks for it with ?fake=1.
 */
export async function resolveEnvironment(): Promise<ResolvedEnvironment> {
  const bridge = (window as { maru?: MaruBridge }).maru
  const wantsFake = new URLSearchParams(window.location.search).get('fake') === '1'
  const hasApprovals = bridge?.approvals !== undefined
  if (bridge?.assistant && !wantsFake) {
    agentAppearanceStore.use(bridge.agentAppearance)
    return {
      api: bridge.assistant,
      platform: bridge.platform,
      versions: bridge.versions,
      hasApprovals,
      connection: bridge.connection,
      agentAppearance: bridge.agentAppearance,
    }
  }
  const { createFakeAssistant } = await import('./fake')
  const agentAppearance = createFakeAgentAppearanceApi()
  agentAppearanceStore.use(agentAppearance)
  return {
    api: createFakeAssistant(),
    platform: bridge?.platform ?? (navigator.userAgent.includes('Mac') ? 'darwin' : 'linux'),
    versions: bridge?.versions ?? null,
    hasApprovals,
    connection: null,
    agentAppearance,
  }
}
