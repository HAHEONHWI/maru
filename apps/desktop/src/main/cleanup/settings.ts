import { readFile, writeFile } from 'node:fs/promises'
import { CLEANUP_DEFAULTS, parseCleanupSettings, type CleanupSettings } from '../../shared/cleanup'

export interface CleanupSettingsStore {
  load(): Promise<CleanupSettings>
  save(settings: CleanupSettings): Promise<CleanupSettings>
}

export function createCleanupSettingsStore(file: string): CleanupSettingsStore {
  let cache: CleanupSettings | null = null

  async function read(): Promise<CleanupSettings> {
    if (cache) return cache
    try {
      const parsed = parseCleanupSettings(JSON.parse(await readFile(file, 'utf8')))
      cache = typeof parsed === 'string' ? { ...CLEANUP_DEFAULTS } : parsed
    } catch {
      cache = { ...CLEANUP_DEFAULTS }
    }
    return cache
  }

  return {
    load: read,
    async save(settings) {
      const parsed = parseCleanupSettings(settings)
      if (typeof parsed === 'string') throw new Error(parsed)
      await writeFile(file, `${JSON.stringify(parsed, null, 2)}\n`, { mode: 0o600 })
      cache = parsed
      return parsed
    },
  }
}
