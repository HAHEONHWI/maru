const ROOT = /<svg\b([^>]*)>/i
const BANNED =
  /<\s*(?:script|foreignObject|image|iframe|object|embed)\b|javascript:|href\s*=\s*["']https?:|xlink:href\s*=\s*["']https?:/i

/** A published width or height, when it is a plain px length. */
function pxLength(attrs: string, name: string): string | undefined {
  const raw = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(attrs)
  const value = (raw?.[1] ?? raw?.[2] ?? '').trim()
  return /^(\d+(?:\.\d+)?)(?:px)?$/.exec(value)?.[1]
}

/**
 * Turns a vendored logo into one inline svg. Path data stays as published.
 * Width and height are dropped so the tile size comes from CSS. A file that
 * sized itself with those attributes and no viewBox gets that box, so the
 * drawing scales instead of being clipped to the tile.
 */
export function inlineLogo(svg: string): string {
  const start = svg.search(/<svg\b/i)
  if (start < 0) throw new Error('vendor mark is missing an svg root')
  const body = svg.slice(start)
  const close = body.lastIndexOf('</svg>')
  if (close < 0) throw new Error('vendor mark is missing an svg root')
  const document = body.slice(0, close + '</svg>'.length)
  if (BANNED.test(document)) throw new Error('vendor mark is not a plain drawing')
  return document.replace(ROOT, (_match, attrs: string) => {
    const width = pxLength(attrs, 'width')
    const height = pxLength(attrs, 'height')
    const cleaned = attrs.replace(/\s(?:width|height|id|class)\s*=\s*(?:"[^"]*"|'[^']*')/gi, '')
    const hidden = /\saria-hidden\s*=/.test(cleaned) ? '' : ' aria-hidden="true"'
    const box =
      /\sviewBox\s*=/.test(cleaned) || !width || !height ? '' : ` viewBox="0 0 ${width} ${height}"`
    return `<svg class="app-mark app-mark-logo"${hidden}${box}${cleaned}>`
  })
}
