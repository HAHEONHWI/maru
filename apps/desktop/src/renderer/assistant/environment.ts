import type { AgentAppearanceApi } from '../../shared/agent-appearance'
import type { AssistantApi } from '../../shared/assistant'
import type { MaruBridge } from '../../shared/bridge'
import type { ConnectionApi } from '../../shared/connection'
import type { JobsApi } from '../../shared/jobs'
import type { MemoryApi } from '../../shared/memory'
import type { ModelAccountsApi } from '../../shared/model-accounts'
import {
  createDefaultWorkspaceLayout,
  type WorkspaceLayoutApi,
  type WorkspaceLayoutDocument,
} from '../../shared/workspace-layout'
import { agentAppearanceStore, createFakeAgentAppearanceApi } from './agentAppearance'

export type ResolvedEnvironment = {
  api: AssistantApi
  platform: string
  versions: MaruBridge['versions'] | null
  /** Approvals talk to the main process directly, so they need the preload bridge. */
  hasApprovals: boolean
  /** Gateway connection settings live in the main process, so the browser preview has none. */
  connection: ConnectionApi | null
  memory: MemoryApi | null
  jobs: JobsApi | null
  workers: JobsApi | null
  modelAccounts: ModelAccountsApi | null
  agentAppearance: AgentAppearanceApi
  workspaceLayout: WorkspaceLayoutApi
}

function createFakeWorkspaceLayoutApi(): WorkspaceLayoutApi {
  let document: WorkspaceLayoutDocument = createDefaultWorkspaceLayout()
  return {
    get: async () => ({ document, notice: null }),
    set: async (patch) => {
      document = {
        ...document,
        version: 1,
        tree: patch.tree,
        focusedPaneId: patch.focusedPaneId,
        maximizedPaneId: patch.maximizedPaneId,
        poppedOut: patch.poppedOut,
        paneZooms: patch.paneZooms,
      }
      return document
    },
  }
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
      memory: bridge.memory,
      jobs: bridge.workers ?? bridge.jobs,
      workers: bridge.workers ?? bridge.jobs,
      modelAccounts: bridge.modelAccounts,
      agentAppearance: bridge.agentAppearance,
      workspaceLayout: bridge.workspaceLayout,
    }
  }
  const [
    { createFakeAssistant },
    { createFakeMemory },
    { createFakeJobs },
    { createFakeModelAccounts },
  ] = await Promise.all([
    import('./fake'),
    import('./fakeMemory'),
    import('./fakeJobs'),
    import('./fakeModelAccounts'),
  ])
  const agentAppearance = createFakeAgentAppearanceApi()
  agentAppearanceStore.use(agentAppearance)
  const fakeWorkers = createFakeJobs()
  return {
    api: createFakeAssistant(),
    platform: bridge?.platform ?? (navigator.userAgent.includes('Mac') ? 'darwin' : 'linux'),
    versions: bridge?.versions ?? null,
    hasApprovals,
    connection: null,
    memory: createFakeMemory(),
    jobs: fakeWorkers,
    workers: fakeWorkers,
    modelAccounts: createFakeModelAccounts(),
    agentAppearance,
    workspaceLayout: createFakeWorkspaceLayoutApi(),
  }
}
