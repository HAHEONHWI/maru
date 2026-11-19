import { useSyncExternalStore } from 'react'
import {
  NOTIFICATION_DEFAULTS,
  withAgentMuted,
  withGroupMuted,
  type NotificationSettings,
  type NotificationsApi,
} from '../../shared/notifications'

/** Keeps settings in memory when there is no main process (browser preview, tests). */
function createMemoryApi(): NotificationsApi {
  let settings = NOTIFICATION_DEFAULTS
  const listeners = new Set<(next: NotificationSettings) => void>()
  return {
    get: async () => settings,
    async save(next) {
      settings = next
      for (const listener of listeners) listener(settings)
      return settings
    },
    onChange(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

let api: NotificationsApi = createMemoryApi()
let current: NotificationSettings = NOTIFICATION_DEFAULTS
const listeners = new Set<() => void>()

function publish(next: NotificationSettings): void {
  current = next
  for (const listener of listeners) listener()
}

export const notificationSettingsStore = {
  get: (): NotificationSettings => current,
  subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  /** Loads the saved settings and follows changes made in other windows. */
  start(bridge: NotificationsApi | undefined = window.maru?.notifications): () => void {
    if (bridge) api = bridge
    let live = true
    void api.get().then((settings) => {
      if (live) publish(settings)
    })
    const stop = api.onChange(publish)
    return () => {
      live = false
      stop()
    }
  },
  /** Shows the change at once and settles on what the main process saved. */
  async save(next: NotificationSettings): Promise<void> {
    publish(next)
    try {
      publish(await api.save(next))
    } catch {
      publish(await api.get())
    }
  },
}

export function useNotificationSettings(): NotificationSettings {
  return useSyncExternalStore(
    notificationSettingsStore.subscribe,
    notificationSettingsStore.get,
    notificationSettingsStore.get,
  )
}

export function setAgentMuted(agentId: string, muted: boolean): Promise<void> {
  return notificationSettingsStore.save(withAgentMuted(current, agentId, muted))
}

export function setGroupMuted(sessionKey: string, muted: boolean): Promise<void> {
  return notificationSettingsStore.save(withGroupMuted(current, sessionKey, muted))
}
