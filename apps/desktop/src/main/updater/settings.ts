import { readFile, writeFile } from 'node:fs/promises'
import { parseUpdaterSettings, UPDATER_DEFAULTS, type UpdaterSettings } from '../../shared/updater'

export interface UpdaterSettingsStore {
  load(): Promise<UpdaterSettings>
  save(settings: UpdaterSettings): Promise<UpdaterSettings>
}

export function createUpdaterSettingsStore(file: string): UpdaterSettingsStore {
  let cache: UpdaterSettings | null = null

  async function read(): Promise<UpdaterSettings> {
    if (cache) return cache
    try {
      const parsed = parseUpdaterSettings(JSON.parse(await readFile(file, 'utf8')))
      cache = typeof parsed === 'string' ? { ...UPDATER_DEFAULTS } : parsed
    } catch {
      cache = { ...UPDATER_DEFAULTS }
    }
    return cache
  }

  return {
    load: read,
    async save(settings) {
      const parsed = parseUpdaterSettings(settings)
      if (typeof parsed === 'string') throw new Error(parsed)
      await writeFile(file, `${JSON.stringify(parsed, null, 2)}\n`, { mode: 0o600 })
      cache = parsed
      return parsed
    },
  }
}
