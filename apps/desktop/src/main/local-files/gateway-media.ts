import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readdir, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { parseGatewayMediaPath, THUMB_MAX_BYTES } from '../../shared/local-files'

/** Cached Gateway media past this total is pruned, oldest first. */
export const GATEWAY_MEDIA_CACHE_BYTES = 256 * 1024 * 1024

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
  const fromName = extname(source.split(/[\\/]/).at(-1) ?? '').toLowerCase()
  if (/^\.[a-z0-9]{1,8}$/.test(fromName)) return fromName
  const subtype = /^[a-z]+\/([a-z0-9]{1,8})(?:[;+\s]|$)/i.exec(contentType)?.[1]?.toLowerCase()
  return subtype ? `.${subtype}` : ''
}

async function findCached(dir: string, key: string): Promise<string | null> {
  const names = await readdir(dir).catch(() => [] as string[])
  const name = names.find(
    (entry) => (entry === key || entry.startsWith(`${key}.`)) && !entry.endsWith('.part'),
  )
  return name ? join(dir, name) : null
}

async function readCapped(response: Response, maxBytes: number): Promise<Uint8Array | null> {
  const reader = response.body?.getReader()
  if (!reader) return null
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > maxBytes) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
  const out = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.byteLength
  }
  return out
}

async function prune(dir: string, keep: string, limit: number): Promise<void> {
  const names = await readdir(dir).catch(() => [] as string[])
  const files = (
    await Promise.all(
      names.map(async (name) => {
        const info = await stat(join(dir, name)).catch(() => null)
        return info?.isFile() ? { name, size: info.size, mtime: info.mtimeMs } : null
      }),
    )
  ).filter((file) => file !== null)
  let total = files.reduce((sum, file) => sum + file.size, 0)
  for (const file of files.sort((a, b) => a.mtime - b.mtime)) {
    if (total <= limit) break
    if (file.name === keep) continue
    await rm(join(dir, file.name), { force: true })
    total -= file.size
  }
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
    const file = join(
      deps.cacheDir,
      `${key}${extensionOf(url, response.headers.get('content-type') ?? '')}`,
    )
    await mkdir(deps.cacheDir, { recursive: true })
    const partial = `${file}.${randomUUID()}.part`
    await writeFile(partial, bytes)
    await rename(partial, file)
    await prune(deps.cacheDir, file.slice(deps.cacheDir.length + 1), cacheBytes)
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
        const now = new Date()
        await utimes(file, now, now).catch(() => undefined)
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
