import {
  MEDIA_DEVICE_HEADER,
  MEDIA_EXPIRES_HEADER,
  MEDIA_NAME_HEADER,
  MEDIA_SIGNATURE_HEADER,
  MEDIA_URL_TTL_SECONDS,
  mediaSignedText,
  type Attachment,
} from '@chaeyn/maru-protocol'
import type { OutgoingFile } from '../../shared/assistant'
import { parseServerMediaRef } from '../../shared/local-files'
import {
  extensionOfName,
  extensionOfType,
  findCached,
  MEDIA_CACHE_BYTES,
  readCapped,
  touchCached,
  writeCached,
} from '../local-files/cache'

export const SERVER_MEDIA_MAX_BYTES = 100 * 1024 * 1024

const UPLOAD_TIMEOUT_MS = 120_000
const FETCH_TIMEOUT_MS = 30_000
const SIGNED_FOR_SECONDS = Math.floor(MEDIA_URL_TTL_SECONDS / 2)
const MEDIA_ID = /^[0-9a-f]{64}$/
const NOT_CONNECTED = 'Not connected to a Maru Server.'

export type ServerMediaTarget = { url: string; device: string }

export type ServerMediaDeps = {
  cacheDir: string
  target(): ServerMediaTarget | null
  sign(text: string): string
  headers(url: string): Record<string, string> | undefined
  fetch(url: string, init: RequestInit): Promise<Response>
  now?: () => number
  maxBytes?: number
  cacheBytes?: number
}

export type ServerMediaResult = { ok: true; path: string } | { ok: false; error: string }

export type ServerMediaUpload = { ok: true; attachment: Attachment } | { ok: false; error: string }

export type ServerMedia = {
  upload(file: OutgoingFile): Promise<ServerMediaUpload>
  resolve(ref: string): Promise<ServerMediaResult>
}

export function serverMediaUrl(serverUrl: string, pathname: string): string {
  const url = new URL(serverUrl)
  url.protocol = url.protocol === 'wss:' || url.protocol === 'https:' ? 'https:' : 'http:'
  url.pathname = pathname
  url.search = ''
  url.hash = ''
  return url.toString()
}

export function headerName(name: string): string {
  const trimmed = name.trim()
  const ascii = trimmed
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\x20-\x7e]+/g, '_')
  if (ascii === trimmed) return trimmed
  const ext = extensionOfName(ascii)
  return /[A-Za-z0-9]/.test(ascii.slice(0, ascii.length - ext.length)) ? ascii : `file${ext}`
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function refusal(response: Response): Promise<string> {
  const body: unknown = await response.json().catch(() => null)
  const message = (body as { error?: { message?: unknown } } | null)?.error?.message
  return typeof message === 'string' && message.trim() !== ''
    ? message
    : `the server answered ${String(response.status)}`
}

function storedAttachment(body: unknown): Attachment | null {
  if (typeof body !== 'object' || body === null) return null
  const { id, name, type, size } = body as Record<string, unknown>
  if (typeof id !== 'string' || !MEDIA_ID.test(id)) return null
  if (typeof name !== 'string' || typeof type !== 'string') return null
  if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0) return null
  return { media: id, name, type, size }
}

function dispositionName(header: string | null): string {
  return /filename="([^"]*)"/.exec(header ?? '')?.[1] ?? ''
}

export function createServerMedia(deps: ServerMediaDeps): ServerMedia {
  const now = deps.now ?? Date.now
  const maxBytes = deps.maxBytes ?? SERVER_MEDIA_MAX_BYTES
  const cacheBytes = deps.cacheBytes ?? MEDIA_CACHE_BYTES
  const inflight = new Map<string, Promise<ServerMediaResult>>()

  const signed = (target: ServerMediaTarget, method: 'GET' | 'PUT', pathname: string) => {
    const expires = Math.floor(now() / 1000) + SIGNED_FOR_SECONDS
    const signature = deps.sign(
      mediaSignedText({ method, pathname, expires, device: target.device }),
    )
    return {
      ...deps.headers(target.url),
      [MEDIA_DEVICE_HEADER]: target.device,
      [MEDIA_EXPIRES_HEADER]: String(expires),
      [MEDIA_SIGNATURE_HEADER]: signature,
    }
  }

  const download = async (id: string, target: ServerMediaTarget): Promise<ServerMediaResult> => {
    const pathname = `/media/${id}`
    const response = await deps.fetch(serverMediaUrl(target.url, pathname), {
      headers: signed(target, 'GET', pathname),
      redirect: 'error',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    })
    if (!response.ok) return { ok: false, error: await refusal(response) }
    if (Number(response.headers.get('content-length') ?? 0) > maxBytes) {
      await response.body?.cancel()
      return { ok: false, error: 'The file is too large.' }
    }
    const bytes = await readCapped(response, maxBytes)
    if (!bytes) return { ok: false, error: 'The file is too large.' }
    const ext =
      extensionOfName(dispositionName(response.headers.get('content-disposition'))) ||
      extensionOfType(response.headers.get('content-type') ?? '')
    return { ok: true, path: await writeCached(deps.cacheDir, `${id}${ext}`, bytes, cacheBytes) }
  }

  return {
    async upload(file) {
      const target = deps.target()
      if (!target) return { ok: false, error: NOT_CONNECTED }
      let response: Response
      try {
        response = await deps.fetch(serverMediaUrl(target.url, '/media'), {
          method: 'PUT',
          headers: {
            ...signed(target, 'PUT', '/media'),
            'content-type': file.mimeType || 'application/octet-stream',
            [MEDIA_NAME_HEADER]: headerName(file.name),
          },
          body: new Uint8Array(file.data),
          redirect: 'error',
          signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
        })
      } catch (error) {
        return { ok: false, error: `Could not upload ${file.name}: ${errorText(error)}` }
      }
      if (!response.ok) {
        return { ok: false, error: `${file.name} was not uploaded: ${await refusal(response)}` }
      }
      const attachment = storedAttachment(await response.json().catch(() => null))
      if (!attachment) {
        return {
          ok: false,
          error: `${file.name} was not uploaded: the server sent an unexpected answer`,
        }
      }
      const cached = await findCached(deps.cacheDir, attachment.media)
      if (cached) await touchCached(cached)
      else {
        const ext = extensionOfName(attachment.name) || extensionOfType(attachment.type)
        await writeCached(deps.cacheDir, `${attachment.media}${ext}`, file.data, cacheBytes).catch(
          () => undefined,
        )
      }
      return { ok: true, attachment }
    },
    async resolve(ref) {
      const id = parseServerMediaRef(ref)
      if (!id) return { ok: false, error: 'Not a Maru Server media reference.' }
      const cached = await findCached(deps.cacheDir, id)
      if (cached) {
        await touchCached(cached)
        return { ok: true, path: cached }
      }
      const target = deps.target()
      if (!target) return { ok: false, error: NOT_CONNECTED }
      const pending = inflight.get(id)
      if (pending) return pending
      const run = download(id, target)
        .catch((error: unknown) => ({ ok: false as const, error: errorText(error) }))
        .finally(() => inflight.delete(id))
      inflight.set(id, run)
      return run
    },
  }
}
