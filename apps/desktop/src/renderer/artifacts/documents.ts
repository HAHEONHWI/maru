import * as Y from 'yjs'
import type { DocumentsApi } from '../../shared/documents'

const REMOTE = 'remote'

export type DocumentHandle = {
  readonly doc: Y.Doc
  readonly undo: Y.UndoManager
}

type OpenDocument = {
  id: string
  api: DocumentsApi
  doc: Y.Doc
  undo: Y.UndoManager
  ready: Promise<void>
  stop: () => void
  refs: number
  dead: boolean
}

const open = new Map<string, OpenDocument>()

export function retainDocument(id: string, api: DocumentsApi): Promise<DocumentHandle | null> {
  let entry = open.get(id)
  if (!entry || entry.dead) {
    entry = start(id, api)
    open.set(id, entry)
  }
  entry.refs += 1
  const current = entry
  return current.ready.then(() => {
    if (current.dead || open.get(id) !== current) return null
    return { doc: current.doc, undo: current.undo }
  })
}

export function releaseDocument(id: string): void {
  const entry = open.get(id)
  if (!entry || entry.dead) return
  entry.refs -= 1
  if (entry.refs > 0) return
  queueMicrotask(() => {
    const current = open.get(id)
    if (!current || current.dead || current.refs > 0) return
    destroy(current)
  })
}

export function resetDocumentDocuments(): void {
  for (const entry of [...open.values()]) destroy(entry)
}

function start(id: string, api: DocumentsApi): OpenDocument {
  const doc = new Y.Doc()
  const undo = new Y.UndoManager(doc.getText('body'))
  const entry: OpenDocument = {
    id,
    api,
    doc,
    undo,
    refs: 0,
    dead: false,
    ready: Promise.resolve(),
    stop: () => undefined,
  }
  const onDoc = (update: Uint8Array, origin: unknown) => {
    if (origin === REMOTE || entry.dead) return
    void api.apply(id, update).catch(() => undefined)
  }
  doc.on('update', onDoc)
  const stopRemote = api.onUpdate((documentId, update) => {
    if (documentId !== id || entry.dead) return
    Y.applyUpdate(doc, update, REMOTE)
  })
  entry.stop = () => {
    doc.off('update', onDoc)
    stopRemote()
  }
  entry.ready = load(entry)
  return entry
}

async function load(entry: OpenDocument): Promise<void> {
  await entry.api.open(entry.id).catch(() => undefined)
  const state = await entry.api.state(entry.id).catch(() => null)
  if (entry.dead || !state || state.byteLength === 0) return
  Y.applyUpdate(entry.doc, state, REMOTE)
}

function destroy(entry: OpenDocument): void {
  if (entry.dead) return
  entry.dead = true
  entry.stop()
  if (open.get(entry.id) === entry) open.delete(entry.id)
  entry.undo.destroy()
  entry.doc.destroy()
  void entry.api.close(entry.id).catch(() => undefined)
}
