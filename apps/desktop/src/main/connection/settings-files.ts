import { existsSync, renameSync } from 'node:fs'
import { join } from 'node:path'

export const DEVICE_FILE = 'device.json'
export const CONNECTION_FILE = 'connection.json'

/** Previous names. Read once so an upgraded app keeps pairing and Cloudflare Access. */
const LEGACY_DEVICE_FILE = 'gateway-device.json'
const LEGACY_CONNECTION_FILE = 'gateway-connection.json'

export const LEGACY_SETTINGS_FILES = [LEGACY_DEVICE_FILE, LEGACY_CONNECTION_FILE] as const

export function migrateSettingsFileNames(dir: string): void {
  moveIfAbsent(dir, LEGACY_DEVICE_FILE, DEVICE_FILE)
  moveIfAbsent(dir, LEGACY_CONNECTION_FILE, CONNECTION_FILE)
}

function moveIfAbsent(dir: string, fromName: string, toName: string): void {
  const from = join(dir, fromName)
  const to = join(dir, toName)
  if (!existsSync(from) || existsSync(to)) return
  renameSync(from, to)
}
