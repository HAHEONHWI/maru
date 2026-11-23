import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import {
  GET_STARTED_UNSEEN,
  normalizeGetStarted,
  type GetStartedPrefs,
} from '../../shared/get-started'

export interface SetupPrefs {
  readonly dismissedAt: number | null
  readonly getStarted: GetStartedPrefs
}

const DEFAULTS: SetupPrefs = { dismissedAt: null, getStarted: GET_STARTED_UNSEEN }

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
          getStarted: normalizeGetStarted(raw.getStarted),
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
