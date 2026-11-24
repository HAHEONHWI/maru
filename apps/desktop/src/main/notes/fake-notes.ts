import type { ErrorCode, EventFrame, NoteRecord, RequestFrame } from '@chaeyn/maru-protocol'
import type { WebSocket } from 'ws'
import * as Y from 'yjs'
import { decodeBase64Url, encodeBase64Url } from './bytes'

const PUSH_LIMIT = 1_048_576
const SYNC_LIMIT = 4_000_000

type Stored = {
  record: NoteRecord
  doc: Y.Doc
}

export type FakeNotesHost = {
  now(): string
  /** The newest stored event seq. The next `store` uses one more. */
  eventSeq(): number
  /** Stores a frame and returns the seq it was given. */
  store(frame: EventFrame): number
  deliver(socket: WebSocket, frame: EventFrame): void
  device(): string
  socket: WebSocket | null
}

/** The note methods a desktop test server has to answer. */
export class FakeNotes {
  dataId = 'data-1'
  backup: { at: string | null; notesSeq: number } = { at: null, notesSeq: 0 }
  readonly #notes = new Map<string, Stored>()
  readonly #open = new Map<string, Set<WebSocket>>()
  readonly #pushKeys = new Map<string, number>()
  readonly #createKeys = new Map<string, string>()
  readonly #moveKeys = new Map<string, string>()
  readonly #trashKeys = new Map<string, string>()
  readonly #restoreKeys = new Map<string, string>()

  drop(socket: WebSocket): void {
    for (const open of this.#open.values()) open.delete(socket)
  }

  answer(request: RequestFrame, host: FakeNotesHost): object | null {
    switch (request.method) {
      case 'note.list':
        return ok({
          notes: [...this.#notes.values()].map((note) => note.record),
          eventSeq: host.eventSeq(),
          dataId: this.dataId,
          backup: this.backup,
        })
      case 'note.create':
        return this.#create(request.params, host)
      case 'note.sync':
        return this.#sync(request.params)
      case 'note.push':
        return this.#push(request.params, host)
      case 'note.open':
        return this.#openNote(request.params.id, host)
      case 'note.close':
        return this.#closeNote(request.params.id, host)
      case 'note.move':
        return this.#move(request.params, host)
      case 'note.trash':
        return this.#trash(request.params, host)
      case 'note.restore':
        return this.#restore(request.params, host)
      default:
        return null
    }
  }

  #create(
    params: Extract<RequestFrame, { method: 'note.create' }>['params'],
    host: FakeNotesHost,
  ): object {
    const existingId = this.#createKeys.get(params.key)
    const existing = existingId ? this.#notes.get(existingId) : undefined
    if (existing) return ok(existing.record)
    const doc = new Y.Doc({ gc: true })
    doc.transact(() => {
      if (params.title) doc.getText('title').insert(0, params.title)
      if (params.body) doc.getText('body').insert(0, params.body)
    })
    const record: NoteRecord = {
      id: params.id,
      kind: params.kind,
      parent: params.parent,
      position: params.position,
      title: firstLine(params.title ?? ''),
      props: params.props ?? null,
      schema: params.schema ?? null,
      views: null,
      updateSeq: 0,
      updated: host.now(),
      trashedAt: null,
    }
    this.#notes.set(params.id, { record, doc })
    this.#createKeys.set(params.key, params.id)
    host.store({ event: 'note', seq: 0, data: { change: 'upsert', note: record } })
    return ok(record)
  }

  #sync(params: Extract<RequestFrame, { method: 'note.sync' }>['params']): object {
    const notes: { id: string; update: string; stateVector: string }[] = []
    for (const item of params.notes) {
      const note = this.#notes.get(item.id)
      if (!note) return fail('not_found', `no note ${item.id}`)
      let vector: Uint8Array
      try {
        vector = decodeBase64Url(item.stateVector)
      } catch {
        return fail('invalid_params', 'stateVector is not a Yjs state vector')
      }
      let update: Uint8Array
      try {
        update =
          vector.byteLength === 0
            ? Y.encodeStateAsUpdate(note.doc)
            : Y.encodeStateAsUpdate(note.doc, vector)
      } catch {
        return fail('invalid_params', 'stateVector is not a Yjs state vector')
      }
      const entry = {
        id: item.id,
        update: encodeBase64Url(update),
        stateVector: encodeBase64Url(Y.encodeStateVector(note.doc)),
      }
      if (
        notes.length > 0 &&
        Buffer.byteLength(JSON.stringify({ notes: [...notes, entry] })) > SYNC_LIMIT
      ) {
        break
      }
      notes.push(entry)
    }
    return ok({ notes })
  }

  #push(
    params: Extract<RequestFrame, { method: 'note.push' }>['params'],
    host: FakeNotesHost,
  ): object {
    const remembered = this.#pushKeys.get(params.key)
    if (remembered !== undefined) return ok({ seq: remembered })
    const note = this.#notes.get(params.id)
    if (!note) return fail('not_found', `no note ${params.id}`)
    let bytes: Uint8Array
    try {
      bytes = decodeBase64Url(params.update)
    } catch {
      return fail('invalid_params', 'update is not a Yjs document update')
    }
    if (bytes.byteLength === 0) return fail('invalid_params', 'update is empty')
    if (bytes.byteLength > PUSH_LIMIT) return fail('invalid_params', 'a push is at most 1 MB')
    const trial = new Y.Doc({ gc: true })
    Y.applyUpdate(trial, Y.encodeStateAsUpdate(note.doc))
    try {
      Y.applyUpdate(trial, bytes)
    } catch {
      trial.destroy()
      return fail('invalid_params', 'update is not a Yjs document update')
    }
    trial.destroy()
    Y.applyUpdate(note.doc, bytes)
    const seq = host.eventSeq() + 1
    const record: NoteRecord = {
      ...note.record,
      title: firstLine(note.doc.getText('title').toString()) || note.record.title,
      updateSeq: seq,
      updated: host.now(),
    }
    note.record = record
    const stored = host.store({ event: 'note', seq: 0, data: { change: 'upsert', note: record } })
    this.#pushKeys.set(params.key, stored)
    this.#publish(params.id, bytes, host, stored)
    return ok({ seq: stored })
  }

  #publish(id: string, bytes: Uint8Array, host: FakeNotesHost, seq: number): void {
    const frame: EventFrame = {
      event: 'note.update',
      seq,
      data: { id, update: encodeBase64Url(bytes), origin: host.device() },
    }
    const sockets = this.#open.get(id)
    if (!sockets) return
    for (const socket of sockets) {
      if (socket === host.socket) continue
      host.deliver(socket, frame)
    }
  }

  #move(
    params: Extract<RequestFrame, { method: 'note.move' }>['params'],
    host: FakeNotesHost,
  ): object {
    const remembered = this.#moveKeys.get(params.key)
    const previous = remembered ? this.#notes.get(remembered) : undefined
    if (previous) return ok(previous.record)
    const note = this.#notes.get(params.id)
    if (!note) return fail('not_found', `no note ${params.id}`)
    if (params.parent !== null && !this.#notes.has(params.parent)) {
      return fail('not_found', `no note ${params.parent}`)
    }
    if (makesCycle(this.#notes, params.id, params.parent)) {
      return fail('conflict', 'a note cannot move into its own subtree')
    }
    if (leavesCollection(this.#notes, note.record, params.parent)) {
      return fail('conflict', 'a row cannot leave its collection')
    }
    const record: NoteRecord = {
      ...note.record,
      parent: params.parent,
      position: params.position,
      updated: host.now(),
    }
    note.record = record
    this.#moveKeys.set(params.key, params.id)
    host.store({ event: 'note', seq: 0, data: { change: 'upsert', note: record } })
    return ok(record)
  }

  #trash(
    params: Extract<RequestFrame, { method: 'note.trash' }>['params'],
    host: FakeNotesHost,
  ): object {
    return this.#mark(params.id, params.key, this.#trashKeys, host.now(), host, true)
  }

  #restore(
    params: Extract<RequestFrame, { method: 'note.restore' }>['params'],
    host: FakeNotesHost,
  ): object {
    return this.#mark(params.id, params.key, this.#restoreKeys, null, host, false)
  }

  #mark(
    id: string,
    key: string,
    keys: Map<string, string>,
    trashedAt: string | null,
    host: FakeNotesHost,
    trashing: boolean,
  ): object {
    const remembered = keys.get(key)
    const previous = remembered ? this.#notes.get(remembered) : undefined
    if (previous) return ok(previous.record)
    if (!this.#notes.has(id)) return fail('not_found', `no note ${id}`)
    const at = host.now()
    let root: NoteRecord | null = null
    for (const noteId of subtreeIds(this.#notes, id)) {
      const stored = this.#notes.get(noteId)
      if (!stored) continue
      const already = stored.record.trashedAt !== null
      if (trashing ? already : !already) {
        if (noteId === id) root = stored.record
        continue
      }
      const record: NoteRecord = { ...stored.record, trashedAt, updated: at }
      stored.record = record
      host.store({ event: 'note', seq: 0, data: { change: 'upsert', note: record } })
      if (noteId === id) root = record
    }
    const note = this.#notes.get(id)
    if (!note || root === null) return fail('not_found', `no note ${id}`)
    keys.set(key, id)
    return ok(root)
  }

  #openNote(id: string, host: FakeNotesHost): object {
    if (!this.#notes.has(id)) return fail('not_found', `no note ${id}`)
    const socket = host.socket
    if (socket) {
      const open = this.#open.get(id) ?? new Set<WebSocket>()
      open.add(socket)
      this.#open.set(id, open)
    }
    return ok({})
  }

  #closeNote(id: string, host: FakeNotesHost): object {
    if (!this.#notes.has(id)) return fail('not_found', `no note ${id}`)
    const socket = host.socket
    if (socket) this.#open.get(id)?.delete(socket)
    return ok({})
  }
}

function ok(result: object): object {
  return { ok: true, result }
}

function fail(code: ErrorCode, message: string): object {
  return { ok: false, error: { code, message } }
}

function makesCycle(
  notes: ReadonlyMap<string, Stored>,
  id: string,
  parent: string | null,
): boolean {
  let cursor = parent
  const seen = new Set<string>()
  while (cursor !== null) {
    if (cursor === id) return true
    if (seen.has(cursor)) return false
    seen.add(cursor)
    const next = notes.get(cursor)
    if (!next) return false
    cursor = next.record.parent
  }
  return false
}

function leavesCollection(
  notes: ReadonlyMap<string, Stored>,
  record: NoteRecord,
  parent: string | null,
): boolean {
  if (record.parent === null || record.parent === parent) return false
  const current = notes.get(record.parent)
  return current !== undefined && current.record.kind === 'collection'
}

function subtreeIds(
  notes: ReadonlyMap<string, Stored>,
  id: string,
  seen = new Set<string>(),
): string[] {
  if (seen.has(id)) return []
  seen.add(id)
  const ids = [id]
  for (const [other, stored] of notes) {
    if (stored.record.parent === id) ids.push(...subtreeIds(notes, other, seen))
  }
  return ids
}

function firstLine(value: string): string {
  const split = /[\r\n]/.exec(value)
  return split === null ? value : value.slice(0, split.index)
}
