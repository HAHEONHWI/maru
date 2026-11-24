import type { BrowserWindow, IpcMain, WebContents } from 'electron'
import { broadcastToWindows } from '../broadcast'
import {
  NOTES_CHANNELS,
  type NoteCreateInput,
  type NoteIdInput,
  type NoteMoveInput,
} from '../../shared/notes'
import { asBytes, isCacheId } from './bytes'
import type { NotesSync } from './sync'

type IpcMainLike = Pick<IpcMain, 'handle' | 'removeHandler'>

export type NotesIpcDeps = {
  ipc: IpcMainLike
  notes: NotesSync
  getWindow: () => BrowserWindow | null
}

function fromAppWindow(getWindow: () => BrowserWindow | null, sender: unknown): boolean {
  const main = getWindow()
  if (main !== null && !main.isDestroyed() && sender === main.webContents) return true
  try {
    return (sender as { getType?: () => string }).getType?.() === 'window'
  } catch {
    return false
  }
}

function fallback(getWindow: () => BrowserWindow | null): WebContents | null {
  const main = getWindow()
  return main && !main.isDestroyed() ? main.webContents : null
}

/** Renderer access to the notes cache. Bytes cross the bridge as `Uint8Array`. */
export function registerNotesIpc({ ipc, notes, getWindow }: NotesIpcDeps): () => void {
  const stopUpdate = notes.onUpdate((id, update) => {
    broadcastToWindows(NOTES_CHANNELS.update, [id, update], fallback(getWindow))
  })
  const stopSave = notes.onSave((save) => {
    broadcastToWindows(NOTES_CHANNELS.saveChanged, [save], fallback(getWindow))
  })
  const stopIndex = notes.onIndex((snapshot) => {
    broadcastToWindows(NOTES_CHANNELS.indexChanged, [snapshot], fallback(getWindow))
  })

  const guard = (sender: unknown): void => {
    if (!fromAppWindow(getWindow, sender)) throw new Error('Unknown sender.')
  }

  ipc.handle(NOTES_CHANNELS.state, (event, id: unknown) => {
    guard(event.sender)
    if (typeof id !== 'string') throw new Error('Unknown note.')
    return notes.state(id)
  })
  ipc.handle(NOTES_CHANNELS.apply, (event, id: unknown, raw: unknown) => {
    guard(event.sender)
    if (typeof id !== 'string') throw new Error('Unknown note.')
    const update = asBytes(raw)
    if (update === null) throw new Error('Update is empty.')
    return notes.apply(id, update)
  })
  ipc.handle(NOTES_CHANNELS.save, (event, id: unknown) => {
    guard(event.sender)
    if (typeof id !== 'string') throw new Error('Unknown note.')
    return notes.save(id)
  })
  ipc.handle(NOTES_CHANNELS.index, (event) => {
    guard(event.sender)
    return notes.index()
  })
  ipc.handle(NOTES_CHANNELS.open, (event, id: unknown) => {
    guard(event.sender)
    if (typeof id !== 'string') throw new Error('Unknown note.')
    return notes.open(id)
  })
  ipc.handle(NOTES_CHANNELS.close, (event, id: unknown) => {
    guard(event.sender)
    if (typeof id !== 'string') throw new Error('Unknown note.')
    return notes.close(id)
  })
  ipc.handle(NOTES_CHANNELS.create, (event, raw: unknown) => {
    guard(event.sender)
    const input = readCreate(raw)
    if (!input) throw new Error('Unknown note.')
    return notes.create(input)
  })
  ipc.handle(NOTES_CHANNELS.move, (event, raw: unknown) => {
    guard(event.sender)
    const input = readMove(raw)
    if (!input) throw new Error('Unknown note.')
    return notes.move(input)
  })
  ipc.handle(NOTES_CHANNELS.trash, (event, raw: unknown) => {
    guard(event.sender)
    const input = readId(raw)
    if (!input) throw new Error('Unknown note.')
    return notes.trash(input)
  })
  ipc.handle(NOTES_CHANNELS.restore, (event, raw: unknown) => {
    guard(event.sender)
    const input = readId(raw)
    if (!input) throw new Error('Unknown note.')
    return notes.restore(input)
  })
  ipc.handle(NOTES_CHANNELS.stageMedia, (event, name: unknown, type: unknown, raw: unknown) => {
    guard(event.sender)
    if (typeof name !== 'string' || typeof type !== 'string') throw new Error('Unknown note.')
    const bytes = asBytes(raw)
    if (bytes === null) throw new Error('Update is empty.')
    return notes.stageMedia(name, type, bytes)
  })
  ipc.handle(NOTES_CHANNELS.quarantine, (event) => {
    guard(event.sender)
    return notes.quarantine()
  })
  ipc.handle(NOTES_CHANNELS.quarantineState, (event, dataId: unknown, id: unknown) => {
    guard(event.sender)
    if (typeof dataId !== 'string' || typeof id !== 'string') throw new Error('Unknown note.')
    return notes.quarantineState(dataId, id)
  })

  return () => {
    stopUpdate()
    stopSave()
    stopIndex()
    for (const channel of Object.values(NOTES_CHANNELS)) {
      if (
        channel === NOTES_CHANNELS.update ||
        channel === NOTES_CHANNELS.saveChanged ||
        channel === NOTES_CHANNELS.indexChanged
      ) {
        continue
      }
      ipc.removeHandler(channel)
    }
  }
}

function record(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object') return null
  return raw as Record<string, unknown>
}

function isPosition(value: unknown): value is string {
  return typeof value === 'string' && value.length >= 1 && value.length <= 1024
}

function readCreate(raw: unknown): NoteCreateInput | null {
  const body = record(raw)
  if (!body || typeof body.id !== 'string' || !isCacheId(body.id)) return null
  if (body.kind !== 'page' && body.kind !== 'collection') return null
  if (!(body.parent === null || (typeof body.parent === 'string' && isCacheId(body.parent)))) {
    return null
  }
  if (!isPosition(body.position) || typeof body.key !== 'string' || !isCacheId(body.key))
    return null
  return {
    id: body.id,
    kind: body.kind,
    parent: body.parent,
    position: body.position,
    key: body.key,
    ...(typeof body.title === 'string' ? { title: body.title } : {}),
    ...(typeof body.body === 'string' ? { body: body.body } : {}),
  }
}

function readMove(raw: unknown): NoteMoveInput | null {
  const body = record(raw)
  if (!body || typeof body.id !== 'string' || !isCacheId(body.id)) return null
  if (!(body.parent === null || (typeof body.parent === 'string' && isCacheId(body.parent)))) {
    return null
  }
  if (!isPosition(body.position) || typeof body.key !== 'string' || !isCacheId(body.key))
    return null
  return { id: body.id, parent: body.parent, position: body.position, key: body.key }
}

function readId(raw: unknown): NoteIdInput | null {
  const body = record(raw)
  if (!body || typeof body.id !== 'string' || !isCacheId(body.id)) return null
  if (typeof body.key !== 'string' || !isCacheId(body.key)) return null
  return { id: body.id, key: body.key }
}
