import { nfc } from './nfc'

export const ARTIFACT_SCHEME = 'maru-artifact'

/** The session artifact pages run in. It holds no cookies or sign-ins from the browser pane. */
export const ARTIFACT_PARTITION = 'persist:maru-artifacts'

/** Where a self-contained page may load libraries and fonts from. Every other host is refused. */
export const ARTIFACT_HOSTS: readonly string[] = [
  'cdnjs.cloudflare.com',
  'cdn.jsdelivr.net',
  'unpkg.com',
  'cdn.tailwindcss.com',
  'code.jquery.com',
  'fonts.googleapis.com',
  'fonts.gstatic.com',
]

const MEDIA_ID = /^[0-9a-f]{64}$/

/** The stored HTML file as it was sent. */
export const ARTIFACT_PAGE_PATH = '/'
/** The same bytes, wrapped in a fixed page as a Markdown document. */
export const ARTIFACT_MARKDOWN_PATH = '/markdown'
/** The same bytes, wrapped in a fixed page as a drawing. */
export const ARTIFACT_SVG_PATH = '/svg'
/** The same bytes as escaped text with line numbers, where nothing in the file runs. */
export const ARTIFACT_SOURCE_PATH = '/source'

/** Paths answered for every artifact. A folder artifact also answers each path in its file list. */
export const ARTIFACT_PATHS: readonly string[] = [
  ARTIFACT_PAGE_PATH,
  ARTIFACT_MARKDOWN_PATH,
  ARTIFACT_SVG_PATH,
  ARTIFACT_SOURCE_PATH,
]

/** The largest file whose text the pane copies or lists. */
export const ARTIFACT_TEXT_MAX_BYTES = 5 * 1024 * 1024

export const ARTIFACT_IPC_CHANNELS = {
  readText: 'artifacts:read-text',
  saveFolder: 'artifacts:save-folder',
} as const

export type ArtifactTextResult = { ok: true; text: string } | { ok: false; error: string }

/** A folder save. `skipped` means this page is a single file, so the caller saves that file. */
export type ArtifactSaveFolderResult =
  { ok: true } | { ok: false; skipped: true } | { ok: false; error: string }

export type ArtifactApi = {
  readText(mediaId: string): Promise<ArtifactTextResult>
  saveFolder(mediaId: string, name: string): Promise<ArtifactSaveFolderResult>
}

export function artifactUrl(mediaId: string, path: string = ARTIFACT_PAGE_PATH): string {
  return `${ARTIFACT_SCHEME}://${mediaId}${path}`
}

/**
 * The path of an artifact URL. `URL.pathname` leaves a space or a non-ASCII name percent-encoded,
 * so `노트.js` would not match the file that was stored under that name. One decode restores it.
 * A `..` segment is refused on the raw URL before this path is used.
 */
export function artifactPathname(raw: string): string {
  let pathname: string
  try {
    pathname = new URL(raw).pathname
  } catch {
    return ''
  }
  try {
    return decodeURIComponent(pathname)
  } catch {
    return pathname
  }
}

/** What `resolve` may answer: a cache path, nothing, or the reason the file could not be read. */
export type ArtifactResolveResult = string | null | { readonly error: string }

/** The stored file, or the reason it could not be read. */
export async function resolveArtifactFile(
  resolve: (mediaId: string) => Promise<ArtifactResolveResult>,
  mediaId: string,
): Promise<{ path: string } | { error: string }> {
  try {
    const found = await resolve(mediaId)
    if (typeof found === 'string' && found !== '') return { path: found }
    if (found && typeof found === 'object' && found.error.trim() !== '')
      return { error: found.error }
  } catch (error) {
    const message = error instanceof Error ? error.message.trim() : ''
    if (message) return { error: message }
  }
  return { error: 'This page could not be loaded.' }
}

/** The address of an artifact's source. It carries the view it came from, so the pane can go back to it. */
export function artifactSourceUrl(mediaId: string, view: string = ARTIFACT_PAGE_PATH): string {
  const source = artifactUrl(mediaId, ARTIFACT_SOURCE_PATH)
  return view === ARTIFACT_PAGE_PATH ? source : `${source}?view=${encodeURIComponent(view)}`
}

/**
 * The path that shows the artifact itself: where the address is, or for a source address, the view it
 * came from. A Markdown or SVG file must never be shown at the plain page path, which would run it as HTML.
 */
export function artifactViewPath(raw: string): string {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return ARTIFACT_PAGE_PATH
  }
  const path =
    url.pathname === ARTIFACT_SOURCE_PATH ? (url.searchParams.get('view') ?? '') : url.pathname
  return path !== ARTIFACT_SOURCE_PATH && ARTIFACT_PATHS.includes(path) ? path : ARTIFACT_PAGE_PATH
}

export function isArtifactMediaId(raw: unknown): raw is string {
  return typeof raw === 'string' && MEDIA_ID.test(raw)
}

/** The media id an artifact URL names, or null for any other URL. */
export function artifactMediaId(raw: string): string | null {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  if (url.protocol !== `${ARTIFACT_SCHEME}:`) return null
  return MEDIA_ID.test(url.hostname) ? url.hostname : null
}

export function isArtifactUrl(raw: string): boolean {
  return artifactMediaId(raw) !== null
}

/**
 * What an artifact pane shows in place of its address: the page's own title, or "Page" when it has none.
 * A guest without a `<title>` reports its URL as the title, which never names the page.
 */
export function artifactPageName(title: string, url: string): string {
  const name = title.trim()
  if (!name || name === url || name.toLowerCase().startsWith(`${ARTIFACT_SCHEME}:`)) return 'Page'
  const id = artifactMediaId(url)
  if (id && name.toLowerCase().startsWith(id)) return 'Page'
  return nfc(name)
}

/**
 * What an artifact's tab shows: the page's own title, else the name it was opened with, else "Page".
 * The address and the media id never name a tab, whether they arrive as the title or as the name.
 */
export function artifactTabName(title: string, url: string, openedName = ''): string {
  const page = artifactPageName(title, url)
  if (page !== 'Page') return page
  return artifactPageName(openedName, url)
}

/** The kinds of file the app shows as an artifact, each in a pane of its own. */
export type ArtifactKind = 'html' | 'markdown' | 'svg'

/**
 * How a file is shown as an artifact: HTML as its own page, Markdown as a document, an SVG drawing as an
 * image. Null for any other file, which keeps the file chip.
 */
export function artifactKindOf(file: {
  readonly name: string
  readonly mimeType: string
}): ArtifactKind | null {
  const type = file.mimeType.split(';')[0]?.trim().toLowerCase()
  const octet = type === 'application/octet-stream'
  if (type === 'text/html' || (octet && /\.html?$/i.test(file.name))) return 'html'
  if (type === 'text/markdown' || (octet && /\.(?:md|markdown)$/i.test(file.name)))
    return 'markdown'
  if (type === 'image/svg+xml' || (octet && /\.svg$/i.test(file.name))) return 'svg'
  return null
}

/** An attachment the app shows as an artifact rather than a file chip. */
export function isArtifactFile(file: {
  readonly name: string
  readonly mimeType: string
}): boolean {
  return artifactKindOf(file) !== null
}

/** Whether a page in the artifact session may make this request. */
export function artifactRequestAllowed(raw: string): boolean {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return false
  }
  if (url.protocol === `${ARTIFACT_SCHEME}:`) return MEDIA_ID.test(url.hostname)
  if (url.protocol === 'data:' || url.protocol === 'blob:' || url.protocol === 'about:') return true
  return url.protocol === 'https:' && ARTIFACT_HOSTS.includes(url.hostname)
}

export function artifactContentSecurityPolicy(): string {
  const hosts = ARTIFACT_HOSTS.map((host) => `https://${host}`).join(' ')
  return [
    `default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob: ${hosts}`,
    `connect-src 'self' data: blob: ${hosts}`,
    "form-action 'none'",
    "base-uri 'none'",
    "object-src 'none'",
  ].join('; ')
}
