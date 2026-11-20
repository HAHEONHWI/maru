import type { AgentAppearanceApi } from '../../shared/agent-appearance'
import type { AssistantApi } from '../../shared/assistant'
import type { MaruBridge } from '../../shared/bridge'
import type { ConnectionApi } from '../../shared/connection'
import type { WorkersApi } from '../../shared/jobs'
import type { MemoryApi } from '../../shared/memory'
import type { ModelAccountsApi } from '../../shared/model-accounts'
import type { ServerConnectorsApi } from '../../shared/server-connectors'
import type { ServerSettingsApi } from '../../shared/server-settings'
import type { SubscriptionsApi } from '../../shared/subscriptions'
import {
  createDefaultWorkspaceLayout,
  WORKSPACE_LAYOUT_VERSION,
  type WorkspaceLayoutApi,
  type WorkspaceLayoutDocument,
} from '../../shared/workspace-layout'
import { agentAppearanceStore, createFakeAgentAppearanceApi } from './agentAppearance'
import { startClientPrefs } from './clientPrefs'

export type ResolvedEnvironment = {
  api: AssistantApi
  platform: string
  versions: MaruBridge['versions'] | null
  /** Approvals talk to the main process directly, so they need the preload bridge. */
  hasApprovals: boolean
  connection: ConnectionApi | null
  memory: MemoryApi | null
  workers: WorkersApi | null
  modelAccounts: ModelAccountsApi | null
  subscriptions: SubscriptionsApi | null
  serverSettings: ServerSettingsApi | null
  serverConnectors: ServerConnectorsApi | null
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
        version: WORKSPACE_LAYOUT_VERSION,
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
    if (bridge.clientPrefs) startClientPrefs(bridge.clientPrefs)
    return {
      api: bridge.assistant,
      platform: bridge.platform,
      versions: bridge.versions,
      hasApprovals,
      connection: bridge.connection,
      memory: bridge.memory,
      workers: bridge.workers,
      modelAccounts: bridge.modelAccounts,
      subscriptions: bridge.subscriptions,
      serverSettings: bridge.serverSettings,
      serverConnectors: bridge.serverConnectors,
      agentAppearance: bridge.agentAppearance,
      workspaceLayout: bridge.workspaceLayout,
    }
  }
  const [
    { createFakeAssistant },
    { createFakeMemory },
    { createFakeJobs },
    { createFakeModelAccounts },
    { createFakeSubscriptions },
    { createFakeConnectors },
    { createFakeConnection, fakeConnectionState, fakeServerStatus },
  ] = await Promise.all([
    import('./fake'),
    import('./fakeMemory'),
    import('./fakeJobs'),
    import('./fakeModelAccounts'),
    import('./fakeSubscriptions'),
    import('./fakeConnectors'),
    import('./fakeConnection'),
  ])
  const agentAppearance = createFakeAgentAppearanceApi()
  agentAppearanceStore.use(agentAppearance)
  return {
    api: createFakeAssistant({
      longThread: Number(query.get('fakeLong')) || 0,
      importedHistory: query.get('fakeImported') === '1',
      groupThread: query.get('fakeGroup') === '1',
      serverBot: query.get('fakeServer') === '1',
      server: fakeServerStatus(query),
    }),
    platform: bridge?.platform ?? (navigator.userAgent.includes('Mac') ? 'darwin' : 'linux'),
    versions: bridge?.versions ?? null,
    hasApprovals,
    connection: createFakeConnection(fakeConnectionState(query)),
    memory: createFakeMemory(),
    workers: createFakeJobs(),
    modelAccounts: createFakeModelAccounts(),
    subscriptions: createFakeSubscriptions({ empty: query.get('fakeSubscriptions') === 'empty' }),
    serverSettings: null,
    serverConnectors: query.get('fakeServer') === '1' ? createFakeConnectors() : null,
    agentAppearance,
    workspaceLayout: createFakeWorkspaceLayoutApi(),
  }
}
