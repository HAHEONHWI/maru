import { createNodeBridge, type Bridge } from '@chaeyn/maru-openclaw-bridge'
import type { GatewayTarget } from './config'
import type { DeviceRegistry } from './device'

export const CLIENT_DISPLAY_NAME = 'Maru (desktop)'

export type OpenGatewayOptions = {
  /** When set, overrides the bridge default (read/write/approvals/admin). */
  scopes?: readonly string[]
}

/** Saved operator scopes for this Gateway, or null when the device has never been approved. */
export function loadApprovedOperatorScopes(
  devices: DeviceRegistry,
  url: string,
): readonly string[] | null {
  const load = devices.forGateway(url).hostDeps.loadDeviceAuthToken
  if (!load) return null
  // Desktop's device registry returns a sync record; the host dep type also allows a Promise.
  const loaded = load({ deviceId: devices.deviceId, role: 'operator' }) as
    { token: string; scopes: string[] } | null | Promise<unknown>
  if (!loaded || typeof (loaded as Promise<unknown>).then === 'function') return null
  const scopes = (loaded as { scopes: string[] }).scopes
  return scopes.length > 0 ? scopes : null
}

/** Every desktop connection opens here, so the Gateway sees one Maru device. */
export function openGatewayBridge(
  { url, token, cloudflareAccess }: GatewayTarget,
  devices: DeviceRegistry,
  opts: OpenGatewayOptions = {},
): Bridge {
  return createNodeBridge({
    url,
    token,
    cloudflareAccess,
    store: devices.forGateway(url),
    clientMode: 'ui',
    clientDisplayName: CLIENT_DISPLAY_NAME,
    ...(opts.scopes ? { scopes: opts.scopes } : {}),
  })
}
