export const MAX_GROUP_MEMBERS = 6

export const MIN_GROUP_MEMBERS = 2

export type BotGroup = {
  id: string
  name: string
  coordinatorId: string
  memberIds: string[]
  sessionKey: string
  createdAt: number
  updatedAt: number
  backend?: 'maru-server'
}

export function isBotGroup(value: unknown): value is BotGroup {
  if (!value || typeof value !== 'object') return false
  const row = value as Record<string, unknown>
  return (
    typeof row.id === 'string' &&
    typeof row.name === 'string' &&
    typeof row.coordinatorId === 'string' &&
    Array.isArray(row.memberIds) &&
    row.memberIds.every((id) => typeof id === 'string') &&
    typeof row.sessionKey === 'string' &&
    typeof row.createdAt === 'number' &&
    typeof row.updatedAt === 'number'
  )
}

const GROUP_KEY_RE = /^agent:([^:]+):group-(.+)$/

export function groupSessionKey(coordinatorId: string, slug: string): string {
  return `agent:${coordinatorId}:group-${slug}`
}

export function isGroupSessionKey(sessionKey: string): boolean {
  return GROUP_KEY_RE.test(sessionKey)
}

export function parseGroupSessionKey(
  sessionKey: string,
): { coordinatorId: string; slug: string } | null {
  const match = GROUP_KEY_RE.exec(sessionKey)
  if (!match?.[1] || !match[2]) return null
  return { coordinatorId: match[1], slug: match[2] }
}

export function slugifyGroupName(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
  return slug || 'group'
}

export function normalizeGroupMembers(
  coordinatorId: string,
  memberIds: readonly string[],
): string[] | null {
  const unique = [...new Set(memberIds.map((id) => id.trim()).filter(Boolean))]
  if (!unique.includes(coordinatorId)) unique.unshift(coordinatorId)
  else {
    const rest = unique.filter((id) => id !== coordinatorId)
    unique.splice(0, unique.length, coordinatorId, ...rest)
  }
  if (unique.length < MIN_GROUP_MEMBERS || unique.length > MAX_GROUP_MEMBERS) return null
  return unique
}
