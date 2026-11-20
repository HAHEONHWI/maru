import { isBotGroup, type BotGroup } from './groups'

export type ClientPrefsSnapshot = {
  synced: boolean
  pins: string[]
  groups: BotGroup[]
}

export type LocalClientPrefs = {
  pins: string[]
  groups: BotGroup[]
}

export const CLIENT_PREFS_CHANNELS = {
  start: 'client-prefs:start',
  setPins: 'client-prefs:set-pins',
  setGroups: 'client-prefs:set-groups',
  changed: 'client-prefs:changed',
} as const

export type ClientPrefsApi = {
  start(local: LocalClientPrefs): Promise<ClientPrefsSnapshot>
  setPins(pins: readonly string[]): Promise<void>
  setGroups(groups: readonly BotGroup[]): Promise<void>
  onChange(listener: (snapshot: ClientPrefsSnapshot) => void): () => void
}

export function parsePins(raw: unknown): string[] | null {
  if (!Array.isArray(raw)) return null
  if (!raw.every((id): id is string => typeof id === 'string' && id.trim() !== '')) return null
  return [...raw]
}

export function parseGroups(raw: unknown): BotGroup[] | null {
  if (!Array.isArray(raw) || !raw.every(isBotGroup)) return null
  return raw.map((group) => ({ ...group, memberIds: [...group.memberIds] }))
}

export function parseLocalClientPrefs(raw: unknown): LocalClientPrefs | null {
  if (typeof raw !== 'object' || raw === null) return null
  const value = raw as Record<string, unknown>
  const pins = parsePins(value.pins)
  const groups = parseGroups(value.groups)
  return pins && groups ? { pins, groups } : null
}
