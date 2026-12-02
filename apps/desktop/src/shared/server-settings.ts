import type { HandoffDefault } from '@chaeyn/maru-protocol'
import {
  AVATAR_COLORS,
  avatarColor,
  DISPLAY_NAME_MAX,
  isColorSlot,
  parseAvatarId,
  type AgentAppearanceOverride,
  type AvatarId,
} from './agent-appearance'
import { isPermissionMode, type PermissionMode } from './session-settings'

export const SERVER_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const

export type ServerDefaults = {
  permission: PermissionMode
  effort: string | null
  device: string | null
  resume: boolean
  soulApply: 'auto' | 'approve'
  handoff: HandoffDefault
}

export type ServerSettingsSnapshot =
  | { state: 'off' }
  | { state: 'loading' }
  | { state: 'offline'; defaults: ServerDefaults | null }
  | { state: 'ready'; defaults: ServerDefaults }
  | { state: 'failed'; error: string }

export type ServerDefaultsPatch = Partial<ServerDefaults>

export type ServerBotEdit = {
  id: string
  name: string
  avatarId: AvatarId
  colorSlot: number
}

export type ServerProfile = { text: string; modifiedAt: string | null }

export type ServerProfileWrite = { text: string; baseModifiedAt: string | null }

export type ServerSettingsResult = { ok: true } | { ok: false; error: string }

export type ServerProfileResult =
  { ok: true; profile: ServerProfile } | { ok: false; error: string }

export const SERVER_SETTINGS_CHANNELS = {
  snapshot: 'server-settings:snapshot',
  update: 'server-settings:update',
  updateBot: 'server-settings:update-bot',
  readProfile: 'server-settings:read-profile',
  writeProfile: 'server-settings:write-profile',
  changed: 'server-settings:changed',
} as const

export type ServerSettingsApi = {
  snapshot(): Promise<ServerSettingsSnapshot>
  update(patch: ServerDefaultsPatch): Promise<ServerSettingsResult>
  updateBot(edit: ServerBotEdit): Promise<ServerSettingsResult>
  readProfile(): Promise<ServerProfileResult>
  writeProfile(input: ServerProfileWrite): Promise<ServerProfileResult>
  onChange(listener: (snapshot: ServerSettingsSnapshot) => void): () => void
}

export function colorSlotOf(color: string | undefined): number | undefined {
  if (color === undefined) return undefined
  const at = AVATAR_COLORS.findIndex((entry) => entry.body.toLowerCase() === color.toLowerCase())
  return at < 0 ? undefined : at + 1
}

export function serverBotAppearance(appearance: {
  avatar?: string
  color?: string
}): AgentAppearanceOverride {
  const avatarId = parseAvatarId(appearance.avatar)
  const colorSlot = colorSlotOf(appearance.color)
  return {
    ...(avatarId ? { avatarId } : {}),
    ...(colorSlot ? { colorSlot } : {}),
  }
}

export function serverBotAppearanceParams(edit: Pick<ServerBotEdit, 'avatarId' | 'colorSlot'>): {
  avatar: AvatarId
  color: string
} {
  return { avatar: edit.avatarId, color: avatarColor(edit.colorSlot).body }
}

export function parseDefaultsPatch(raw: unknown): ServerDefaultsPatch | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const { permission, effort, device, resume, soulApply, handoff } = raw as Record<string, unknown>
  const patch: ServerDefaultsPatch = {}
  if (permission !== undefined) {
    if (!isPermissionMode(permission)) return null
    patch.permission = permission
  }
  if (effort !== undefined) {
    if (effort !== null && (typeof effort !== 'string' || effort.length < 1 || effort.length > 32))
      return null
    patch.effort = effort
  }
  if (device !== undefined) {
    if (device !== null && (typeof device !== 'string' || device === '' || device.length > 128))
      return null
    patch.device = device
  }
  if (resume !== undefined) {
    if (typeof resume !== 'boolean') return null
    patch.resume = resume
  }
  if (soulApply !== undefined) {
    if (soulApply !== 'auto' && soulApply !== 'approve') return null
    patch.soulApply = soulApply
  }
  if (handoff !== undefined) {
    if (handoff !== 'ask' && handoff !== 'auto') return null
    patch.handoff = handoff
  }
  return Object.keys(patch).length > 0 ? patch : null
}

export function parseBotEdit(raw: unknown): ServerBotEdit | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const value = raw as Record<string, unknown>
  if (typeof value.id !== 'string' || value.id === '' || value.id.length > 128) return null
  if (typeof value.name !== 'string') return null
  const name = value.name.trim()
  if (name === '' || name.length > DISPLAY_NAME_MAX) return null
  const avatarId = parseAvatarId(value.avatarId)
  if (!avatarId || !isColorSlot(value.colorSlot)) return null
  return { id: value.id, name, avatarId, colorSlot: value.colorSlot }
}

export function parseProfileWrite(raw: unknown): ServerProfileWrite | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const { text, baseModifiedAt } = raw as Record<string, unknown>
  if (typeof text !== 'string') return null
  if (baseModifiedAt !== null && typeof baseModifiedAt !== 'string') return null
  return { text, baseModifiedAt }
}
