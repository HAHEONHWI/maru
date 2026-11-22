import { cpSync, existsSync } from 'node:fs'
import { join } from 'node:path'

export const APP_NAME = 'Maru'

const LEGACY_DIRS = [
  ['@chaeyn', 'maru-desktop'],
  ['@maru', 'desktop'],
]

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
