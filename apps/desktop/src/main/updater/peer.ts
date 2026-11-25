import { MIN_SERVER_VERSION } from '@chaeyn/maru-protocol'
import type { MaruServerService } from '../server/service'
import type { ServerPeer } from './joint'

/** The paired server through the live connection. A server that is not connected has no version. */
export function maruServerPeer(
  server: Pick<MaruServerService, 'view' | 'call'>,
  appVersion: string,
): ServerPeer {
  return {
    async version() {
      if (server.view().status.kind !== 'connected') return null
      const result = await server.call('app.version', {
        version: appVersion,
        minServer: MIN_SERVER_VERSION,
      })
      return result.version
    },
    async update(version) {
      await server.call('server.update', { version })
    },
  }
}
