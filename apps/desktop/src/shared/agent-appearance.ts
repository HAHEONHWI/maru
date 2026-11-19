/** Local display overrides for agents. Gateway config stays untouched. */

export const AVATAR_IDS = [
  'ball',
  'cloud',
  'square',
  'star',
  'cluster',
  'bean',
  'flower',
  'teardrop',
  'capsule',
  'pick',
  'gem',
  'splat',
] as const

export type AvatarId = (typeof AVATAR_IDS)[number]

export const AVATAR_LABELS: Record<AvatarId, string> = {
  ball: 'Ball',
  cloud: 'Cloud',
  square: 'Square',
  star: 'Star',
  cluster: 'Cluster',
  bean: 'Bean',
  flower: 'Flower',
  teardrop: 'Teardrop',
  capsule: 'Capsule',
  pick: 'Pick',
  gem: 'Gem',
  splat: 'Splat',
}

/** Avatar ids saved before the v2 set, mapped to the closest new shape. */
const LEGACY_AVATAR_IDS: Readonly<Record<string, AvatarId>> = {
  plain: 'ball',
  spects: 'square',
  sprout: 'cluster',
  beanie: 'cloud',
  bow: 'capsule',
  antenna: 'splat',
  spark: 'star',
  phones: 'cloud',
  lens: 'ball',
  cone: 'pick',
  leaf: 'teardrop',
  blush: 'bean',
  ribbon: 'capsule',
  crown: 'gem',
  moon: 'bean',
}

export type AvatarColor = { body: string; eye: string }

const BLUE: AvatarColor = { body: '#3B82F6', eye: '#1E3A8A' }

const AVATAR_BODIES = [
  BLUE.body,
  '#8B5CF6',
  '#059669',
  '#CC6A08',
  '#DB2777',
  '#0D9488',
  '#A16207',
  '#64748B',
  '#5A940C',
  '#EF4444',
] as const

/** Eyes are the body colour mixed with 55% black; blue keeps the artwork's navy. */
export function avatarEyeColor(body: string): string {
  if (body === BLUE.body) return BLUE.eye
  const channel = (offset: number) =>
    Math.round(Number.parseInt(body.slice(offset, offset + 2), 16) * 0.45)
      .toString(16)
      .padStart(2, '0')
  return `#${channel(1)}${channel(3)}${channel(5)}`.toUpperCase()
}

export const AVATAR_COLORS: readonly AvatarColor[] = AVATAR_BODIES.map((body) => ({
  body,
  eye: avatarEyeColor(body),
}))

export const AVATAR_COLOR_COUNT = AVATAR_COLORS.length

/** Colours for a 1-based slot. */
export function avatarColor(slot: number): AvatarColor {
  return AVATAR_COLORS[slot - 1] ?? BLUE
}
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

/** Accepts current ids and ids saved before the v2 avatar set. */
export function parseAvatarId(value: unknown): AvatarId | undefined {
  if (isAvatarId(value)) return value
  return typeof value === 'string' ? LEGACY_AVATAR_IDS[value] : undefined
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
  return AVATAR_IDS[appearanceSlot(agentId, AVATAR_IDS.length) - 1] ?? 'ball'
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
    avatarId: parseAvatarId(override?.avatarId) ?? defaultAvatarId(agentId),
    colorSlot:
      override?.colorSlot !== undefined && isColorSlot(override.colorSlot)
        ? override.colorSlot
        : defaultColorSlot(agentId),
    displayName: displayName && displayName.length > 0 ? displayName : gatewayName,
  }
}

export function mentionColor(
  agentId: string,
  gatewayName: string,
  override: AgentAppearanceOverride | undefined,
): string {
  return avatarColor(resolveAgentAppearance(agentId, gatewayName, override).colorSlot).body
}

export function parseAgentAppearanceOverride(raw: unknown): AgentAppearanceOverride | string {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return 'not an object'
  const { avatarId, colorSlot, displayName } = raw as Record<string, unknown>
  const next: AgentAppearanceOverride = {}
  if (avatarId !== undefined) {
    const parsed = parseAvatarId(avatarId)
    if (!parsed) return 'unknown avatar'
    next.avatarId = parsed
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
