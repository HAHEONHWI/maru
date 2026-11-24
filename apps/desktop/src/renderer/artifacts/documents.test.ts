import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import type { DocumentsApi } from '../../shared/documents'
import { releaseDocument, resetDocumentDocuments, retainDocument } from './documents'
import { createDocumentsMemory } from './memory'

describe('document documents', () => {
  it('shares one Y.Doc and does not write a remote update back', async () => {
    const api = createDocumentsMemory()
    api.seed([{ id: 'document-plan', title: 'Field', body: 'River' }])
    let applies = 0
    const sink: { listener: ((id: string, update: Uint8Array) => void) | null } = {
      listener: null,
    }
    const wrapped: DocumentsApi = {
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

    const first = await retainDocument('document-plan', wrapped)
    const second = await retainDocument('document-plan', wrapped)
    if (!first || !second) throw new Error('missing document')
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
    sink.listener?.('document-plan', update)
    await Promise.resolve()
    expect(applies).toBe(1)
    expect(first.doc.getText('body').toString()).toBe('Hello River!')

    releaseDocument('document-plan')
    expect(first.doc.getText('title').toString()).toBe('Field')
    releaseDocument('document-plan')
    await Promise.resolve()
    resetDocumentDocuments()
    api.reset()
  })
})
