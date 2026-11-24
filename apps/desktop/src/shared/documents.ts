import type { DocumentRecord } from '@chaeyn/maru-protocol'
import type { DocumentBacklinkAnswer, DocumentSearchHit } from './document-links'

export type DocumentCreateInput = {
  readonly id: string
  readonly kind: DocumentRecord['kind']
  readonly parent: string | null
  readonly position: string
  readonly key: string
  readonly title?: string
  readonly body?: string
  readonly props?: Record<string, unknown>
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
  search: 'documents:search',
  backlinks: 'documents:backlinks',
  readPendingMedia: 'documents:read-pending-media',
  quarantine: 'documents:quarantine',
  quarantineState: 'documents:quarantine-state',
  revisions: 'documents:revisions',
  revert: 'documents:revert',
  exportMarkdown: 'documents:export-markdown',
  update: 'documents:update',
  saveChanged: 'documents:save-changed',
  indexChanged: 'documents:index-changed',
} as const

/** How far the newest edit of one document has reached. The header shows this level. */
export type DocumentSaveLevel = 'device' | 'server' | 'backed-up'

export type DocumentsBackup = {
  readonly at: string | null
  readonly documentSeq: number
  /** A copy on the data disk does not count as backed up (spec 0040 §4.1). */
  readonly sameDisk?: boolean
}

export type DocumentSave = {
  readonly id: string
  readonly level: DocumentSaveLevel
  readonly pending: number
  readonly offline: boolean
  /** Set when this device still holds edits of a document trashed somewhere else. */
  readonly trashedOn?: string | null
}

/** One stored agent, bot, or import write. Newest first from `document.revisions`. */
export type DocumentRevision = {
  readonly id: string
  readonly author: string
  readonly created: string
  readonly body: string
  readonly props: unknown
}

export type DocumentRevertInput = {
  readonly id: string
  readonly revision: string
  readonly key: string
}

export type DocumentRevertResult = { ok: true } | { ok: false; message: string }

export type DocumentSearchAnswer =
  | { readonly offline: false; readonly documents: readonly DocumentSearchHit[] }
  | { readonly offline: true }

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
  /** `document.search` while online. `{ offline: true }` when the server cannot answer. */
  search(query: string): Promise<DocumentSearchAnswer>
  /** Server links when online, plus unresolved mentions from cached bodies. */
  backlinks(id: string): Promise<DocumentBacklinkAnswer>
  /** Pending media bytes for a preview before upload, or null. */
  readPendingMedia(id: string): Promise<{ bytes: Uint8Array; type: string } | null>
  quarantine(): Promise<QuarantinedDocument[]>
  /** State plus pending for a quarantined document, for a later Markdown export. */
  quarantineState(dataId: string, id: string): Promise<Uint8Array | null>
  revisions(id: string): Promise<DocumentRevision[]>
  /** `document.revert`. Later typing outside the agent's write is kept. */
  revert(input: DocumentRevertInput): Promise<DocumentRevertResult>
  /** Write a Markdown export. Resolves false when the person cancels the save dialog. */
  exportMarkdown(name: string, markdown: string): Promise<boolean>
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
  /** Seq of the newest push this device saw acknowledged. Higher than a stale row seq. */
  readonly ackedSeq?: number
  readonly backup: DocumentsBackup
}): DocumentSaveLevel {
  if (input.pending > 0) return 'device'
  const backup = input.backup ?? EMPTY_BACKUP
  const seq = Math.max(input.updateSeq, input.ackedSeq ?? 0)
  if (backup.at !== null && backup.sameDisk !== true && seq <= backup.documentSeq)
    return 'backed-up'
  return 'server'
}
