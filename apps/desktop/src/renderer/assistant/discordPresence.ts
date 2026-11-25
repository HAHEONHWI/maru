import { useSyncExternalStore } from 'react'
import {
  type DiscordPresenceApi,
  type DiscordPresenceSettings,
  type DiscordPresenceSnapshot,
} from '../../shared/discord-presence'

const HIDDEN: DiscordPresenceSnapshot = { available: false, enabled: false }

let api: DiscordPresenceApi | null = null
let current: DiscordPresenceSnapshot = HIDDEN
const listeners = new Set<() => void>()

function publish(next: DiscordPresenceSnapshot): void {
  current = next
  for (const listener of listeners) listener()
}

export const discordPresenceStore = {
  get: (): DiscordPresenceSnapshot => current,
  subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  start(bridge: DiscordPresenceApi | undefined = window.maru?.discord): () => void {
    if (!bridge) return () => undefined
    api = bridge
    let live = true
    void api.get().then((snapshot) => {
      if (live) publish(snapshot)
    })
    const stop = api.onChange((snapshot) => {
      if (live) publish(snapshot)
    })
    return () => {
      live = false
      stop()
    }
  },
  async save(next: DiscordPresenceSettings): Promise<void> {
    const bridge = api
    if (!bridge) return
    const previous = current
    publish({ ...current, enabled: next.enabled })
    try {
      publish(await bridge.save(next))
    } catch {
      publish(previous)
    }
  },
}

export function useDiscordPresence(): DiscordPresenceSnapshot {
  return useSyncExternalStore(
    discordPresenceStore.subscribe,
    discordPresenceStore.get,
    discordPresenceStore.get,
  )
}
