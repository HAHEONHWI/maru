const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SESSION_KEY = /^agent:[^:\s]+:\S+$/

/** Last resort when a bot has no record name and no appearance name. */
export const ANOTHER_BOT = 'another bot'

export function isUuid(value: string): boolean {
  return UUID.test(value.trim())
}

export function isSessionKey(value: string): boolean {
  return SESSION_KEY.test(value.trim())
}

/** A short id a person can read, such as `brief`. A UUID or session key is not one. */
export function isHumanSlug(value: string): boolean {
  const trimmed = value.trim()
  if (trimmed.length === 0 || trimmed.length > 64) return false
  if (isUuid(trimmed) || trimmed.includes(':')) return false
  return /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(trimmed)
}

/** A name safe to show. Empty, UUID, and session-key strings are skipped. */
export function readableBotName(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (trimmed.length === 0 || isUuid(trimmed) || isSessionKey(trimmed)) return null
  return trimmed
}

/** First readable candidate, or `another bot` when every candidate is an id. */
export function botDisplayName(...candidates: Array<string | null | undefined>): string {
  for (const candidate of candidates) {
    const name = readableBotName(candidate)
    if (name) return name
  }
  return ANOTHER_BOT
}
