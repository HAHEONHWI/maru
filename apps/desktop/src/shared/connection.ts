export interface ConnectionApi {
  readonly maruServer: MaruServerApi
}

/** A refused `hello` or a revoke: retrying cannot help until the owner acts. */
export type MaruServerRefusal = 'unauthorized' | 'revoked' | 'version_mismatch'

/** The connection to a Maru Server (spec 0027). `off` until the user pairs one. */
export type MaruServerStatus =
  | { kind: 'off' }
  | { kind: 'connecting' }
  | { kind: 'connected' }
  | { kind: 'reconnecting'; retryInMs: number; reason: string }
  | { kind: 'refused'; code: MaruServerRefusal; reason: string }

export type MaruServerView = {
  /** The paired server's WebSocket address, or null when none is paired. */
  url: string | null
  status: MaruServerStatus
}

export type MaruServerPairInput = { url: string; code: string }

export type MaruServerPairResult = { ok: true; view: MaruServerView } | { ok: false; error: string }

export interface MaruServerApi {
  get(): Promise<MaruServerView>
  /** Pairs this device with a one-time code from `maru device pair`, then connects. */
  pair(input: MaruServerPairInput): Promise<MaruServerPairResult>
  /** Forgets the server on this device. The server keeps the device until it is revoked there. */
  remove(): Promise<MaruServerView>
  onChange(listener: (view: MaruServerView) => void): () => void
}

export const MARU_SERVER_CHANNELS = {
  get: 'maru-server:get',
  pair: 'maru-server:pair',
  remove: 'maru-server:remove',
  changed: 'maru-server:changed',
} as const

/** Returns an error message, or null when the address is a usable Maru Server WebSocket URL. */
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

const LOOPBACK_HOSTS = new Set(['localhost', '[::1]', '::1'])

export function isLoopbackUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname
    return LOOPBACK_HOSTS.has(host) || /^127(\.\d{1,3}){3}$/.test(host)
  } catch {
    return false
  }
}
