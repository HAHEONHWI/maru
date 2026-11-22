/** Safe local-file helpers for chat attachments (open / reveal / thumbnail). */

export const LOCAL_FILE_CHANNELS = {
  open: 'local-files:open',
  reveal: 'local-files:reveal',
  thumbnail: 'local-files:thumbnail',
  save: 'local-files:save',
} as const

/** Longest edge for small thumbnails (composer and inline lists, covers 72px @2x). */
export const THUMB_MAX_EDGE = 144

/** Longest edge for message image previews in chat (covers 720px column @2x). */
export const MESSAGE_IMAGE_MAX_EDGE = 1440

/** Longest edge for the lightbox rendition of a file with no browser-loadable original. */
export const PREVIEW_MAX_EDGE = 2048

/** Refuse to decode bigger files for a thumbnail. */
export const THUMB_MAX_BYTES = 40 * 1024 * 1024

export type LocalFileOpenResult = { ok: true } | { ok: false; error: string }

export type LocalFileThumbnailResult =
  { ok: true; url: string; width: number; height: number } | { ok: false; error: string }

export type LocalFilesApi = {
  open(path: string): Promise<LocalFileOpenResult>
  reveal(path: string): Promise<boolean>
  thumbnail(path: string, maxEdge?: number): Promise<LocalFileThumbnailResult>
  /** Copies the file to a place the user picks; cancelling is not an error. */
  save(path: string, name: string): Promise<LocalFileOpenResult>
  /**
   * Absolute path for a File from the file picker or drop (Electron 32+ removed
   * `File.path`; preload uses `webUtils.getPathForFile`).
   */
  pathForFile(file: File): string | null
}

const PATH_MAX = 4096

/**
 * Accepts an absolute filesystem path or a `file://` URL. Rejects relative
 * paths, null bytes, and oversized strings. Does not touch the disk.
 */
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
      // Windows file URLs look like /C:/Users/...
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
