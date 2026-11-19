/** System notification preferences (spec 0024). Main stores them in `notifications.json`. */

export type NotificationSettings = {
  /** Notify about finished replies, Workers, and requests for input. */
  readonly enabled: boolean
  /** Play the system sound with each notification. */
  readonly sound: boolean
  /** Show the first line of a reply. Off shows a generic line such as "New message". */
  readonly preview: boolean
  /** Bots that never notify. Their unread badges still count. */
  readonly mutedAgents: readonly string[]
  /** Group chats that never notify. The bot's other chats still do. */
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

/** Missing fields take their defaults so older files keep working. */
export function parseNotificationSettings(raw: unknown): NotificationSettings | string {
  if (typeof raw !== 'object' || raw === null) return 'Notification settings are missing.'
  const value = raw as Record<string, unknown>
  for (const key of SWITCHES) {
    if (value[key] !== undefined && typeof value[key] !== 'boolean') {
      return `Notification setting "${key}" must be on or off.`
    }
  }
  const mutedAgents = parseStringList(value.mutedAgents, 'Muted bots must be a list of bot ids.')
  if (typeof mutedAgents === 'string') return mutedAgents
  const mutedGroups = parseStringList(
    value.mutedGroups,
    'Muted groups must be a list of session keys.',
  )
  if (typeof mutedGroups === 'string') return mutedGroups
  return {
    enabled: (value.enabled as boolean | undefined) ?? NOTIFICATION_DEFAULTS.enabled,
    sound: (value.sound as boolean | undefined) ?? NOTIFICATION_DEFAULTS.sound,
    preview: (value.preview as boolean | undefined) ?? NOTIFICATION_DEFAULTS.preview,
    mutedAgents,
    mutedGroups,
  }
}

function parseStringList(value: unknown, label: string): readonly string[] | string {
  const list = value ?? []
  if (
    !Array.isArray(list) ||
    !list.every((id): id is string => typeof id === 'string' && id !== '')
  ) {
    return label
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
