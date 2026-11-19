/**
 * Older-page cursor on a Gateway `chat.history` result.
 *
 * The installed client pages backward the same way (`@openclaw/gateway-client`
 * `recoverTerminalReply`): omit `offset` for the newest page, then pass
 * `nextOffset` while `hasMore` is true. `cursor` on this method is a forward
 * delta, not an older page. A `nextOffset` that does not move forward cannot
 * be followed. `windowReset` is a replacement tail, not a page to prepend.
 */
export type HistoryCursor = {
  hasMore: boolean
  nextOffset: number | null
  windowReset: boolean
}

const NONE: HistoryCursor = { hasMore: false, nextOffset: null, windowReset: false }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Reads `hasMore`, `nextOffset`, and `windowReset` from a `chat.history` payload. */
export function readHistoryCursor(raw: unknown, requestedOffset?: number): HistoryCursor {
  if (!isRecord(raw)) return NONE
  const previous = requestedOffset ?? 0
  const next = raw.nextOffset
  const nextOffset =
    typeof next === 'number' && Number.isSafeInteger(next) && next > previous ? next : null
  const hasMore = raw.hasMore === true && nextOffset !== null
  return {
    hasMore,
    nextOffset: hasMore ? nextOffset : null,
    windowReset: raw.windowReset === true,
  }
}
