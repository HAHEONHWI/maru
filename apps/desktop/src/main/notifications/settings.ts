import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import {
  NOTIFICATION_DEFAULTS,
  parseNotificationSettings,
  type NotificationSettings,
} from '../../shared/notifications'

export interface NotificationSettingsStore {
  /** The last loaded or saved settings, or the defaults before the first load. */
  current(): NotificationSettings
  load(): Promise<NotificationSettings>
  save(settings: NotificationSettings): Promise<NotificationSettings>
}

export function createNotificationSettingsStore(
  file: string,
  log: (message: string) => void = (message) => console.warn(`notifications: ${message}`),
): NotificationSettingsStore {
  let cache: NotificationSettings | null = null

  return {
    current: () => cache ?? NOTIFICATION_DEFAULTS,
    async load() {
      if (cache) return cache
      const raw = await readFile(file, 'utf8').catch(() => null)
      let parsed: NotificationSettings | string = NOTIFICATION_DEFAULTS
      if (raw !== null) {
        try {
          parsed = parseNotificationSettings(JSON.parse(raw))
        } catch {
          parsed = 'not JSON'
        }
      }
      if (typeof parsed === 'string') log(`ignoring ${file}: ${parsed}`)
      cache = typeof parsed === 'string' ? NOTIFICATION_DEFAULTS : parsed
      return cache
    },
    async save(settings) {
      const parsed = parseNotificationSettings(settings)
      if (typeof parsed === 'string') throw new Error(parsed)
      await mkdir(dirname(file), { recursive: true, mode: 0o700 })
      const temp = `${file}.${process.pid}.tmp`
      await writeFile(temp, `${JSON.stringify(parsed, null, 2)}\n`, { mode: 0o600 })
      await rename(temp, file)
      cache = parsed
      return parsed
    },
  }
}
