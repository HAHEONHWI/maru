/** Local display overrides for agents. Gateway config stays untouched. */

export const AVATAR_IDS = [
  'plain',
  'spects',
  'sprout',
  'beanie',
  'bow',
  'antenna',
  'flower',
  'spark',
  'phones',
  'lens',
  'cone',
  'leaf',
  'blush',
  'ribbon',
  'crown',
  'moon',
] as const

export type AvatarId = (typeof AVATAR_IDS)[number]

export const AVATAR_LABELS: Record<AvatarId, string> = {
  plain: 'Plain',
  spects: 'Spects',
  sprout: 'Sprout',
  beanie: 'Beanie',
  bow: 'Bow',
  antenna: 'Antenna',
  flower: 'Flower',
  spark: 'Spark',
  phones: 'Phones',
  lens: 'Lens',
  cone: 'Cone',
  leaf: 'Leaf',
  blush: 'Blush',
  ribbon: 'Ribbon',
  crown: 'Crown',
  moon: 'Moon',
}

export const AVATAR_COLOR_COUNT = 10
export const DISPLAY_NAME_MAX = 48

export type AgentAppearanceOverride = {
  avatarId?: AvatarId
  colorSlot?: number
  displayName?: string
}

export type AgentAppearanceMap = Record<string, AgentAppearanceOverride>

export type ResolvedAgentAppearance = {
  avatarId: AvatarId
  colorSlot: number
  displayName: string
}

export const AGENT_APPEARANCE_CHANNELS = {
  get: 'agent-appearance:get',
  set: 'agent-appearance:set',
  changed: 'agent-appearance:changed',
} as const

export type AgentAppearanceApi = {
  get(): Promise<AgentAppearanceMap>
  set(agentId: string, override: AgentAppearanceOverride | null): Promise<AgentAppearanceMap>
  onChange(listener: (map: AgentAppearanceMap) => void): () => void
}

const AVATAR_SET = new Set<string>(AVATAR_IDS)

/** Stable 1-based slot from an id string. */
export function appearanceSlot(id: string, count: number): number {
  let hash = 0
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return (hash % count) + 1
}

export function isAvatarId(value: unknown): value is AvatarId {
  return typeof value === 'string' && AVATAR_SET.has(value)
}

export function isColorSlot(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= AVATAR_COLOR_COUNT
  )
}

export function defaultAvatarId(agentId: string): AvatarId {
  return AVATAR_IDS[appearanceSlot(agentId, AVATAR_IDS.length) - 1] ?? 'plain'
}

export function defaultColorSlot(agentId: string): number {
  return appearanceSlot(`color:${agentId}`, AVATAR_COLOR_COUNT)
}

export function resolveAgentAppearance(
  agentId: string,
  gatewayName: string,
  override: AgentAppearanceOverride | undefined,
): ResolvedAgentAppearance {
  const displayName = override?.displayName?.trim()
  return {
    avatarId:
      override?.avatarId && isAvatarId(override.avatarId)
        ? override.avatarId
        : defaultAvatarId(agentId),
    colorSlot:
      override?.colorSlot !== undefined && isColorSlot(override.colorSlot)
        ? override.colorSlot
        : defaultColorSlot(agentId),
    displayName: displayName && displayName.length > 0 ? displayName : gatewayName,
  }
}

export function parseAgentAppearanceOverride(raw: unknown): AgentAppearanceOverride | string {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return 'not an object'
  const { avatarId, colorSlot, displayName } = raw as Record<string, unknown>
  const next: AgentAppearanceOverride = {}
  if (avatarId !== undefined) {
    if (!isAvatarId(avatarId)) return 'unknown avatar'
    next.avatarId = avatarId
  }
  if (colorSlot !== undefined) {
    if (!isColorSlot(colorSlot)) return 'color out of range'
    next.colorSlot = colorSlot
  }
  if (displayName !== undefined) {
    if (typeof displayName !== 'string') return 'display name must be a string'
    const trimmed = displayName.trim()
    if (trimmed.length > DISPLAY_NAME_MAX) return 'display name too long'
    if (trimmed.length > 0) next.displayName = trimmed
  }
  return next
}

export function parseAgentAppearanceMap(raw: unknown): AgentAppearanceMap | string {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return 'not an object'
  const agents = (raw as { agents?: unknown }).agents
  if (agents === undefined) return {}
  if (typeof agents !== 'object' || agents === null || Array.isArray(agents))
    return 'agents must be an object'
  const map: AgentAppearanceMap = {}
  for (const [agentId, value] of Object.entries(agents)) {
    if (typeof agentId !== 'string' || agentId.trim() === '') return 'empty agent id'
    if (agentId.length > 128) return 'agent id too long'
    const parsed = parseAgentAppearanceOverride(value)
    if (typeof parsed === 'string') return parsed
    if (Object.keys(parsed).length > 0) map[agentId] = parsed
  }
  return map
}
