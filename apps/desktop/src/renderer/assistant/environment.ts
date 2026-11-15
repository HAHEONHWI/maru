import type { AssistantApi } from '../../shared/assistant'
import type { MaruBridge } from '../../shared/bridge'

export type ResolvedEnvironment = {
  api: AssistantApi
  platform: string
  versions: MaruBridge['versions'] | null
}

/**
 * Uses the preload bridge when it exists. Falls back to synthetic data when the
 * bridge is missing (plain browser) or the URL asks for it with ?fake=1.
 */
export async function resolveEnvironment(): Promise<ResolvedEnvironment> {
  const bridge = (window as { maru?: MaruBridge }).maru
  const wantsFake = new URLSearchParams(window.location.search).get('fake') === '1'
  if (bridge?.assistant && !wantsFake) {
    return { api: bridge.assistant, platform: bridge.platform, versions: bridge.versions }
  }
  const { createFakeAssistant } = await import('./fake')
  return {
    api: createFakeAssistant(),
    platform: bridge?.platform ?? (navigator.userAgent.includes('Mac') ? 'darwin' : 'linux'),
    versions: bridge?.versions ?? null,
  }
}
