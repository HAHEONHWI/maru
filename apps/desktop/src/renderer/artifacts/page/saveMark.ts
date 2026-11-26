import type { DocumentSaveLevel } from '../../../shared/documents'

export type SaveMark = 'Saved' | 'Saving…' | 'Offline'

/** The quiet pane-header mark. Offline wins, then changes still on this device. */
export function saveMarkLabel(input: {
  offline: boolean
  pending: number
  level: DocumentSaveLevel
}): SaveMark {
  if (input.offline) return 'Offline'
  if (input.level === 'device' || input.pending > 0) return 'Saving…'
  return 'Saved'
}

export function saveMarkName(label: SaveMark): 'saved' | 'saving' | 'offline' {
  if (label === 'Offline') return 'offline'
  if (label === 'Saving…') return 'saving'
  return 'saved'
}
