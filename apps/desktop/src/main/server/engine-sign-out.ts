import type { SubscriptionEngine } from '../../shared/subscriptions'

export function engineSignOutParams(
  engine: SubscriptionEngine,
  deviceId: string,
  disconnectKey: string,
  removeKey: string,
) {
  return {
    disconnect: { device: deviceId, name: engine, key: disconnectKey },
    remove: { id: `engine:${engine}`, key: removeKey },
  }
}

export function engineRowVisibility(
  signedIn: boolean | null | undefined,
  quiet: 'out' | 'hidden' | undefined,
): 'hidden' | 'signed-in' | 'signed-out' {
  if (quiet === 'hidden') return 'hidden'
  if (quiet === 'out') return 'signed-out'
  return signedIn === true ? 'signed-in' : 'signed-out'
}
