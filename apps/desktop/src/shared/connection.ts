import type { ConnectionState } from './assistant'
import type { ConnectionProblem } from './problems'

export const DEFAULT_GATEWAY_URL = 'ws://127.0.0.1:18789'

/** Where the active Gateway URL and token came from. */
export type ConnectionSource = 'saved' | 'env' | 'local-openclaw' | 'default'

/** Everything the renderer may know about the connection. Secrets never leave main. */
export type ConnectionView = {
  url: string
  hasToken: boolean
  hasCfAccessClientId: boolean
  hasCfAccessClientSecret: boolean
  source: ConnectionSource
  status: ConnectionState
  /** False when the OS offers no secure storage, so secrets cannot be saved. */
  canSaveToken: boolean
  /** This install's device id, a hash of its public key. */
  deviceId: string
  /** Why the device identity lives only in memory this run, or null when it is saved. */
  deviceUnsavedReason: string | null
}

/** A write-only edit of a stored secret. */
export type TokenChange = { kind: 'keep' } | { kind: 'replace'; value: string } | { kind: 'clear' }

export type ConnectionDraft = {
  url: string
  token: TokenChange
  cfAccessClientId: TokenChange
  cfAccessClientSecret: TokenChange
}

export type TestResult =
  | {
      kind: 'ok'
      serverVersion: string
      /** Scopes granted on this attempt when known (probe / --diag). */
      scopes?: readonly string[]
      /** Present when the probe fell back to approved scopes after a scope-upgrade pairing. */
      scopeUpgrade?: { requestId: string | null; missingScopes: readonly string[] }
    }
  | { kind: 'pairing-required'; requestId: string | null; deviceId: string }
  | { kind: 'failed'; problem: ConnectionProblem }
  | { kind: 'invalid'; reason: string }

export type SaveResult = { ok: true; view: ConnectionView } | { ok: false; error: string }

export interface ConnectionApi {
  get(): Promise<ConnectionView>
  save(draft: ConnectionDraft): Promise<SaveResult>
  test(draft: ConnectionDraft): Promise<TestResult>
  /** Puts a secret-free diagnostics report on the clipboard. */
  copyDiagnostics(): Promise<void>
  /** Opens the folder that holds main.log. */
  openLogs(): Promise<void>
  onChange(listener: (view: ConnectionView) => void): () => void
  readonly maruServer: MaruServerApi
}

export const CONNECTION_CHANNELS = {
  get: 'connection:get',
  save: 'connection:save',
  test: 'connection:test',
  copyDiagnostics: 'connection:copy-diagnostics',
  openLogs: 'connection:open-logs',
  changed: 'connection:changed',
} as const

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

/** Returns an error message, or null when the URL is a usable Gateway WebSocket URL. */
export function gatewayUrlError(url: string): string | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return 'Enter a full URL, such as ws://127.0.0.1:18789.'
  }
  if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') {
    return 'The Gateway URL must start with ws:// or wss://.'
  }
  return null
}
