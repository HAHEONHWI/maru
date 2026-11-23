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

export function artifactUrl(mediaId: string): string {
  return `${ARTIFACT_SCHEME}://${mediaId}/`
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
  return name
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

/** An attachment that is a page: one HTML file. */
export function isArtifactFile(file: {
  readonly name: string
  readonly mimeType: string
}): boolean {
  const type = file.mimeType.split(';')[0]?.trim().toLowerCase()
  return (
    type === 'text/html' || (type === 'application/octet-stream' && /\.html?$/i.test(file.name))
  )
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
