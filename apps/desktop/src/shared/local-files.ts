export const LOCAL_FILE_CHANNELS = {
  open: 'local-files:open',
  reveal: 'local-files:reveal',
  thumbnail: 'local-files:thumbnail',
  save: 'local-files:save',
  openWith: 'local-files:open-with',
  saveToDownloads: 'local-files:save-to-downloads',
} as const

export const THUMB_MAX_EDGE = 144

export const MESSAGE_IMAGE_MAX_EDGE = 1440

export const PREVIEW_MAX_EDGE = 2048

export const THUMB_MAX_BYTES = 40 * 1024 * 1024

export type LocalFileOpenFailure = 'no-app' | 'missing' | 'remote' | 'failed'

export type LocalFileOpenResult =
  { ok: true } | { ok: false; error: string; reason: LocalFileOpenFailure }

export type LocalFileSaveResult = { ok: true } | { ok: false; error: string }

export type LocalFileThumbnailResult =
  { ok: true; url: string; width: number; height: number } | { ok: false; error: string }

export type LocalFilesApi = {
  open(path: string, name?: string): Promise<LocalFileOpenResult>
  openWith(path: string, name?: string): Promise<LocalFileSaveResult>
  reveal(path: string, name?: string): Promise<boolean>
  thumbnail(path: string, maxEdge?: number): Promise<LocalFileThumbnailResult>
  save(path: string, name: string): Promise<LocalFileSaveResult>
  saveToDownloads(path: string, name: string): Promise<LocalFileSaveResult>
  pathForFile(file: File): string | null
}

const PATH_MAX = 4096

export function parseLocalFilePath(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  if (raw.length === 0 || raw.length > PATH_MAX) return null
  if (raw.includes('\0')) return null

  let path = raw
  if (/^file:/i.test(raw)) {
    try {
      const url = new URL(raw)
      if (url.protocol !== 'file:') return null
      path = decodeURIComponent(url.pathname)
      if (/^\/[A-Za-z]:\//.test(path)) path = path.slice(1)
    } catch {
      return null
    }
  }

  if (path.startsWith('/')) return path
  if (/^[A-Za-z]:[\\/]/.test(path)) return path.replace(/\//g, '\\')
  return null
}

const SERVER_MEDIA = /^media:\/\/([0-9a-f]{64})$/

export function serverMediaRef(id: string): string {
  return `media://${id}`
}

export function parseServerMediaRef(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  return SERVER_MEDIA.exec(raw.trim())?.[1] ?? null
}

export function isRemoteMedia(raw: unknown): raw is string {
  return parseServerMediaRef(raw) !== null
}
