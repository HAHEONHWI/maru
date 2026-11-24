import * as Y from 'yjs'

/** Load a document the way the server does: state file, then each pending update. */
export function loadDoc(state: Uint8Array, updates: readonly Uint8Array[]): Y.Doc | null {
  const doc = new Y.Doc({ gc: true })
  try {
    if (state.byteLength > 0) Y.applyUpdate(doc, state)
    for (const update of updates) {
      if (update.byteLength > 0) Y.applyUpdate(doc, update)
    }
    return doc
  } catch {
    doc.destroy()
    return null
  }
}

export function encodeDoc(doc: Y.Doc): Uint8Array {
  return Y.encodeStateAsUpdate(doc)
}

/** What `doc` has that `stateVector` does not. An empty vector asks for the whole document. */
export function diffAgainst(doc: Y.Doc, stateVector: Uint8Array | undefined): Uint8Array {
  if (stateVector === undefined) return Y.encodeStateAsUpdate(doc)
  return Y.encodeStateAsUpdate(doc, stateVector)
}
