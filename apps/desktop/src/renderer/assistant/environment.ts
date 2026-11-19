import type { AgentAppearanceApi } from '../../shared/agent-appearance'
import type { AssistantApi } from '../../shared/assistant'
import type { MaruBridge } from '../../shared/bridge'
import type { ConnectionApi } from '../../shared/connection'
import { groupSessionKey } from '../../shared/groups'
import type { WorkersApi } from '../../shared/jobs'
import type { MemoryApi } from '../../shared/memory'
import type { ModelAccountsApi } from '../../shared/model-accounts'
import {
  createDefaultWorkspaceLayout,
  type WorkspaceLayoutApi,
  type WorkspaceLayoutDocument,
} from '../../shared/workspace-layout'
import { agentAppearanceStore, createFakeAgentAppearanceApi } from './agentAppearance'
import { saveBotGroups } from './groups'

export type ResolvedEnvironment = {
  api: AssistantApi
  platform: string
  versions: MaruBridge['versions'] | null
  /** Approvals talk to the main process directly, so they need the preload bridge. */
  hasApprovals: boolean
  /** Gateway connection settings live in the main process, so the browser preview has none. */
  connection: ConnectionApi | null
  memory: MemoryApi | null
  workers: WorkersApi | null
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
 * `&fakeLong=600` adds a 600-message chat for the benchmark (scripts/bench-desktop.mjs).
 */
export async function resolveEnvironment(): Promise<ResolvedEnvironment> {
  const bridge = (window as { maru?: MaruBridge }).maru
  const query = new URLSearchParams(window.location.search)
  const wantsFake = query.get('fake') === '1'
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
      workers: bridge.workers,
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
  const groupThread = query.get('fakeGroup') === '1'
  if (groupThread) {
    const now = Date.now()
    saveBotGroups([
      {
        id: 'desk',
        name: 'Desk',
        coordinatorId: 'chief',
        memberIds: ['chief', 'research'],
        sessionKey: groupSessionKey('chief', 'desk'),
        createdAt: now,
        updatedAt: now,
      },
    ])
  }
  return {
    api: createFakeAssistant({
      longThread: Number(query.get('fakeLong')) || 0,
      groupThread,
    }),
    platform: bridge?.platform ?? (navigator.userAgent.includes('Mac') ? 'darwin' : 'linux'),
    versions: bridge?.versions ?? null,
    hasApprovals,
    connection: null,
    memory: createFakeMemory(),
    workers: createFakeJobs(),
    modelAccounts: createFakeModelAccounts(),
    agentAppearance,
    workspaceLayout: createFakeWorkspaceLayoutApi(),
  }
}
