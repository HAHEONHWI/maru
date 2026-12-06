import { useEffect, useLayoutEffect, useSyncExternalStore, type CSSProperties } from 'react'
import {
  avatarColor,
  resolveBotAppearance,
  type BotAppearanceApi,
  type BotAppearanceMap,
  type BotAppearanceOverride,
  type ResolvedBotAppearance,
} from '../../shared/bot-appearance'
import type { Agent } from '../../shared/assistant'

type Listener = () => void

function createMemoryApi(initial: BotAppearanceMap = {}): BotAppearanceApi {
  let map = initial
  const listeners = new Set<(next: BotAppearanceMap) => void>()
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

let api: BotAppearanceApi = createMemoryApi()
let current: BotAppearanceMap = {}
const listeners = new Set<Listener>()

function notify() {
  for (const listener of listeners) listener()
}

export const botAppearanceStore = {
  use(next: BotAppearanceApi): void {
    api = next
  },
  getMap(): BotAppearanceMap {
    return current
  },
  resolve(agentId: string, agentName: string): ResolvedBotAppearance {
    return resolveBotAppearance(agentId, agentName, current[agentId])
  },
  async set(agentId: string, override: BotAppearanceOverride | null): Promise<void> {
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

export function createFakeBotAppearanceApi(): BotAppearanceApi {
  return createMemoryApi()
}

export function useBotAppearanceSync(enabled = true): void {
  useEffect(() => {
    if (!enabled) return
    let active = true
    let stop: (() => void) | undefined
    void botAppearanceStore.start().then(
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

export function useBotAppearanceMap(): BotAppearanceMap {
  return useSyncExternalStore(
    botAppearanceStore.subscribe,
    botAppearanceStore.getMap,
    botAppearanceStore.getMap,
  )
}

export function useResolvedAppearance(agentId: string, agentName: string): ResolvedBotAppearance {
  return resolveBotAppearance(agentId, agentName, useBotAppearanceMap()[agentId])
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

export function useBotAccentStyle(
  agentId: string | null | undefined,
  agentName?: string,
): CSSProperties | undefined {
  const appearance = useResolvedAppearance(agentId ?? '', agentName ?? agentId ?? '')
  if (!agentId) return undefined
  const accent = avatarColor(appearance.colorSlot).body
  return { '--accent': accent, '--on-accent': contrastOn(accent) } as CSSProperties
}
