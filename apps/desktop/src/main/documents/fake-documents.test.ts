import { describe, expect, it } from 'vitest'
import { FakeDocuments, type FakeDocumentsHost } from './fake-documents'

function host(): FakeDocumentsHost {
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

describe('fake document moves', () => {
  it('returns the server refusal when a document moves into its child', () => {
    const documents = new FakeDocuments()
    const server = host()
    documents.answer(
      {
        id: 1,
        method: 'document.create',
        params: {
          id: 'document-parent',
          kind: 'page',
          parent: null,
          position: 'a0',
          key: 'key-parent',
          title: 'Parent',
        },
      },
      server,
    )
    documents.answer(
      {
        id: 2,
        method: 'document.create',
        params: {
          id: 'document-child',
          kind: 'page',
          parent: 'document-parent',
          position: 'a0',
          key: 'key-child',
          title: 'Child',
        },
      },
      server,
    )
    const moved = documents.answer(
      {
        id: 3,
        method: 'document.move',
        params: {
          id: 'document-parent',
          parent: 'document-child',
          position: 'a0',
          key: 'key-move',
        },
      },
      server,
    ) as { ok: boolean; error?: { message: string } }
    expect(moved.ok).toBe(false)
    expect(moved.error?.message).toBe('a document cannot move into its own subtree')
  })
})
