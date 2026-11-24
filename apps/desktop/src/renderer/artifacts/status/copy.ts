import { formatStamp } from '../../assistant/timeline'
import type { DocumentSaveLevel, DocumentsBackup } from '../../../shared/documents'

export const BACKUP_STALE_MS = 48 * 60 * 60 * 1000
export const REVISION_MS = 30 * 24 * 60 * 60 * 1000

const SAME_DISK = 'Backups are on the same disk as the data'

/** "this Mac" on macOS. Other desktops say "this computer". */
export function savePlaceName(platform: string): string {
  return platform === 'darwin' ? 'this Mac' : 'this computer'
}

export type HeaderInput = {
  readonly place: string
  readonly pending: number
  readonly offline: boolean
  readonly level: DocumentSaveLevel
  readonly backup: DocumentsBackup
  readonly now: number
}

export type HeaderCopy = {
  readonly state: string
  readonly lines: readonly string[]
}

/** The document header. A weaker state is shown only while it is still the truth. */
export function documentHeader(input: HeaderInput): HeaderCopy {
  const lines: string[] = []
  if (input.offline) lines.push(`Offline, ${String(input.pending)} changes waiting`)
  if (input.backup.sameDisk === true) lines.push(SAME_DISK)
  if (input.backup.at !== null && backupAge(input.backup.at, input.now) > BACKUP_STALE_MS) {
    lines.push(`Not backed up since ${formatWhen(input.backup.at, input.now)}`)
  }
  return { state: stateLabel(input), lines }
}

export function stateLabel(input: HeaderInput): string {
  if (input.level === 'device') return `Saved on ${input.place}`
  if (input.level === 'backed-up' && input.backup.at !== null) {
    return `Backed up ${formatWhen(input.backup.at, input.now)}`
  }
  return 'Saved on server'
}

export function revisionIsCurrent(created: string, now: number): boolean {
  const at = Date.parse(created)
  if (Number.isNaN(at)) return false
  return now - at >= 0 && now - at < REVISION_MS
}

export function formatWhen(at: string, now: number): string {
  const parsed = Date.parse(at)
  if (Number.isNaN(parsed)) return at
  return formatStamp(parsed, now)
}

function backupAge(at: string, now: number): number {
  const parsed = Date.parse(at)
  if (Number.isNaN(parsed)) return 0
  return now - parsed
}
