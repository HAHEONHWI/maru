export type ConnectAppsTarget = { view: 'connected' } | { connection: string }

type Listener = (target: ConnectAppsTarget | null) => void

let listener: Listener | null = null

export function bindConnectAppsNav(next: Listener): () => void {
  listener = next
  return () => {
    if (listener === next) listener = null
  }
}

export function requestOpenConnectApps(target: ConnectAppsTarget | null = null): boolean {
  if (!listener) return false
  listener(target)
  return true
}
