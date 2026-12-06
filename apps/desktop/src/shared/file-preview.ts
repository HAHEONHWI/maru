import { isArtifactMediaId } from './artifacts'

export type FilePreviewKind = 'pdf' | 'text' | 'csv' | 'json' | 'none'

export const FILE_PREVIEW_PDF_MAX_BYTES = 64 * 1024 * 1024

export const FILE_PREVIEW_TEXT_MAX_BYTES = 5 * 1024 * 1024

export const FILE_PREVIEW_REF_PREFIX = 'attachment:'

export type FilePreviewTarget = {
  readonly mediaId: string
  readonly name: string
  readonly mimeType: string
  readonly size: number
}

export type FilePreview =
  | { readonly kind: Exclude<FilePreviewKind, 'none'> }
  | { readonly kind: 'none'; readonly reason: 'type' | 'too-large' }

const TEXT_EXT =
  /\.(?:txt|text|log|ini|cfg|conf|env|properties|ya?ml|toml|xml|plist|css|scss|sass|less|js|mjs|cjs|jsx|ts|mts|cts|tsx|py|rb|go|rs|java|kt|kts|swift|c|h|cc|cpp|hpp|cs|php|pl|lua|r|sql|sh|bash|zsh|fish|ps1|bat|dockerfile|makefile|gradle|vue|svelte|diff|patch|tex|srt|vtt|jsonl|ndjson)$/i

const TEXT_MIME = new Set([
  'application/xml',
  'application/x-yaml',
  'application/yaml',
  'application/toml',
  'application/javascript',
  'application/x-javascript',
  'application/typescript',
  'application/x-sh',
  'application/sql',
  'application/x-httpd-php',
])

function baseMime(mimeType: string): string {
  return (mimeType.split(';')[0] ?? '').trim().toLowerCase()
}

export function filePreviewKindOf(file: {
  readonly name: string
  readonly mimeType: string
}): FilePreviewKind {
  const mime = baseMime(file.mimeType)
  const name = file.name.trim()
  if (mime === 'application/pdf' || /\.pdf$/i.test(name)) return 'pdf'
  if (mime === 'text/csv' || mime === 'text/tab-separated-values' || /\.(?:csv|tsv)$/i.test(name)) {
    return 'csv'
  }
  if (mime === 'application/json' || mime.endsWith('+json') || /\.(?:json|geojson)$/i.test(name))
    return 'json'
  if (TEXT_EXT.test(name) || /^(?:dockerfile|makefile|readme)$/i.test(name)) return 'text'
  if (mime.startsWith('text/') || TEXT_MIME.has(mime)) return 'text'
  return 'none'
}

export function filePreviewMaxBytes(kind: FilePreviewKind): number {
  return kind === 'pdf' ? FILE_PREVIEW_PDF_MAX_BYTES : FILE_PREVIEW_TEXT_MAX_BYTES
}

export function filePreviewOf(file: {
  readonly name: string
  readonly mimeType: string
  readonly size: number
}): FilePreview {
  const kind = filePreviewKindOf(file)
  if (kind === 'none') return { kind: 'none', reason: 'type' }
  if (file.size > filePreviewMaxBytes(kind)) return { kind: 'none', reason: 'too-large' }
  return { kind }
}

export function filePreviewRef(target: FilePreviewTarget): string {
  const params = new URLSearchParams({
    name: target.name,
    type: target.mimeType,
    size: String(Math.max(0, Math.floor(target.size))),
  })
  return `${FILE_PREVIEW_REF_PREFIX}${target.mediaId}?${params.toString()}`
}

export function filePreviewTargetFromRef(ref: string | null): FilePreviewTarget | null {
  if (ref === null || !ref.startsWith(FILE_PREVIEW_REF_PREFIX)) return null
  const rest = ref.slice(FILE_PREVIEW_REF_PREFIX.length)
  const query = rest.indexOf('?')
  const mediaId = query === -1 ? rest : rest.slice(0, query)
  if (!isArtifactMediaId(mediaId)) return null
  const params = new URLSearchParams(query === -1 ? '' : rest.slice(query + 1))
  const size = Number(params.get('size') ?? '0')
  return {
    mediaId,
    name: params.get('name')?.trim() || mediaId.slice(0, 12),
    mimeType: params.get('type') ?? '',
    size: Number.isFinite(size) && size > 0 ? Math.floor(size) : 0,
  }
}
