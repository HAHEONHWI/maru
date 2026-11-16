import { isHttpUrl } from '../../shared/browser'

/** Return an http(s) URL, or null for other schemes / invalid values (spec 0013). */
export function httpLinkFromHref(href: string | undefined | null): string | null {
  if (!href) return null
  const trimmed = href.trim()
  if (!trimmed) return null
  try {
    const url = new URL(trimmed)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    return url.href
  } catch {
    return null
  }
}

/** True when `value` is already a full http(s) URL (terminal / OSC text). */
export function isOpenableHttpUrl(value: string): boolean {
  return isHttpUrl(value.trim())
}

/**
 * http(s) URLs in a terminal line. Trailing sentence punctuation is stripped,
 * matching ghostty-web's UrlRegexProvider habit without adopting its other schemes.
 */
export const HTTP_URL_IN_TEXT = /https?:\/\/[\w\-.~:/?#@!$&*+,;=%]+/gi

const TRAILING_PUNCTUATION = /[.,;:!?)\]]+$/

export type DetectedHttpUrl = {
  readonly url: string
  readonly start: number
  readonly end: number
}

export function detectHttpUrlsInLine(line: string): DetectedHttpUrl[] {
  const found: DetectedHttpUrl[] = []
  HTTP_URL_IN_TEXT.lastIndex = 0
  let match = HTTP_URL_IN_TEXT.exec(line)
  while (match !== null) {
    let text = match[0]
    const start = match.index
    const stripped = text.replace(TRAILING_PUNCTUATION, '')
    if (stripped.length >= 8 && isHttpUrl(stripped)) {
      text = stripped
      found.push({ url: text, start, end: start + text.length - 1 })
    }
    match = HTTP_URL_IN_TEXT.exec(line)
  }
  return found
}
