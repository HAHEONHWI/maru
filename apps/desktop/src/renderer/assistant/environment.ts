import type { AssistantApi } from '../../shared/assistant'
import type { MaruBridge } from '../../shared/bridge'

export type ResolvedEnvironment = {
  api: AssistantApi
  platform: string
  versions: MaruBridge['versions'] | null
  /** Approvals talk to the main process directly, so they need the preload bridge. */
  hasApprovals: boolean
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
    return {
      api: bridge.assistant,
      platform: bridge.platform,
      versions: bridge.versions,
      hasApprovals,
    }
  }
  const { createFakeAssistant } = await import('./fake')
  return {
    api: createFakeAssistant(),
    platform: bridge?.platform ?? (navigator.userAgent.includes('Mac') ? 'darwin' : 'linux'),
    versions: bridge?.versions ?? null,
    hasApprovals,
  }
}
