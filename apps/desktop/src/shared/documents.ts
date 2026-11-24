import type { DocumentRecord } from '@chaeyn/maru-protocol'

export type DocumentCreateInput = {
  readonly id: string
  readonly kind: DocumentRecord['kind']
  readonly parent: string | null
  readonly position: string
  readonly key: string
  readonly title?: string
  readonly body?: string
}

export type DocumentMoveInput = {
  readonly id: string
  readonly parent: string | null
  readonly position: string
  readonly key: string
}

export type DocumentIdInput = {
  readonly id: string
  readonly key: string
}

export type DocumentMutation =
  { ok: true; document: DocumentRecord } | { ok: false; message: string }

/**
 * Desktop documents cache (spec 0040 §3.2, §3.3, §3.6, §3.7).
 * `apply` is the IPC test hook: an edit passed here is on disk before the call returns.
 */
export const DOCUMENTS_CHANNELS = {
  state: 'documents:state',
  apply: 'documents:apply',
  save: 'documents:save',
  index: 'documents:index',
  open: 'documents:open',
  close: 'documents:close',
  create: 'documents:create',
  move: 'documents:move',
  trash: 'documents:trash',
  restore: 'documents:restore',
  stageMedia: 'documents:stage-media',
  quarantine: 'documents:quarantine',
  quarantineState: 'documents:quarantine-state',
  update: 'documents:update',
  saveChanged: 'documents:save-changed',
  indexChanged: 'documents:index-changed',
} as const

/** How far the newest edit of one document has reached. The header shows this level. */
export type DocumentSaveLevel = 'device' | 'server' | 'backed-up'

export type DocumentsBackup = {
  readonly at: string | null
  readonly documentSeq: number
}

export type DocumentSave = {
  readonly id: string
  readonly level: DocumentSaveLevel
  readonly pending: number
  readonly offline: boolean
}

export type DocumentsSnapshot = {
  readonly dataId: string | null
  readonly offline: boolean
  readonly eventSeq: number
  readonly backup: DocumentsBackup
  readonly documents: readonly DocumentRecord[]
  readonly saves: readonly DocumentSave[]
}

/** A pending log the server refused, or one left behind by a different install. */
export type QuarantinedDocument = {
  readonly dataId: string
  readonly id: string
  readonly reason: string
}

export interface DocumentsApi {
  /** Full Yjs state (state file plus pending), or null when this device has none yet. */
  state(id: string): Promise<Uint8Array | null>
  /** Append one local update. Resolves after the pending log is on disk. */
  apply(id: string, update: Uint8Array): Promise<DocumentSave>
  save(id: string): Promise<DocumentSave>
  index(): Promise<DocumentsSnapshot>
  open(id: string): Promise<void>
  close(id: string): Promise<void>
  create(input: DocumentCreateInput): Promise<DocumentMutation>
  move(input: DocumentMoveInput): Promise<DocumentMutation>
  trash(input: DocumentIdInput): Promise<DocumentMutation>
  restore(input: DocumentIdInput): Promise<DocumentMutation>
  /** Hash the bytes, store them under media-pending, and return the sha256 id. */
  stageMedia(name: string, type: string, bytes: Uint8Array): Promise<string>
  quarantine(): Promise<QuarantinedDocument[]>
  /** State plus pending for a quarantined document, for a later Markdown export. */
  quarantineState(dataId: string, id: string): Promise<Uint8Array | null>
  onUpdate(listener: (id: string, update: Uint8Array) => void): () => void
  onSave(listener: (save: DocumentSave) => void): () => void
  onIndex(listener: (snapshot: DocumentsSnapshot) => void): () => void
}

const EMPTY_BACKUP: DocumentsBackup = { at: null, documentSeq: 0 }

/**
 * The furthest level that is true. Pending edits stay "on this device" until the server
 * acknowledges them, and a backup counts only when one has succeeded.
 */
export function documentSaveLevel(input: {
  readonly pending: number
  readonly updateSeq: number
  readonly backup: DocumentsBackup
}): DocumentSaveLevel {
  if (input.pending > 0) return 'device'
  const backup = input.backup ?? EMPTY_BACKUP
  if (backup.at !== null && input.updateSeq <= backup.documentSeq) return 'backed-up'
  return 'server'
}
