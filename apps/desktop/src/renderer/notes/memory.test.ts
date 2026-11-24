import { describe, expect, it } from 'vitest'
import { createNotesMemory } from './memory'

describe('in-memory notes', () => {
  it('refuses a move into a child with the server message', async () => {
    const notes = createNotesMemory()
    await notes.create({
      id: 'note-parent',
      kind: 'page',
      parent: null,
      position: 'a0',
      key: 'key-parent',
      title: 'Parent',
    })
    await notes.create({
      id: 'note-child',
      kind: 'page',
      parent: 'note-parent',
      position: 'a0',
      key: 'key-child',
      title: 'Child',
    })
    const moved = await notes.move({
      id: 'note-parent',
      parent: 'note-child',
      position: 'a0',
      key: 'key-move',
    })
    expect(moved).toEqual({
      ok: false,
      message: 'a note cannot move into its own subtree',
    })
    const trashed = await notes.trash({ id: 'note-parent', key: 'key-trash' })
    expect(trashed.ok).toBe(true)
    const snapshot = await notes.index()
    expect(snapshot.notes.filter((note) => note.trashedAt !== null).map((note) => note.id)).toEqual(
      ['note-parent', 'note-child'],
    )
    notes.reset()
  })
})
