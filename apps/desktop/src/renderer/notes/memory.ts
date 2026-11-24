import type { NoteRecord } from '@chaeyn/maru-protocol'
import * as Y from 'yjs'
import type {
  NoteIdInput,
  NoteMutation,
  NoteSave,
  NotesApi,
  NotesSnapshot,
  QuarantinedNote,
} from '../../shared/notes'
import { firstLine, leavesCollection, makesCycle } from '../../shared/note-tree'
import { clearLiveTitles } from './catalog'

export type SeedNote = {
  readonly id: string
  readonly title: string
  readonly parent?: string | null
  readonly body?: string
  readonly props?: Record<string, string>
  readonly schema?: NoteRecord['schema']
  readonly kind?: NoteRecord['kind']
  readonly trashed?: boolean
  readonly position?: string
}

export type NotesMemory = NotesApi & {
  reset(): void
  seed(notes: readonly SeedNote[]): void
}

type Row = {
  record: NoteRecord
  doc: Y.Doc
}

const REFUSAL = 'a note cannot move into its own subtree'
const LEAVES = 'a row cannot leave its collection'

export function createNotesMemory(): NotesMemory {
  const rows = new Map<string, Row>()
  const keys = new Map<string, string>()
  let eventSeq = 0
  const updateListeners = new Set<(id: string, update: Uint8Array) => void>()
  const saveListeners = new Set<(save: NoteSave) => void>()
  const indexListeners = new Set<(snapshot: NotesSnapshot) => void>()

  function now(): string {
    return new Date().toISOString()
  }

  function records(): NoteRecord[] {
    return [...rows.values()].map((row) => row.record)
  }

  function snapshot(): NotesSnapshot {
    return {
      dataId: 'memory',
      offline: false,
      eventSeq,
      backup: { at: null, notesSeq: 0 },
      notes: records(),
      saves: [],
    }
  }

  function emitIndex(): void {
    eventSeq += 1
    const next = snapshot()
    for (const listener of indexListeners) listener(next)
  }

  function saveOf(id: string): NoteSave {
    return { id, level: 'device', pending: 0, offline: false }
  }

  function missing(id: string): NoteMutation {
    return { ok: false, message: `no note ${id}` }
  }

  function rememberKey(key: string): NoteRecord | null {
    const existingId = keys.get(key)
    return existingId ? (rows.get(existingId)?.record ?? null) : null
  }

  function writeDoc(
    doc: Y.Doc,
    title: string,
    body: string,
    props: Record<string, string> | null,
  ): void {
    doc.transact(() => {
      if (title) doc.getText('title').insert(0, title)
      if (body) doc.getText('body').insert(0, body)
      if (props) {
        const map = doc.getMap('props')
        for (const [key, value] of Object.entries(props)) map.set(key, value)
      }
    })
  }

  function put(record: NoteRecord, doc: Y.Doc): NoteRecord {
    rows.set(record.id, { record, doc })
    emitIndex()
    return record
  }

  function subtree(id: string, seen = new Set<string>()): string[] {
    if (seen.has(id)) return []
    seen.add(id)
    const ids = [id]
    for (const [other, row] of rows) {
      if (row.record.parent === id) ids.push(...subtree(other, seen))
    }
    return ids
  }

  const api: NotesMemory = {
    async state(id) {
      const row = rows.get(id)
      return row ? Y.encodeStateAsUpdate(row.doc) : null
    },
    async apply(id, update) {
      const row = rows.get(id)
      if (!row) return saveOf(id)
      if (update.byteLength > 0) Y.applyUpdate(row.doc, update)
      const title = firstLine(row.doc.getText('title').toString())
      row.record = { ...row.record, title, updated: now(), updateSeq: row.record.updateSeq + 1 }
      emitIndex()
      const save = saveOf(id)
      for (const listener of saveListeners) listener(save)
      return save
    },
    async save(id) {
      return saveOf(id)
    },
    async index() {
      return snapshot()
    },
    async open() {
      return undefined
    },
    async close() {
      return undefined
    },
    async create(input) {
      const previous = rememberKey(input.key)
      if (previous) return { ok: true, note: previous }
      if (input.parent !== null && !rows.has(input.parent)) return missing(input.parent)
      const doc = new Y.Doc()
      writeDoc(doc, input.title ?? '', input.body ?? '', null)
      const record: NoteRecord = {
        id: input.id,
        kind: input.kind,
        parent: input.parent,
        position: input.position,
        title: firstLine(input.title ?? ''),
        props: null,
        schema: null,
        views: null,
        updateSeq: 0,
        updated: now(),
        trashedAt: null,
      }
      keys.set(input.key, input.id)
      return { ok: true, note: put(record, doc) }
    },
    async move(input) {
      const previous = rememberKey(input.key)
      if (previous) return { ok: true, note: previous }
      const row = rows.get(input.id)
      if (!row) return missing(input.id)
      if (input.parent !== null && !rows.has(input.parent)) return missing(input.parent)
      const current = records()
      if (makesCycle(current, input.id, input.parent)) return { ok: false, message: REFUSAL }
      if (leavesCollection(current, input.id, input.parent)) return { ok: false, message: LEAVES }
      row.record = { ...row.record, parent: input.parent, position: input.position, updated: now() }
      keys.set(input.key, input.id)
      emitIndex()
      return { ok: true, note: row.record }
    },
    async trash(input) {
      return mark(input, true)
    },
    async restore(input) {
      return mark(input, false)
    },
    async stageMedia() {
      return 'media-memory'
    },
    async quarantine() {
      return [] as QuarantinedNote[]
    },
    async quarantineState() {
      return null
    },
    onUpdate(listener) {
      updateListeners.add(listener)
      return () => updateListeners.delete(listener)
    },
    onSave(listener) {
      saveListeners.add(listener)
      return () => saveListeners.delete(listener)
    },
    onIndex(listener) {
      indexListeners.add(listener)
      return () => indexListeners.delete(listener)
    },
    reset() {
      for (const row of rows.values()) row.doc.destroy()
      rows.clear()
      keys.clear()
      eventSeq = 0
      clearLiveTitles()
      emitIndex()
    },
    seed(notes) {
      for (const note of notes) {
        const doc = new Y.Doc()
        writeDoc(doc, note.title, note.body ?? '', note.props ?? null)
        const record: NoteRecord = {
          id: note.id,
          kind: note.kind ?? 'page',
          parent: note.parent ?? null,
          position: note.position ?? 'a0',
          title: firstLine(note.title),
          props: note.props ?? null,
          schema: note.schema ?? null,
          views: null,
          updateSeq: 0,
          updated: now(),
          trashedAt: note.trashed ? now() : null,
        }
        rows.set(note.id, { record, doc })
      }
      emitIndex()
    },
  }

  function mark(input: NoteIdInput, trashing: boolean): NoteMutation {
    const previous = rememberKey(input.key)
    if (previous) return { ok: true, note: previous }
    if (!rows.has(input.id)) return missing(input.id)
    const at = now()
    let root: NoteRecord | null = null
    for (const id of subtree(input.id)) {
      const row = rows.get(id)
      if (!row) continue
      const already = row.record.trashedAt !== null
      if (trashing ? already : !already) {
        if (id === input.id) root = row.record
        continue
      }
      row.record = { ...row.record, trashedAt: trashing ? at : null, updated: at }
      if (id === input.id) root = row.record
    }
    const note = rows.get(input.id)
    if (!note || root === null) return missing(input.id)
    keys.set(input.key, input.id)
    emitIndex()
    return { ok: true, note: root }
  }

  return api
}

export const notesMemory = createNotesMemory()
