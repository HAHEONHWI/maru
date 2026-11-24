import { describe, expect, it } from 'vitest'
import type { NoteRecord } from '@chaeyn/maru-protocol'
import {
  inboxNote,
  leavesCollection,
  makesCycle,
  nextPosition,
  noteTree,
  positionAfter,
  recentNotes,
  trashedNotes,
} from './note-tree'

function note(patch: Partial<NoteRecord> & Pick<NoteRecord, 'id' | 'title'>): NoteRecord {
  return {
    kind: 'page',
    parent: null,
    position: 'a0',
    props: null,
    schema: null,
    views: null,
    updateSeq: 0,
    updated: '2026-01-01T00:00:00.000Z',
    trashedAt: null,
    ...patch,
  }
}

describe('positionAfter', () => {
  it('starts at a0 and appends a zero', () => {
    expect(positionAfter(null)).toBe('a0')
    expect(positionAfter('a0')).toBe('a00')
    expect(nextPosition([], null)).toBe('a0')
    expect(
      nextPosition(
        [
          { parent: null, position: 'a0' },
          { parent: 'note-a', position: 'a000' },
        ],
        null,
      ),
    ).toBe('a00')
  })
})

describe('note tree', () => {
  const notes = [
    note({ id: 'note-a', title: 'Parent', position: 'a0', updated: '2026-01-02T00:00:00.000Z' }),
    note({ id: 'note-b', title: 'Child', parent: 'note-a', position: 'a0' }),
    note({
      id: 'note-old',
      title: 'Old',
      position: 'a00',
      trashedAt: '2026-01-03T00:00:00.000Z',
    }),
    note({ id: 'note-kept', title: 'Kept', parent: 'note-old', position: 'a0' }),
    note({ id: 'note-inbox', title: 'Inbox', position: 'a000' }),
  ]

  it('nests children and lifts a live child of a trashed parent', () => {
    const tree = noteTree(notes)
    expect(tree.map((node) => node.note.id)).toEqual(['note-a', 'note-kept', 'note-inbox'])
    expect(tree[0]?.children.map((node) => node.note.id)).toEqual(['note-b'])
  })

  it('lists recent live notes and the inbox and the trash', () => {
    expect(recentNotes(notes, 2).map((row) => row.id)).toEqual(['note-a', 'note-b'])
    expect(inboxNote(notes)?.id).toBe('note-inbox')
    expect(trashedNotes(notes).map((row) => row.id)).toEqual(['note-old'])
  })

  it('matches the server refusal rules', () => {
    expect(makesCycle(notes, 'note-a', 'note-b')).toBe(true)
    expect(makesCycle(notes, 'note-a', null)).toBe(false)
    const rows = [
      note({ id: 'collection-1', title: 'Tasks', kind: 'collection' }),
      note({ id: 'note-row', title: 'Row', parent: 'collection-1' }),
    ]
    expect(leavesCollection(rows, 'note-row', null)).toBe(true)
    expect(leavesCollection(rows, 'note-row', 'collection-1')).toBe(false)
  })
})
