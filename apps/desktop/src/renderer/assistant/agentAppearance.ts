import { useSyncExternalStore } from 'react'
import {
  resolveAgentAppearance,
  type AgentAppearanceApi,
  type AgentAppearanceMap,
  type AgentAppearanceOverride,
  type ResolvedAgentAppearance,
} from '../../shared/agent-appearance'

type Listener = () => void

function createMemoryApi(initial: AgentAppearanceMap = {}): AgentAppearanceApi {
  let map = initial
  const listeners = new Set<(next: AgentAppearanceMap) => void>()
  return {
    async get() {
      return map
    },
    async set(agentId, override) {
      if (override === null || Object.keys(override).length === 0) {
        map = Object.fromEntries(Object.entries(map).filter(([id]) => id !== agentId))
      } else {
        map = { ...map, [agentId]: override }
      }
      for (const listener of listeners) listener(map)
      return map
    },
    onChange(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

let api: AgentAppearanceApi = createMemoryApi()
let current: AgentAppearanceMap = {}
const listeners = new Set<Listener>()

function notify() {
  for (const listener of listeners) listener()
}

export const agentAppearanceStore = {
  use(next: AgentAppearanceApi): void {
    api = next
  },
  getMap(): AgentAppearanceMap {
    return current
  },
  resolve(agentId: string, gatewayName: string): ResolvedAgentAppearance {
    return resolveAgentAppearance(agentId, gatewayName, current[agentId])
  },
  async set(agentId: string, override: AgentAppearanceOverride | null): Promise<void> {
    current = await api.set(agentId, override)
    notify()
  },
  subscribe(listener: Listener): () => void {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  async start(): Promise<() => void> {
    current = await api.get()
    notify()
    return api.onChange((map) => {
      current = map
      notify()
    })
  },
}

export function createFakeAgentAppearanceApi(): AgentAppearanceApi {
  return createMemoryApi()
}

export function useResolvedAppearance(
  agentId: string,
  gatewayName: string,
): ResolvedAgentAppearance {
  const map = useSyncExternalStore(
    agentAppearanceStore.subscribe,
    agentAppearanceStore.getMap,
    agentAppearanceStore.getMap,
  )
  return resolveAgentAppearance(agentId, gatewayName, map[agentId])
}
