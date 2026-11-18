import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

export interface SetupPrefs {
  /** When set, first-launch Setup check stays closed until required tools change. */
  readonly dismissedAt: number | null
}

const DEFAULTS: SetupPrefs = { dismissedAt: null }

export interface SetupPrefsStore {
  load(): SetupPrefs
  save(prefs: SetupPrefs): SetupPrefs
}

export function createSetupPrefsStore(file: string): SetupPrefsStore {
  return {
    load() {
      try {
        const raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<SetupPrefs>
        return {
          dismissedAt:
            typeof raw.dismissedAt === 'number' && Number.isFinite(raw.dismissedAt)
              ? raw.dismissedAt
              : null,
        }
      } catch {
        return { ...DEFAULTS }
      }
    },
    save(prefs) {
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, `${JSON.stringify(prefs, null, 2)}\n`, 'utf8')
      return prefs
    },
  }
}
