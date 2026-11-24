import { randomUUID } from 'node:crypto'
import type { EventFrame, MethodName, Params, Result } from '@chaeyn/maru-protocol'
import * as Y from 'yjs'
import type {
  NoteCreateInput,
  NoteIdInput,
  NoteMoveInput,
  NoteMutation,
  NoteSave,
  NotesSnapshot,
  QuarantinedNote,
} from '../../shared/notes'
import { decodeBase64Url, encodeBase64Url, isCacheId } from './bytes'
import { createNotesCache, type NotesCache } from './cache'

const PUSH_LIMIT = 1_048_576
const SYNC_BATCH = 100
const SYNC_PASSES = 5

export type NotesCaller = <M extends MethodName>(method: M, params: Params<M>) => Promise<Result<M>>

export type NotesUpload = (file: {
  name: string
  mimeType: string
  data: Uint8Array
}) => Promise<void>

export type NotesSyncOptions = {
  root: string
  call: NotesCaller
  upload?: NotesUpload
  pushDelayMs?: number
  mediaLimitBytes?: number
  now?: () => string
}

type Flight = {
  key: string
  bytes: Uint8Array
  count: number
  folderGen: number
}

export type NotesSync = {
  online(hint?: string): void
  offline(): void
  event(frame: EventFrame): void
  apply(id: string, update: Uint8Array): Promise<NoteSave>
  state(id: string): Promise<Uint8Array | null>
  save(id: string): NoteSave
  index(): NotesSnapshot
  open(id: string): Promise<void>
  close(id: string): Promise<void>
  create(input: NoteCreateInput): Promise<NoteMutation>
  move(input: NoteMoveInput): Promise<NoteMutation>
  trash(input: NoteIdInput): Promise<NoteMutation>
  restore(input: NoteIdInput): Promise<NoteMutation>
  stageMedia(name: string, type: string, bytes: Uint8Array): Promise<string>
  quarantine(): Promise<QuarantinedNote[]>
  quarantineState(dataId: string, id: string): Promise<Uint8Array | null>
  onUpdate(listener: (id: string, update: Uint8Array) => void): () => void
  onSave(listener: (save: NoteSave) => void): () => void
  onIndex(listener: (snapshot: NotesSnapshot) => void): () => void
  stop(): void
}

/** Keep a notes folder on disk and catch it up with the server after reconnect. */
export function createNotesSync(options: NotesSyncOptions): NotesSync {
  const cache: NotesCache = createNotesCache(options.root, {
    ...(options.mediaLimitBytes !== undefined ? { mediaLimitBytes: options.mediaLimitBytes } : {}),
    ...(options.now ? { now: options.now } : {}),
  })
  const pushDelayMs = options.pushDelayMs ?? 250
  const call = options.call
  let mode: 'online' | 'offline' = 'offline'
  let stopped = false
  let generation = 0
  let hintKey = ''
  let forceAll = false
  let tail: Promise<void> = Promise.resolve()
  const inflight = new Map<string, Flight>()
  const serverSv = new Map<string, Uint8Array>()
  const timers = new Map<string, ReturnType<typeof setTimeout>>()
  const opened = new Set<string>()
  const updateListeners = new Set<(id: string, update: Uint8Array) => void>()
  const saveListeners = new Set<(save: NoteSave) => void>()
  const indexListeners = new Set<(snapshot: NotesSnapshot) => void>()

  function current(gen: number): boolean {
    return !stopped && mode === 'online' && gen === generation
  }

  function enqueue(job: () => Promise<void>): void {
    tail = tail.then(job).then(
      () => undefined,
      () => undefined,
    )
  }

  function afterQueue<T>(job: () => Promise<T>): Promise<T> {
    const result = tail.then(job, job)
    tail = result.then(
      () => undefined,
      () => undefined,
    )
    return result
  }

  function emitUpdate(id: string, update: Uint8Array): void {
    for (const listener of updateListeners) listener(id, update)
  }

  function emitSave(id: string): void {
    const save = cache.saveOf(id)
    for (const listener of saveListeners) listener(save)
  }

  function emitIndex(): void {
    const snapshot = cache.snapshot()
    for (const listener of indexListeners) listener(snapshot)
  }

  function clearTimer(id: string): void {
    const timer = timers.get(id)
    if (timer === undefined) return
    clearTimeout(timer)
    timers.delete(id)
  }

  function clearTimers(): void {
    for (const id of [...timers.keys()]) clearTimer(id)
  }

  function schedule(id: string): void {
    if (stopped || mode !== 'online') return
    clearTimer(id)
    const gen = generation
    timers.set(
      id,
      setTimeout(() => {
        timers.delete(id)
        if (!current(gen)) return
        enqueue(() => flush(id, gen))
      }, pushDelayMs),
    )
  }

  function subscribe<T>(set: Set<T>, listener: T): () => void {
    set.add(listener)
    return () => {
      set.delete(listener)
    }
  }

  function isStale(id: string): boolean {
    const note = cache.notes().find((row) => row.id === id)
    if (!note) return true
    return note.updateSeq > (cache.applied(id) ?? -1)
  }

  function collectIds(): string[] {
    const ids = new Set<string>()
    for (const note of cache.notes()) {
      if (note.updateSeq > (cache.applied(note.id) ?? -1)) ids.add(note.id)
    }
    for (const id of cache.pendingIds()) ids.add(id)
    return [...ids]
  }

  async function adoptHint(dataId: string | undefined): Promise<void> {
    if (dataId === undefined || dataId === '' || !isCacheId(dataId)) return
    if ((await cache.adopt(dataId)) === 'switched') {
      inflight.clear()
      serverSv.clear()
    }
  }

  async function catchUp(hint: string | undefined, gen: number): Promise<void> {
    if (!current(gen)) return
    await adoptHint(hint)
    if (!current(gen)) return
    const list = await call('note.list', {}).catch(() => null)
    if (list === null || !current(gen)) return
    if (list.dataId !== cache.dataId()) await adoptHint(list.dataId)
    if (!current(gen)) return
    const full = forceAll
    forceAll = false
    if (full) await cache.clearApplied()
    await cache.applyList({ notes: list.notes, eventSeq: list.eventSeq, backup: list.backup })
    if (full) await dropMissing(new Set(list.notes.map((note) => note.id)))
    await syncIds(collectIds(), gen)
    await uploadMedia(gen)
    for (const id of [...inflight.keys()]) {
      if (!current(gen)) return
      await sendInflight(id, gen)
    }
    for (const id of opened) {
      if (!current(gen)) return
      await call('note.open', { id }).then(
        () => undefined,
        () => undefined,
      )
    }
    emitIndex()
  }

  async function dropMissing(listed: ReadonlySet<string>): Promise<void> {
    for (const id of cache.localIds()) {
      if (listed.has(id)) continue
      if (cache.pendingCount(id) > 0) {
        await cache.quarantine(id, 'the server has no such note', true)
      } else {
        await cache.remove(id)
      }
    }
  }

  async function syncIds(ids: readonly string[], gen: number): Promise<void> {
    let todo = [...ids]
    for (let pass = 0; pass < SYNC_PASSES && todo.length > 0; pass += 1) {
      if (!current(gen)) return
      const next: string[] = []
      for (let index = 0; index < todo.length; index += SYNC_BATCH) {
        const batch = todo.slice(index, index + SYNC_BATCH)
        next.push(...(await syncBatch(batch, gen)))
      }
      todo = next
    }
  }

  async function syncBatch(ids: readonly string[], gen: number): Promise<string[]> {
    if (!current(gen) || ids.length === 0) return []
    const captured = ids.map((id) => ({
      id,
      target: cache.notes().find((note) => note.id === id)?.updateSeq ?? 0,
      pending: cache.pendingCount(id),
    }))
    const notes = []
    for (const item of captured) {
      notes.push({ id: item.id, stateVector: encodeBase64Url(await cache.stateVector(item.id)) })
    }
    if (!current(gen)) return []
    const result = await call('note.sync', { notes }).catch((error: unknown) => error)
    if (result instanceof Error || !isSyncResult(result)) {
      return refused(ids, refusalCode(result), gen)
    }
    if (!current(gen)) return []
    const got = new Set<string>()
    for (const row of result.notes) {
      got.add(row.id)
      const item = captured.find((entry) => entry.id === row.id)
      if (!item) continue
      await applyServer(row, item.target, item.pending, gen)
    }
    return ids.filter((id) => !got.has(id))
  }

  async function refused(
    ids: readonly string[],
    code: string | null,
    gen: number,
  ): Promise<string[]> {
    if (!current(gen)) return []
    if (code === 'not_found' && ids.length === 1) {
      const id = ids[0]
      if (id) await cache.quarantine(id, 'the server has no such note', true)
      emitIndex()
      return []
    }
    if (ids.length > 1) {
      const retry: string[] = []
      for (const id of ids) retry.push(...(await syncBatch([id], gen)))
      return retry
    }
    return code === null || code === 'unavailable' ? [...ids] : []
  }

  async function applyServer(
    row: { id: string; update: string; stateVector: string },
    target: number,
    pending: number,
    gen: number,
  ): Promise<void> {
    const update = decodeBase64Url(row.update)
    if (update.byteLength > 0) {
      await cache.mergeState(row.id, [update])
      emitUpdate(row.id, update)
    }
    const applied = Math.max(cache.applied(row.id) ?? -1, target)
    await cache.setApplied(row.id, applied)
    if (!current(gen) || inflight.has(row.id) || pending <= 0) {
      serverSv.delete(row.id)
      return
    }
    serverSv.set(row.id, decodeBase64Url(row.stateVector))
    await pushDiff(row.id, pending, gen)
  }

  async function pushDiff(id: string, count: number, gen: number): Promise<void> {
    if (!current(gen) || inflight.has(id)) return
    const prepared = await cache.preparePush(id, serverSv.get(id), count)
    if (prepared === null || !current(gen)) return
    if (prepared.bytes.byteLength === 0) {
      await cache.writeState(id, prepared.folded)
      await cache.rewritePending(id, prepared.count)
      serverSv.delete(id)
      emitSave(id)
      return
    }
    await sendPush(id, prepared.bytes, prepared.count, randomUUID(), gen)
  }

  async function flush(id: string, gen: number): Promise<void> {
    if (!current(gen)) return
    if (inflight.has(id)) {
      await sendInflight(id, gen)
      return
    }
    if (isStale(id) || serverSv.has(id)) {
      await syncIds([id], gen)
      return
    }
    const pending = await cache.readPending(id)
    if (!current(gen) || pending.length === 0) return
    const batch = batchOf(pending)
    await sendPush(id, batch.bytes, batch.count, randomUUID(), gen)
  }

  async function sendPush(
    id: string,
    bytes: Uint8Array,
    count: number,
    key: string,
    gen: number,
  ): Promise<void> {
    if (!current(gen) || bytes.byteLength === 0) return
    inflight.set(id, { key, bytes, count, folderGen: cache.folderGen() })
    await sendInflight(id, gen)
  }

  async function sendInflight(id: string, gen: number): Promise<void> {
    const flight = inflight.get(id)
    if (!flight || !current(gen)) return
    const result = await call('note.push', {
      id,
      update: encodeBase64Url(flight.bytes),
      key: flight.key,
    }).catch((error: unknown) => error)
    if (!isPushResult(result)) {
      await onPushError(id, flight, refusalCode(result), gen)
      return
    }
    if (cache.folderGen() !== flight.folderGen) {
      inflight.delete(id)
      return
    }
    await cache.ack(id, flight.bytes, flight.count)
    inflight.delete(id)
    serverSv.delete(id)
    emitSave(id)
    if (current(gen) && cache.pendingCount(id) > 0) schedule(id)
  }

  async function onPushError(
    id: string,
    flight: Flight,
    code: string | null,
    gen: number,
  ): Promise<void> {
    if (cache.folderGen() !== flight.folderGen) {
      inflight.delete(id)
      return
    }
    if (!current(gen) || code === null || code === 'unavailable') {
      if (current(gen)) schedule(id)
      return
    }
    inflight.delete(id)
    await cache.quarantine(id, `the server refused the edit (${code})`, code === 'not_found')
    emitSave(id)
    emitIndex()
  }

  async function uploadMedia(gen: number): Promise<void> {
    const upload = options.upload
    if (!upload) return
    const pending = await cache.pendingMedia()
    for (const file of pending) {
      if (!current(gen)) return
      const ok = await upload({ name: file.name, mimeType: file.type, data: file.bytes }).then(
        () => true,
        () => false,
      )
      if (ok) await cache.removeMedia(file.id)
    }
  }

  return {
    online(hint) {
      if (stopped) return
      const key = hint ?? ''
      if (mode === 'online' && hintKey === key) return
      mode = 'online'
      hintKey = key
      generation += 1
      cache.setOffline(false)
      clearTimers()
      const gen = generation
      enqueue(() => catchUp(hint, gen))
    },
    offline() {
      if (stopped || mode === 'offline') return
      mode = 'offline'
      generation += 1
      cache.setOffline(true)
      clearTimers()
    },
    event(frame) {
      if (stopped) return
      if (frame.event === 'reset') {
        forceAll = true
        if (mode === 'online') enqueue(() => catchUp(cache.dataId() ?? undefined, generation))
        return
      }
      if (frame.event === 'note' && frame.data.change === 'delete') {
        const id = frame.data.id
        enqueue(() => noteDeleted(id))
        return
      }
      if (frame.event === 'note' && frame.data.change === 'upsert') {
        const note = frame.data.note
        enqueue(async () => {
          if (cache.dataId() === null) return
          await cache.remember(note)
          if (mode === 'online' && note.updateSeq > (cache.applied(note.id) ?? -1)) {
            await syncIds([note.id], generation)
          }
          emitIndex()
        })
        return
      }
      if (frame.event === 'note.update') {
        const id = frame.data.id
        const update = decodeBase64Url(frame.data.update)
        enqueue(async () => {
          if (cache.dataId() === null) return
          await cache.mergeState(id, [update])
          emitUpdate(id, update)
        })
      }
    },
    async apply(id, update) {
      if (stopped) throw new Error('No notes cache yet.')
      if (!isCacheId(id)) throw new Error('Unknown note.')
      if (update.byteLength === 0) throw new Error('Update is empty.')
      const save = await cache.append(id, update, cache.folderGen())
      emitSave(id)
      if (mode === 'online' && !stopped) schedule(id)
      emitUpdate(id, update)
      return save
    },
    create(input) {
      return mutate(() => call('note.create', input))
    },
    move(input) {
      return mutate(() => call('note.move', input))
    },
    trash(input) {
      return mutate(() => call('note.trash', input))
    },
    restore(input) {
      return mutate(() => call('note.restore', input))
    },
    state: (id) => cache.encoded(id),
    save: (id) => cache.saveOf(id),
    index: () => cache.snapshot(),
    async open(id) {
      if (!isCacheId(id)) throw new Error('Unknown note.')
      opened.add(id)
      if (mode !== 'online' || stopped) return
      await call('note.open', { id }).then(
        () => undefined,
        () => undefined,
      )
    },
    async close(id) {
      if (!isCacheId(id)) throw new Error('Unknown note.')
      opened.delete(id)
      if (mode !== 'online' || stopped) return
      await call('note.close', { id }).then(
        () => undefined,
        () => undefined,
      )
    },
    stageMedia: (name, type, bytes) => cache.stageMedia(name, type, bytes),
    quarantine: () => cache.quarantineList(),
    quarantineState: (dataId, id) => cache.quarantineEncoded(dataId, id),
    onUpdate: (listener) => subscribe(updateListeners, listener),
    onSave: (listener) => subscribe(saveListeners, listener),
    onIndex: (listener) => subscribe(indexListeners, listener),
    stop() {
      stopped = true
      mode = 'offline'
      generation += 1
      clearTimers()
    },
  }

  function mutate(run: () => Promise<Result<'note.create'>>): Promise<NoteMutation> {
    if (stopped) return Promise.resolve({ ok: false, message: 'No notes cache yet.' })
    return afterQueue(async () => {
      if (stopped || mode !== 'online') {
        return { ok: false, message: 'Maru Server is not connected' }
      }
      try {
        const note = await run()
        await cache.remember(note)
        emitIndex()
        await syncIds([note.id], generation)
        return { ok: true, note }
      } catch (error) {
        return { ok: false, message: messageOf(error) }
      }
    })
  }

  async function noteDeleted(id: string): Promise<void> {
    if (cache.dataId() === null) return
    if (cache.pendingCount(id) > 0) {
      await cache.quarantine(id, 'the note was deleted on the server', true)
    } else if (cache.localIds().includes(id)) {
      await cache.remove(id)
    }
    emitIndex()
  }
}

function isSyncResult(value: unknown): value is Result<'note.sync'> {
  return (
    typeof value === 'object' && value !== null && 'notes' in value && Array.isArray(value.notes)
  )
}

function isPushResult(value: unknown): value is Result<'note.push'> {
  return (
    typeof value === 'object' &&
    value !== null &&
    'seq' in value &&
    typeof value.seq === 'number' &&
    !('code' in value)
  )
}

function messageOf(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  return 'The note could not be saved.'
}

function refusalCode(error: unknown): string | null {
  if (typeof error !== 'object' || error === null || !('code' in error)) return null
  const code = error.code
  return typeof code === 'string' ? code : null
}

function batchOf(updates: readonly Uint8Array[]): { count: number; bytes: Uint8Array } {
  const first = updates[0]
  if (!first) return { count: 0, bytes: new Uint8Array() }
  if (updates.length === 1 || first.byteLength >= PUSH_LIMIT) return { count: 1, bytes: first }
  const chosen: Uint8Array[] = [first]
  for (let index = 1; index < updates.length; index += 1) {
    const next = updates[index]
    if (!next) break
    const merged = Y.mergeUpdates([...chosen, next])
    if (merged.byteLength > PUSH_LIMIT) break
    chosen.push(next)
  }
  return {
    count: chosen.length,
    bytes: chosen.length === 1 ? first : Y.mergeUpdates(chosen),
  }
}
