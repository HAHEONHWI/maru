import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import type { MaruBridge } from '../../shared/bridge'
import type { ConnectionApi } from '../../shared/connection'
import type { JobsApi } from '../../shared/jobs'
import type { MemoryApi } from '../../shared/memory'
import type { ModelAccountsApi } from '../../shared/model-accounts'
import type { WorkspaceLayoutApi } from '../../shared/workspace-layout'
import type { AssistantState, AssistantStore } from './store'

export type AssistantEnvironment = {
  store: AssistantStore
  platform: string
  versions: MaruBridge['versions'] | null
  hasApprovals: boolean
  connection: ConnectionApi | null
  memory: MemoryApi | null
  jobs: JobsApi | null
  workers: JobsApi | null
  modelAccounts: ModelAccountsApi | null
  workspaceLayout: WorkspaceLayoutApi | null
}

export const AssistantContext = createContext<AssistantEnvironment | null>(null)

export function useAssistant(): AssistantEnvironment {
  const environment = useContext(AssistantContext)
  if (!environment) throw new Error('useAssistant needs an AssistantContext provider')
  return environment
}

export function useAssistantState(): AssistantState {
  const { store } = useAssistant()
  return useSyncExternalStore(store.subscribe, store.getState)
}

export function useNow(live: boolean, intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!live) return
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs)
    return () => window.clearInterval(timer)
  }, [live, intervalMs])
  return now
}

export const PortalContainer = createContext<HTMLElement | null>(null)

/** Where menus, dialogs, and tooltips mount, so the panel's scoped styles still reach them. */
export function usePortalContainer(): HTMLElement | null {
  return useContext(PortalContainer)
}

export const AGENT_SHORTCUT_COUNT = 9

function isMac(platform: string): boolean {
  return platform === 'darwin'
}

export function hasModifier(event: KeyboardEvent | ReactKeyboardEvent, platform: string): boolean {
  return isMac(platform) ? event.metaKey : event.ctrlKey
}

export function shortcutLabel(platform: string, key: string): string {
  return isMac(platform) ? `⌘${key}` : `Ctrl+${key}`
}
