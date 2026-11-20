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
import type { WorkersApi } from '../../shared/jobs'
import type { MemoryApi } from '../../shared/memory'
import type { ModelAccountsApi } from '../../shared/model-accounts'
import type { ServerConnectorsApi } from '../../shared/server-connectors'
import type { ServerSettingsApi } from '../../shared/server-settings'
import type { SubscriptionsApi } from '../../shared/subscriptions'
import type { WorkspaceLayoutApi } from '../../shared/workspace-layout'
import type { AssistantState, AssistantStore } from './store'

export type AssistantEnvironment = {
  store: AssistantStore
  platform: string
  versions: MaruBridge['versions'] | null
  hasApprovals: boolean
  connection: ConnectionApi | null
  memory: MemoryApi | null
  workers: WorkersApi | null
  modelAccounts: ModelAccountsApi | null
  subscriptions?: SubscriptionsApi | null
  serverSettings?: ServerSettingsApi | null
  serverConnectors?: ServerConnectorsApi | null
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

/**
 * Subscribes to one part of the assistant state. The component re-renders only when the selected
 * value changes, so `select` must return a value that is stable while its inputs are (a field of
 * the state, not a freshly built object).
 */
export function useAssistantSelector<T>(select: (state: AssistantState) => T): T {
  const { store } = useAssistant()
  return useSyncExternalStore(store.subscribe, () => select(store.getState()))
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

export function botShortcutLabel(platform: string, slot: number): string {
  return isMac(platform) ? `⌘⌥${slot}` : `Ctrl+Alt+${slot}`
}
