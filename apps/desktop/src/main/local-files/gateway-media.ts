import { createHash } from 'node:crypto'
import { parseGatewayMediaPath, THUMB_MAX_BYTES } from '../../shared/local-files'
import {
  extensionOfName,
  extensionOfType,
  findCached,
  MEDIA_CACHE_BYTES,
  readCapped,
  touchCached,
  writeCached,
} from './cache'

/** Cached Gateway media past this total is pruned, oldest first. */
export const GATEWAY_MEDIA_CACHE_BYTES = MEDIA_CACHE_BYTES

const FETCH_TIMEOUT_MS = 30_000
const TOO_LARGE = 'The file is too large.'

export type GatewayMediaTarget = {
  /** The Gateway WebSocket URL the app is connected to. */
  url: string
  /** Shared Gateway token or this device's operator token. */
  bearer: string | undefined
  /** Extra edge headers, such as Cloudflare Access service-token headers. */
  headers?: Record<string, string> | undefined
}

export type GatewayMediaDeps = {
  cacheDir: string
  target(): GatewayMediaTarget | null
  fetch: (url: string, init: RequestInit) => Promise<Response>
  maxBytes?: number
  cacheBytes?: number
}

export type GatewayMediaResult = { ok: true; path: string } | { ok: false; error: string }

/** The HTTP URL that serves a Gateway media ref on the Gateway at `gatewayUrl`. */
export function gatewayMediaUrl(gatewayUrl: string, ref: string): string | null {
  const path = parseGatewayMediaPath(ref)
  if (!path) return null
  let url: URL
  try {
    url = new URL(gatewayUrl)
  } catch {
    return null
  }
  const protocol = { 'wss:': 'https:', 'ws:': 'http:', 'https:': 'https:', 'http:': 'http:' }[
    url.protocol
  ]
  return protocol ? `${protocol}//${url.host}${path}` : null
}

function cacheKey(url: string): string {
  return createHash('sha256').update(url).digest('hex').slice(0, 40)
}

/** The extension the system needs to pick an app: the source file's, else the served type's. */
function extensionOf(url: string, contentType: string): string {
  const source = new URL(url).searchParams.get('source') ?? ''
  return extensionOfName(source) || extensionOfType(contentType)
}

/**
 * Downloads Gateway media into a size-capped cache so the existing local
 * thumbnail / open handlers can read it.
 */
export function createGatewayMediaCache(deps: GatewayMediaDeps) {
  const maxBytes = deps.maxBytes ?? THUMB_MAX_BYTES
  const cacheBytes = deps.cacheBytes ?? GATEWAY_MEDIA_CACHE_BYTES
  const inflight = new Map<string, Promise<GatewayMediaResult>>()

  const download = async (url: string, key: string, target: GatewayMediaTarget) => {
    const response = await deps.fetch(url, {
      headers: {
        ...target.headers,
        ...(target.bearer ? { Authorization: `Bearer ${target.bearer}` } : {}),
      },
      redirect: 'error',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    })
    if (!response.ok) {
      await response.body?.cancel()
      return { ok: false as const, error: `The Gateway answered ${String(response.status)}.` }
    }
    if (Number(response.headers.get('content-length') ?? 0) > maxBytes) {
      await response.body?.cancel()
      return { ok: false as const, error: TOO_LARGE }
    }
    const bytes = await readCapped(response, maxBytes)
    if (!bytes) return { ok: false as const, error: TOO_LARGE }
    const file = await writeCached(
      deps.cacheDir,
      `${key}${extensionOf(url, response.headers.get('content-type') ?? '')}`,
      bytes,
      cacheBytes,
    )
    return { ok: true as const, path: file }
  }

  return {
    async resolve(ref: string): Promise<GatewayMediaResult> {
      if (!parseGatewayMediaPath(ref)) return { ok: false, error: 'Not a Gateway media reference.' }
      const target = deps.target()
      const url = target ? gatewayMediaUrl(target.url, ref) : null
      if (!target || !url) return { ok: false, error: 'Not connected to a Gateway.' }
      const key = cacheKey(url)
      const file = await findCached(deps.cacheDir, key)
      if (file) {
        await touchCached(file)
        return { ok: true, path: file }
      }
      const pending = inflight.get(key)
      if (pending) return pending
      const run = download(url, key, target)
        .catch((error: unknown) => ({
          ok: false as const,
          error: error instanceof Error ? error.message : String(error),
        }))
        .finally(() => inflight.delete(key))
      inflight.set(key, run)
      return run
    },
  }
}

export type GatewayMediaCache = ReturnType<typeof createGatewayMediaCache>
