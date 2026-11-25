import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import {
  DISCORD_PRESENCE_DEFAULTS,
  parseDiscordPresenceSettings,
  type DiscordPresenceSettings,
} from '../../shared/discord-presence'

export interface DiscordPresenceSettingsStore {
  current(): DiscordPresenceSettings
  load(): Promise<DiscordPresenceSettings>
  save(settings: DiscordPresenceSettings): Promise<DiscordPresenceSettings>
}

export function createDiscordPresenceSettingsStore(
  file: string,
  log: (message: string) => void = () => undefined,
): DiscordPresenceSettingsStore {
  let cache: DiscordPresenceSettings | null = null

  return {
    current: () => cache ?? DISCORD_PRESENCE_DEFAULTS,
    async load() {
      if (cache) return cache
      const raw = await readFile(file, 'utf8').catch(() => null)
      let parsed: DiscordPresenceSettings | string = DISCORD_PRESENCE_DEFAULTS
      if (raw !== null) {
        try {
          parsed = parseDiscordPresenceSettings(JSON.parse(raw))
        } catch {
          parsed = 'not JSON'
        }
      }
      if (typeof parsed === 'string') log(`ignoring discord presence settings: ${parsed}`)
      cache = typeof parsed === 'string' ? DISCORD_PRESENCE_DEFAULTS : parsed
      return cache
    },
    async save(settings) {
      const parsed = parseDiscordPresenceSettings(settings)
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
