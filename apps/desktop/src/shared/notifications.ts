import { t } from './i18n'

export type NotificationSettings = {
  readonly enabled: boolean
  readonly sound: boolean
  readonly preview: boolean
  readonly mutedAgents: readonly string[]
  readonly mutedGroups: readonly string[]
}

export const NOTIFICATION_DEFAULTS: NotificationSettings = {
  enabled: true,
  sound: true,
  preview: true,
  mutedAgents: [],
  mutedGroups: [],
}

export const NOTIFICATIONS_CHANNELS = {
  get: 'notifications:get',
  save: 'notifications:save',
  changed: 'notifications:changed',
} as const

export interface NotificationsApi {
  get(): Promise<NotificationSettings>
  save(settings: NotificationSettings): Promise<NotificationSettings>
  onChange(listener: (settings: NotificationSettings) => void): () => void
}

const SWITCHES = ['enabled', 'sound', 'preview'] as const

export function parseNotificationSettings(raw: unknown): NotificationSettings | string {
  if (typeof raw !== 'object' || raw === null) return t('notifications.error.missing')
  const value = raw as Record<string, unknown>
  for (const key of SWITCHES) {
    if (value[key] !== undefined && typeof value[key] !== 'boolean') {
      return t('notifications.error.switch', { key })
    }
  }
  const mutedAgents = parseStringList(value.mutedAgents, () => t('notifications.error.mutedBots'))
  if (typeof mutedAgents === 'string') return mutedAgents
  const mutedGroups = parseStringList(value.mutedGroups, () => t('notifications.error.mutedTeams'))
  if (typeof mutedGroups === 'string') return mutedGroups
  return {
    enabled: (value.enabled as boolean | undefined) ?? NOTIFICATION_DEFAULTS.enabled,
    sound: (value.sound as boolean | undefined) ?? NOTIFICATION_DEFAULTS.sound,
    preview: (value.preview as boolean | undefined) ?? NOTIFICATION_DEFAULTS.preview,
    mutedAgents,
    mutedGroups,
  }
}

function parseStringList(value: unknown, label: () => string): readonly string[] | string {
  const list = value ?? []
  if (
    !Array.isArray(list) ||
    !list.every((id): id is string => typeof id === 'string' && id !== '')
  ) {
    return label()
  }
  return [...new Set(list)]
}

export function withAgentMuted(
  settings: NotificationSettings,
  agentId: string,
  muted: boolean,
): NotificationSettings {
  const others = settings.mutedAgents.filter((id) => id !== agentId)
  return { ...settings, mutedAgents: muted ? [...others, agentId] : others }
}

export function withGroupMuted(
  settings: NotificationSettings,
  sessionKey: string,
  muted: boolean,
): NotificationSettings {
  const others = settings.mutedGroups.filter((key) => key !== sessionKey)
  return { ...settings, mutedGroups: muted ? [...others, sessionKey] : others }
}
