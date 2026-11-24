import { describe, expect, it } from 'vitest'
import { createDocumentsMemory } from './memory'

describe('in-memory documents', () => {
  it('refuses a move into a child with the server message', async () => {
    const documents = createDocumentsMemory()
    await documents.create({
      id: 'document-parent',
      kind: 'page',
      parent: null,
      position: 'a0',
      key: 'key-parent',
      title: 'Parent',
    })
    await documents.create({
      id: 'document-child',
      kind: 'page',
      parent: 'document-parent',
      position: 'a0',
      key: 'key-child',
      title: 'Child',
    })
    const moved = await documents.move({
      id: 'document-parent',
      parent: 'document-child',
      position: 'a0',
      key: 'key-move',
    })
    expect(moved).toEqual({
      ok: false,
      message: 'a document cannot move into its own subtree',
    })
    const trashed = await documents.trash({ id: 'document-parent', key: 'key-trash' })
    expect(trashed.ok).toBe(true)
    const snapshot = await documents.index()
    expect(
      snapshot.documents
        .filter((document) => document.trashedAt !== null)
        .map((document) => document.id),
    ).toEqual(['document-parent', 'document-child'])
    documents.reset()
  })
})
