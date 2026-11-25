export type DiscordPresenceSettings = {
  readonly enabled: boolean
}

export type DiscordPresenceSnapshot = DiscordPresenceSettings & {
  readonly available: boolean
}

export const DISCORD_PRESENCE_DEFAULTS: DiscordPresenceSettings = {
  enabled: false,
}

export const DISCORD_PRESENCE_CHANNELS = {
  get: 'discord-presence:get',
  save: 'discord-presence:save',
  changed: 'discord-presence:changed',
} as const

export interface DiscordPresenceApi {
  get(): Promise<DiscordPresenceSnapshot>
  save(settings: DiscordPresenceSettings): Promise<DiscordPresenceSnapshot>
  onChange(listener: (snapshot: DiscordPresenceSnapshot) => void): () => void
}

export function parseDiscordPresenceSettings(raw: unknown): DiscordPresenceSettings | string {
  if (typeof raw !== 'object' || raw === null) return 'Discord presence settings are missing.'
  const value = raw as Record<string, unknown>
  if (value.enabled !== undefined && typeof value.enabled !== 'boolean') {
    return 'Discord presence must be on or off.'
  }
  return { enabled: value.enabled ?? DISCORD_PRESENCE_DEFAULTS.enabled }
}
