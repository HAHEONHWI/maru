import type { NoteRecord } from '@chaeyn/maru-protocol'

export type NoteCreateInput = {
  readonly id: string
  readonly kind: NoteRecord['kind']
  readonly parent: string | null
  readonly position: string
  readonly key: string
  readonly title?: string
  readonly body?: string
}

export type NoteMoveInput = {
  readonly id: string
  readonly parent: string | null
  readonly position: string
  readonly key: string
}

export type NoteIdInput = {
  readonly id: string
  readonly key: string
}

export type NoteMutation = { ok: true; note: NoteRecord } | { ok: false; message: string }

/**
 * Desktop notes cache (spec 0040 §3.2, §3.3, §3.6, §3.7).
 * `apply` is the IPC test hook: an edit passed here is on disk before the call returns.
 */
export const NOTES_CHANNELS = {
  state: 'notes:state',
  apply: 'notes:apply',
  save: 'notes:save',
  index: 'notes:index',
  open: 'notes:open',
  close: 'notes:close',
  create: 'notes:create',
  move: 'notes:move',
  trash: 'notes:trash',
  restore: 'notes:restore',
  stageMedia: 'notes:stage-media',
  quarantine: 'notes:quarantine',
  quarantineState: 'notes:quarantine-state',
  update: 'notes:update',
  saveChanged: 'notes:save-changed',
  indexChanged: 'notes:index-changed',
} as const

/** How far the newest edit of one note has reached. The header shows this level. */
export type NoteSaveLevel = 'device' | 'server' | 'backed-up'

export type NotesBackup = {
  readonly at: string | null
  readonly notesSeq: number
}

export type NoteSave = {
  readonly id: string
  readonly level: NoteSaveLevel
  readonly pending: number
  readonly offline: boolean
}

export type NotesSnapshot = {
  readonly dataId: string | null
  readonly offline: boolean
  readonly eventSeq: number
  readonly backup: NotesBackup
  readonly notes: readonly NoteRecord[]
  readonly saves: readonly NoteSave[]
}

/** A pending log the server refused, or one left behind by a different install. */
export type QuarantinedNote = {
  readonly dataId: string
  readonly id: string
  readonly reason: string
}

export interface NotesApi {
  /** Full Yjs state (state file plus pending), or null when this device has none yet. */
  state(id: string): Promise<Uint8Array | null>
  /** Append one local update. Resolves after the pending log is on disk. */
  apply(id: string, update: Uint8Array): Promise<NoteSave>
  save(id: string): Promise<NoteSave>
  index(): Promise<NotesSnapshot>
  open(id: string): Promise<void>
  close(id: string): Promise<void>
  create(input: NoteCreateInput): Promise<NoteMutation>
  move(input: NoteMoveInput): Promise<NoteMutation>
  trash(input: NoteIdInput): Promise<NoteMutation>
  restore(input: NoteIdInput): Promise<NoteMutation>
  /** Hash the bytes, store them under media-pending, and return the sha256 id. */
  stageMedia(name: string, type: string, bytes: Uint8Array): Promise<string>
  quarantine(): Promise<QuarantinedNote[]>
  /** State plus pending for a quarantined note, for a later Markdown export. */
  quarantineState(dataId: string, id: string): Promise<Uint8Array | null>
  onUpdate(listener: (id: string, update: Uint8Array) => void): () => void
  onSave(listener: (save: NoteSave) => void): () => void
  onIndex(listener: (snapshot: NotesSnapshot) => void): () => void
}

const EMPTY_BACKUP: NotesBackup = { at: null, notesSeq: 0 }

/**
 * The furthest level that is true. Pending edits stay "on this device" until the server
 * acknowledges them, and a backup counts only when one has succeeded.
 */
export function noteSaveLevel(input: {
  readonly pending: number
  readonly updateSeq: number
  readonly backup: NotesBackup
}): NoteSaveLevel {
  if (input.pending > 0) return 'device'
  const backup = input.backup ?? EMPTY_BACKUP
  if (backup.at !== null && input.updateSeq <= backup.notesSeq) return 'backed-up'
  return 'server'
}
