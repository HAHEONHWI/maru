/** Bot groups for Maru Desktop (spec 0018 phase 3). */

/** Inclusive cap: coordinator plus specialists, enforced in the UI. */
export const MAX_GROUP_MEMBERS = 6

/** At least the coordinator and one other bot. */
export const MIN_GROUP_MEMBERS = 2

export type BotGroup = {
  /** Stable slug used in the Gateway session key (`group-<slug>`). */
  id: string
  name: string
  /** Always the Gateway default bot (Chief of Staff / coordinator). */
  coordinatorId: string
  /** Member agent ids; includes the coordinator. Length is 2–6. */
  memberIds: string[]
  /** Gateway session owned by the coordinator: `agent:<coordinator>:group-<slug>`. */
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

/** Canonical Gateway session key for a Maru bot group. */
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

/** Lowercase slug for session keys: letters, digits, hyphens. */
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

/**
 * Gateway `tools.agentToAgent` policy snapshot.
 * Cross-agent access defaults to enabled when the field is omitted.
 */
export type AgentToAgentPolicy = {
  enabled: boolean
  /** Null means unset (allow-all when enabled). */
  allow: string[] | null
  /** True when Maru can offer an explicit enable via config.patch. */
  canPatch: boolean
}

export type AgentToAgentPolicyResult =
  { ok: true; policy: AgentToAgentPolicy } | { ok: false; error: string }

export type CreateGroupSessionInput = {
  sessionKey: string
  agentId: string
  label: string
}

export type CreateGroupSessionResult =
  { ok: true; sessionKey: string } | { ok: false; error: string }

export type DeleteGroupSessionResult = { ok: true } | { ok: false; error: string }

export type EnableAgentToAgentResult = { ok: true } | { ok: false; error: string }
