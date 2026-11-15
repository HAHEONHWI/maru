import { createNodeBridge, type Bridge } from '@chaeyn/maru-openclaw-bridge'
import type { GatewayTarget } from './config'
import type { DeviceRegistry } from './device'

export const CLIENT_DISPLAY_NAME = 'Maru (desktop)'

/** Every desktop connection opens here, so the Gateway sees one Maru device. */
export function openGatewayBridge(
  { url, token, cloudflareAccess }: GatewayTarget,
  devices: DeviceRegistry,
): Bridge {
  return createNodeBridge({
    url,
    token,
    cloudflareAccess,
    store: devices.forGateway(url),
    clientMode: 'ui',
    clientDisplayName: CLIENT_DISPLAY_NAME,
  })
}
