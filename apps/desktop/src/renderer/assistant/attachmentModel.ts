import type { AttachmentInfo } from '../../shared/assistant'
import { isHttpUrl } from '../../shared/browser'
import { parseGatewayMediaPath, parseLocalFilePath, THUMB_MAX_EDGE } from '../../shared/local-files'
import type { IconName } from './icons'

export type PreviewImage = {
  src: string
  name: string
  size: number
  mimeType: string
  alt: string
  /** Absolute path when the desktop can open or reveal the file. */
  localPath?: string | null
  /** Remote http(s) URL when the image can open in the system browser. */
  openUrl?: string | null
}

export type FileKind =
  | 'image'
  | 'pdf'
  | 'text'
  | 'code'
  | 'archive'
  | 'audio'
  | 'video'
  | 'spreadsheet'
  | 'document'
  | 'generic'

const CODE_EXT =
  /\.(?:tsx?|jsx?|mjs|cjs|py|rb|go|rs|java|kt|swift|c|cc|cpp|h|hpp|cs|php|sh|bash|zsh|fish|ps1|sql|graphql|r|lua|toml|yaml|yml|json|jsonc|xml|html|css|scss|less|vue|svelte|dart|scala|clj|ex|exs|erl|hs|ml|mli|nim|zig|dockerfile|makefile)$/i

const ARCHIVE_EXT = /\.(?:zip|tar|tgz|gz|bz2|xz|7z|rar|cab)$/i
const AUDIO_EXT = /\.(?:mp3|wav|flac|aac|ogg|m4a|wma|aiff)$/i
const VIDEO_EXT = /\.(?:mp4|mov|mkv|webm|avi|m4v|wmv|flv)$/i
const SPREADSHEET_EXT = /\.(?:xlsx?|xls|csv|tsv|ods)$/i
const DOCUMENT_EXT = /\.(?:docx?|odt|rtf|pages)$/i
const TEXT_EXT = /\.(?:txt|md|markdown|mdx|rst|log|text)$/i
const PDF_EXT = /\.pdf$/i
const IMAGE_EXT = /\.(?:png|jpe?g|gif|webp|heic|heif|svg|bmp|avif)$/i

export function isImageMime(mimeType: string): boolean {
  return mimeType.toLowerCase().startsWith('image/')
}

const IMAGE_MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  heic: 'image/heic',
  heif: 'image/heif',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
  avif: 'image/avif',
}

/** True when the file name uses a known image extension. */
export function isImageFileName(name: string): boolean {
  return IMAGE_EXT.test(name)
}

/** True when mime or extension says this File is an image (paste often omits type). */
export function isImageFile(file: Pick<File, 'name' | 'type'>): boolean {
  return isImageMime(file.type) || isImageFileName(file.name)
}

/** Prefer the File's type; for empty types, infer a mime from a known image extension. */
export function mimeTypeOfFile(file: Pick<File, 'name' | 'type'>): string {
  if (file.type) return file.type
  const ext = /\.([a-z0-9]+)$/i.exec(file.name)?.[1]?.toLowerCase()
  if (ext && IMAGE_MIME_BY_EXT[ext]) return IMAGE_MIME_BY_EXT[ext]
  return 'application/octet-stream'
}

export function fileKindOf(attachment: Pick<AttachmentInfo, 'name' | 'mimeType'>): FileKind {
  const mime = attachment.mimeType.toLowerCase()
  const name = attachment.name

  if (isImageMime(mime) || IMAGE_EXT.test(name)) return 'image'
  if (mime === 'application/pdf' || PDF_EXT.test(name)) return 'pdf'
  if (
    mime.includes('spreadsheet') ||
    mime.includes('excel') ||
    mime === 'text/csv' ||
    SPREADSHEET_EXT.test(name)
  ) {
    return 'spreadsheet'
  }
  if (
    mime.includes('word') ||
    mime === 'application/msword' ||
    mime.includes('opendocument.text') ||
    DOCUMENT_EXT.test(name)
  ) {
    return 'document'
  }
  if (mime.startsWith('audio/') || AUDIO_EXT.test(name)) return 'audio'
  if (mime.startsWith('video/') || VIDEO_EXT.test(name)) return 'video'
  if (
    mime.includes('zip') ||
    mime.includes('tar') ||
    mime.includes('gzip') ||
    mime.includes('x-7z') ||
    mime.includes('rar') ||
    ARCHIVE_EXT.test(name)
  ) {
    return 'archive'
  }
  if (
    mime.includes('javascript') ||
    mime.includes('typescript') ||
    mime.includes('python') ||
    mime === 'application/json' ||
    mime === 'application/xml' ||
    mime.startsWith('text/x-') ||
    CODE_EXT.test(name)
  ) {
    return 'code'
  }
  if (mime.startsWith('text/') || mime.includes('markdown') || TEXT_EXT.test(name)) {
    return 'text'
  }
  return 'generic'
}

export function fileKindIcon(kind: FileKind): IconName {
  switch (kind) {
    case 'image':
      return 'image'
    case 'pdf':
      return 'filePdf'
    case 'text':
      return 'fileText'
    case 'code':
      return 'fileCode'
    case 'archive':
      return 'fileArchive'
    case 'audio':
      return 'fileAudio'
    case 'video':
      return 'fileVideo'
    case 'spreadsheet':
      return 'fileSpreadsheet'
    case 'document':
      return 'fileDocument'
    default:
      return 'file'
  }
}

/**
 * A file the desktop main process can read: an absolute path, a `file://` URL, or a
 * Gateway media ref that main downloads from the connected Gateway. Gateway refs win
 * because an agent's paths name files on the Gateway host, not on this machine.
 */
export function localPathOf(attachment: AttachmentInfo): string | null {
  if (attachment.localPath) return parseLocalFilePath(attachment.localPath)
  if (attachment.ref) {
    return parseGatewayMediaPath(attachment.ref)
      ? attachment.ref
      : parseLocalFilePath(attachment.ref)
  }
  if (attachment.url) return parseLocalFilePath(attachment.url)
  return null
}

/** True when the path is Gateway media that main downloads rather than a file on this machine. */
export function isGatewayMedia(path: string | null | undefined): path is string {
  return parseGatewayMediaPath(path) !== null
}

export function isPreviewable(attachment: AttachmentInfo): boolean {
  if (!isImageMime(attachment.mimeType) && fileKindOf(attachment) !== 'image') return false
  return Boolean(attachment.url) || Boolean(localPathOf(attachment))
}

export function toPreviewImage(attachment: AttachmentInfo): PreviewImage | null {
  if (!isImageMime(attachment.mimeType) && fileKindOf(attachment) !== 'image') return null
  if (!attachment.url) return null
  const localPath = localPathOf(attachment)
  const openUrl = attachment.url && isHttpUrl(attachment.url) && !localPath ? attachment.url : null
  return {
    src: attachment.url,
    name: attachment.name,
    size: attachment.size,
    mimeType: attachment.mimeType,
    alt: attachment.alt?.trim() || attachment.name,
    localPath,
    openUrl,
  }
}

export function previewImagesOf(attachments: readonly AttachmentInfo[]): PreviewImage[] {
  return attachments.flatMap((attachment) => {
    const image = toPreviewImage(attachment)
    return image ? [image] : []
  })
}

export function fileToAttachment(
  file: File,
  previewUrl: string | null,
  localPath?: string | null,
): AttachmentInfo {
  return {
    name: file.name,
    mimeType: mimeTypeOfFile(file),
    size: file.size,
    ...(previewUrl ? { url: previewUrl } : {}),
    ...(localPath ? { localPath } : {}),
  }
}

export type PendingFile = { file: File; previewUrl: string | null; localPath: string | null }

function electronFilePath(file: File): string | null {
  const api =
    typeof window !== 'undefined' ? window.maru?.localFiles?.pathForFile?.(file) : undefined
  if (api) return parseLocalFilePath(api)
  const path = (file as File & { path?: string }).path
  return typeof path === 'string' && path.length > 0 ? parseLocalFilePath(path) : null
}

export function toPendingFile(file: File): PendingFile {
  const localPath = electronFilePath(file)
  return {
    file,
    previewUrl: isImageFile(file) ? URL.createObjectURL(file) : null,
    localPath,
  }
}

export function revokePending(pending: PendingFile): void {
  if (pending.previewUrl) URL.revokeObjectURL(pending.previewUrl)
}

/**
 * Downscales an image URL for chat thumbnails. Returns the original URL when
 * the image is already small, unsupported, or decoding fails.
 */
export async function downscaleImageUrl(
  src: string,
  maxEdge: number = THUMB_MAX_EDGE,
): Promise<string> {
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return src

  try {
    const response = await fetch(src)
    const blob = await response.blob()
    const bitmap = await createImageBitmap(blob)
    try {
      const longest = Math.max(bitmap.width, bitmap.height)
      if (longest <= maxEdge) return src

      const scale = maxEdge / longest
      const width = Math.max(1, Math.round(bitmap.width * scale))
      const height = Math.max(1, Math.round(bitmap.height * scale))
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const context = canvas.getContext('2d')
      if (!context) return src
      context.drawImage(bitmap, 0, 0, width, height)

      const type =
        blob.type.startsWith('image/') && blob.type !== 'image/svg+xml' ? blob.type : 'image/png'
      const out = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.85))
      if (!out) return src
      return URL.createObjectURL(out)
    } finally {
      bitmap.close()
    }
  } catch {
    return src
  }
}
