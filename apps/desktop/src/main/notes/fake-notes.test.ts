import { describe, expect, it } from 'vitest'
import { FakeNotes, type FakeNotesHost } from './fake-notes'

function host(): FakeNotesHost {
  let seq = 0
  return {
    now: () => '2026-01-01T00:00:00.000Z',
    eventSeq: () => seq,
    store: () => {
      seq += 1
      return seq
    },
    deliver: () => undefined,
    device: () => 'device-1',
    socket: null,
  }
}

describe('fake note moves', () => {
  it('returns the server refusal when a note moves into its child', () => {
    const notes = new FakeNotes()
    const server = host()
    notes.answer(
      {
        id: 1,
        method: 'note.create',
        params: {
          id: 'note-parent',
          kind: 'page',
          parent: null,
          position: 'a0',
          key: 'key-parent',
          title: 'Parent',
        },
      },
      server,
    )
    notes.answer(
      {
        id: 2,
        method: 'note.create',
        params: {
          id: 'note-child',
          kind: 'page',
          parent: 'note-parent',
          position: 'a0',
          key: 'key-child',
          title: 'Child',
        },
      },
      server,
    )
    const moved = notes.answer(
      {
        id: 3,
        method: 'note.move',
        params: {
          id: 'note-parent',
          parent: 'note-child',
          position: 'a0',
          key: 'key-move',
        },
      },
      server,
    ) as { ok: boolean; error?: { message: string } }
    expect(moved.ok).toBe(false)
    expect(moved.error?.message).toBe('a note cannot move into its own subtree')
  })
})
