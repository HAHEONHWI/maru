import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Device } from '@chaeyn/maru-protocol'
import { isLoopbackUrl, type MaruServerReach } from '../../shared/connection'
import type { ServerThisMac } from '../../shared/server-connectors'

export type ThisMacPlace = {
  platform: NodeJS.Platform
  /** How this app reaches its server. */
  reach(): MaruServerReach | null
  /** The device id in the join record of `maru serve --join` on this machine, if there is one. */
  joinedDevice(): Promise<string | null>
}

/**
 * The Mac the server can reach iCloud through, seen from this app: the joined device recorded on
 * this machine, or the primary when the app talks to a server on this same Mac.
 */
export async function findThisMac(
  place: ThisMacPlace,
  devices: readonly Device[],
): Promise<ServerThisMac | null> {
  if (place.platform !== 'darwin') return null
  const live = devices.filter((device) => !device.revoked)
  const joined = await place.joinedDevice().catch(() => null)
  const mine = live.find((device) => device.kind === 'joined' && device.id === joined)
  if (mine) return { device: mine.id, name: mine.name }
  const reach = place.reach()
  if (reach?.kind !== 'address' || !isLoopbackUrl(reach.url)) return null
  const primary = live.find((device) => device.kind === 'primary')
  return primary ? { device: primary.id, name: primary.name } : null
}

/** Reads the device id that `maru serve --join` saved under `MARU_HOME`, or `~/.maru`. */
export function joinRecordDevice(
  env: NodeJS.ProcessEnv,
  home: string = homedir(),
): () => Promise<string | null> {
  return async () => {
    const root = env.MARU_HOME?.trim() || join(home, '.maru')
    let parsed: unknown
    try {
      parsed = JSON.parse(await readFile(join(root, 'join.json'), 'utf8'))
    } catch {
      return null
    }
    const device =
      typeof parsed === 'object' && parsed !== null ? (parsed as { device?: unknown }).device : null
    return typeof device === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(device)
      ? device
      : null
  }
}
