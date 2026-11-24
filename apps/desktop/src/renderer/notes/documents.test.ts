import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import type { NotesApi } from '../../shared/notes'
import { releaseNote, resetNoteDocuments, retainNote } from './documents'
import { createNotesMemory } from './memory'

describe('note documents', () => {
  it('shares one Y.Doc and does not write a remote update back', async () => {
    const api = createNotesMemory()
    api.seed([{ id: 'note-plan', title: 'Field', body: 'River' }])
    let applies = 0
    const sink: { listener: ((id: string, update: Uint8Array) => void) | null } = {
      listener: null,
    }
    const wrapped: NotesApi = {
      ...api,
      apply: async (id, update) => {
        applies += 1
        return api.apply(id, update)
      },
      onUpdate: (fn) => {
        sink.listener = fn
        return () => {
          if (sink.listener === fn) sink.listener = null
        }
      },
    }

    const first = await retainNote('note-plan', wrapped)
    const second = await retainNote('note-plan', wrapped)
    if (!first || !second) throw new Error('missing note')
    expect(second.doc).toBe(first.doc)
    expect(second.undo).toBe(first.undo)
    expect(first.doc.getText('body').toString()).toBe('River')

    first.doc.transact(() => first.doc.getText('body').insert(0, 'Hello '))
    await Promise.resolve()
    expect(applies).toBe(1)
    expect(first.doc.getText('body').toString()).toBe('Hello River')

    const base = Y.encodeStateVector(first.doc)
    const extra = new Y.Doc()
    Y.applyUpdate(extra, Y.encodeStateAsUpdate(first.doc))
    extra.getText('body').insert(extra.getText('body').length, '!')
    const update = Y.encodeStateAsUpdate(extra, base)
    extra.destroy()
    sink.listener?.('note-plan', update)
    await Promise.resolve()
    expect(applies).toBe(1)
    expect(first.doc.getText('body').toString()).toBe('Hello River!')

    releaseNote('note-plan')
    expect(first.doc.getText('title').toString()).toBe('Field')
    releaseNote('note-plan')
    await Promise.resolve()
    resetNoteDocuments()
    api.reset()
  })
})
