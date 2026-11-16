import { BROWSER_INPUT_MAX } from './browser'

export type NormalizeAddressResult =
  | { readonly kind: 'url'; readonly url: string }
  | { readonly kind: 'search'; readonly url: string; readonly query: string }
  | { readonly kind: 'refuse'; readonly reason: string }

const GOOGLE_SEARCH = 'https://www.google.com/search?q='

const LOCAL_HOST = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:[/?#].*)?$/i

/**
 * Turn an address-bar string into a navigation URL, a Google search, or a refusal.
 * Spec 0013: local hosts → http, bare domain → https, spaces/no dot → search,
 * other schemes refused. Ideas from lkh0310kr/workspace (reimplemented).
 */
export function normalizeAddress(raw: string): NormalizeAddressResult {
  const input = raw.trim()
  if (!input) return { kind: 'refuse', reason: 'empty' }
  if (input.length > BROWSER_INPUT_MAX) return { kind: 'refuse', reason: 'too long' }

  const scheme = readScheme(input)
  if (scheme) {
    if (scheme === 'http' || scheme === 'https') {
      try {
        return { kind: 'url', url: new URL(input).href }
      } catch {
        return { kind: 'refuse', reason: 'invalid url' }
      }
    }
    return { kind: 'refuse', reason: 'scheme not allowed' }
  }

  if (LOCAL_HOST.test(input)) {
    try {
      return { kind: 'url', url: new URL(`http://${input}`).href }
    } catch {
      return { kind: 'refuse', reason: 'invalid url' }
    }
  }

  if (/\s/.test(input) || !input.includes('.')) {
    return {
      kind: 'search',
      query: input,
      url: `${GOOGLE_SEARCH}${encodeURIComponent(input)}`,
    }
  }

  try {
    return { kind: 'url', url: new URL(`https://${input}`).href }
  } catch {
    return { kind: 'refuse', reason: 'invalid url' }
  }
}

function readScheme(input: string): string | null {
  const match = /^([a-z][a-z0-9+.-]*):/i.exec(input)
  if (!match?.[1]) return null
  const rest = input.slice(match[0].length)
  // `localhost:5173` is a host:port, not a URI scheme.
  if (/^\d/.test(rest)) return null
  return match[1].toLowerCase()
}

/** Host shown in the muted address field when the bar is not focused. */
export function displayHost(url: string): string {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return url
    return parsed.host || url
  } catch {
    return url
  }
}
