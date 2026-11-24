export interface ConnectionApi {
  readonly maruServer: MaruServerApi
}

export type MaruServerRefusal = 'unauthorized' | 'revoked' | 'version_mismatch'

export type MaruServerStatus =
  | { kind: 'off' }
  | { kind: 'connecting' }
  | { kind: 'connected' }
  | { kind: 'reconnecting'; retryInMs: number; reason: string }
  | { kind: 'refused'; code: MaruServerRefusal; reason: string }
  | { kind: 'moved'; moved: MaruServerMoved }

/**
 * The old main device answered `moved` (spec 0038). `address` is null when the new main device is
 * reached over ssh, which means nothing to this app, so the person chooses how to reach it.
 */
export type MaruServerMoved = { name: string; address: string | null; at: string }

/** How this app dials its paired server: a base URL, or an ssh port forward to a host's loopback port. */
export type MaruServerReach =
  { kind: 'address'; url: string } | { kind: 'ssh'; host: string; port: number }

/** The day of an ISO time, as the Devices rows and the moved banner show it. */
export function isoDay(at: string): string {
  return at.slice(0, 10)
}

export function maruServerMovedText(moved: MaruServerMoved): string {
  return `Maru moved to ${moved.name} on ${isoDay(moved.at)}.`
}

export const MARU_SERVER_PORT = 8787

export type MaruServerView = {
  reach: MaruServerReach | null
  status: MaruServerStatus
}

export type MaruServerPairInput = { url: string; code: string }

export type MaruServerPairResult = { ok: true; view: MaruServerView } | { ok: false; error: string }

export interface MaruServerApi {
  get(): Promise<MaruServerView>
  pair(input: MaruServerPairInput): Promise<MaruServerPairResult>
  remove(): Promise<MaruServerView>
  /**
   * Points the paired server at a new reach and keeps this device's key, so no new pairing is
   * needed. The reach must pass a hello before it is saved.
   */
  move(reach: MaruServerReach): Promise<MaruServerPairResult>
  onChange(listener: (view: MaruServerView) => void): () => void
}

export const MARU_SERVER_CHANNELS = {
  get: 'maru-server:get',
  pair: 'maru-server:pair',
  remove: 'maru-server:remove',
  move: 'maru-server:move',
  changed: 'maru-server:changed',
} as const

export function maruServerUrlError(url: string): string | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return 'Enter a full address, such as wss://maru.example.com.'
  }
  if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') {
    return 'The Maru Server address must start with ws:// or wss://.'
  }
  return null
}

export function sshHostError(host: string): string | null {
  if (host === '') return 'Enter an ssh host or an alias from your ssh config.'
  return /^\w[\w.@:-]*$/.test(host) ? null : 'An ssh host has letters, digits, and . _ - @ : only.'
}

export function serverPortError(port: number): string | null {
  return Number.isInteger(port) && port >= 1 && port <= 65535
    ? null
    : 'The port is a number from 1 to 65535.'
}

export function maruServerReachError(reach: MaruServerReach): string | null {
  return reach.kind === 'address'
    ? maruServerUrlError(reach.url)
    : (sshHostError(reach.host) ?? serverPortError(reach.port))
}

/** Reads a reach from a file or an IPC call; null when it is not one. */
export function parseMaruServerReach(raw: unknown): MaruServerReach | null {
  if (typeof raw !== 'object' || raw === null) return null
  const { kind, url, host, port } = raw as Record<string, unknown>
  const reach: MaruServerReach | null =
    kind === 'address' && typeof url === 'string'
      ? { kind, url: url.trim() }
      : kind === 'ssh' && typeof host === 'string' && typeof port === 'number'
        ? { kind, host: host.trim(), port }
        : null
  return reach && maruServerReachError(reach) === null ? reach : null
}

export function maruServerReachLabel(reach: MaruServerReach): string {
  return reach.kind === 'address'
    ? reach.url
    : `ssh to ${reach.host}${reach.port === MARU_SERVER_PORT ? '' : `, port ${String(reach.port)}`}`
}

/** A stable URL that names the reach, for labels and keys. An ssh reach is `ssh://<host>:<port>`. */
export function maruServerReachUrl(reach: MaruServerReach): string {
  return reach.kind === 'address' ? reach.url : `ssh://${reach.host}:${String(reach.port)}`
}

export function sameReach(a: MaruServerReach, b: MaruServerReach): boolean {
  return a.kind === 'address'
    ? b.kind === 'address' && a.url === b.url
    : b.kind === 'ssh' && a.host === b.host && a.port === b.port
}

const LOOPBACK_HOSTS = new Set(['localhost', '[::1]', '::1'])

export function isLoopbackUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname
    return LOOPBACK_HOSTS.has(host) || /^127(\.\d{1,3}){3}$/.test(host)
  } catch {
    return false
  }
}
