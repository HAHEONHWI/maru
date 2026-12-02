import { useEffect, useLayoutEffect, useSyncExternalStore } from 'react'
import {
  avatarColor,
  resolveAgentAppearance,
  type AgentAppearanceApi,
  type AgentAppearanceMap,
  type AgentAppearanceOverride,
  type ResolvedAgentAppearance,
} from '../../shared/agent-appearance'
import type { Agent } from '../../shared/assistant'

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
  resolve(agentId: string, agentName: string): ResolvedAgentAppearance {
    return resolveAgentAppearance(agentId, agentName, current[agentId])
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

export function useAgentAppearanceSync(enabled = true): void {
  useEffect(() => {
    if (!enabled) return
    let active = true
    let stop: (() => void) | undefined
    void agentAppearanceStore.start().then(
      (unsubscribe) => {
        if (active) stop = unsubscribe
        else unsubscribe()
      },
      () => undefined,
    )
    return () => {
      active = false
      stop?.()
    }
  }, [enabled])
}

export function useResolvedAppearance(agentId: string, agentName: string): ResolvedAgentAppearance {
  const map = useSyncExternalStore(
    agentAppearanceStore.subscribe,
    agentAppearanceStore.getMap,
    agentAppearanceStore.getMap,
  )
  return resolveAgentAppearance(agentId, agentName, map[agentId])
}

function contrastOn(hex: string): string {
  const channel = (offset: number) => {
    const value = parseInt(hex.slice(offset, offset + 2), 16) / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  }
  const luminance = 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5)
  return luminance > 0.19 ? 'var(--ink-dark)' : 'var(--ink-light)'
}

export function useBotAccent(agent: Pick<Agent, 'id' | 'name'> | null): void {
  const appearance = useResolvedAppearance(agent?.id ?? '', agent?.name ?? '')
  const accent = agent ? avatarColor(appearance.colorSlot).body : null
  useLayoutEffect(() => {
    if (!accent) return
    const style = document.documentElement.style
    style.setProperty('--accent', accent)
    style.setProperty('--on-accent', contrastOn(accent))
    return () => {
      style.removeProperty('--accent')
      style.removeProperty('--on-accent')
    }
  }, [accent])
}
