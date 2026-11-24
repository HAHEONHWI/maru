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

export type MaruServerView = {
  url: string | null
  status: MaruServerStatus
}

export type MaruServerPairInput = { url: string; code: string }

export type MaruServerPairResult = { ok: true; view: MaruServerView } | { ok: false; error: string }

export interface MaruServerApi {
  get(): Promise<MaruServerView>
  pair(input: MaruServerPairInput): Promise<MaruServerPairResult>
  remove(): Promise<MaruServerView>
  /** Points the paired server at a new address and keeps this device's key, so no new pairing is needed. */
  move(url: string): Promise<MaruServerPairResult>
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

const LOOPBACK_HOSTS = new Set(['localhost', '[::1]', '::1'])

export function isLoopbackUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname
    return LOOPBACK_HOSTS.has(host) || /^127(\.\d{1,3}){3}$/.test(host)
  } catch {
    return false
  }
}
