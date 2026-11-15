import { cpSync, existsSync } from 'node:fs'
import { join } from 'node:path'

/** The name users see in menus, notifications, the Keychain, and the data folder. */
export const APP_NAME = 'Maru'

/** Folders older builds used, named after the npm package. Newest first. */
const LEGACY_DIRS = [
  ['@chaeyn', 'maru-desktop'],
  ['@maru', 'desktop'],
]

/** Maru's own files. Chromium's caches are left behind and rebuilt. */
const MARU_ENTRIES = [
  'gateway-device.json',
  'gateway-connection.json',
  'runs-settings.json',
  'approvals-audit.jsonl',
  'audit',
  'logs',
]

export function userDataDir(appData: string): string {
  return join(appData, APP_NAME)
}

export type Migration = { from: string | null; copied: string[] }

/**
 * Copies Maru's files from the newest old folder that has any, once: it does nothing when the new
 * folder already holds one of them. Old folders are never changed or deleted.
 */
export function migrateUserData(appData: string, target: string): Migration {
  if (MARU_ENTRIES.some((entry) => existsSync(join(target, entry))))
    return { from: null, copied: [] }
  for (const parts of LEGACY_DIRS) {
    const from = join(appData, ...parts)
    const present = MARU_ENTRIES.filter((entry) => existsSync(join(from, entry)))
    if (present.length === 0) continue
    for (const entry of present) {
      cpSync(join(from, entry), join(target, entry), {
        recursive: true,
        force: false,
        errorOnExist: false,
        preserveTimestamps: true,
      })
    }
    return { from, copied: present }
  }
  return { from: null, copied: [] }
}
