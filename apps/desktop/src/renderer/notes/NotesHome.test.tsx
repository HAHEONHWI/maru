/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { resetCatalog, startCatalog } from './catalog'
import { NOTE_DRAG, setNoteAlert } from './commands'
import { createNotesMemory } from './memory'
import { setNotesApi } from './client'
import { NotesHome } from './NotesHome'
import { resetNoteDocuments } from './documents'

afterEach(() => {
  cleanup()
  setNotesApi(null)
  resetCatalog()
  resetNoteDocuments()
  setNoteAlert(null)
})

function drag(id: string): DataTransfer {
  const values = new Map<string, string>([[NOTE_DRAG, id]])
  return {
    dropEffect: 'move',
    effectAllowed: 'move',
    files: [] as unknown as FileList,
    items: [] as unknown as DataTransferItemList,
    types: [NOTE_DRAG],
    setData: (type: string, value: string) => values.set(type, value),
    getData: (type: string) => values.get(type) ?? '',
    clearData: () => values.clear(),
    setDragImage: () => undefined,
  } as unknown as DataTransfer
}

describe('NotesHome', () => {
  it('shows the server refusal when a note is dropped onto its child', async () => {
    const api = createNotesMemory()
    setNotesApi(api)
    api.seed([
      { id: 'note-parent', title: 'Parent', position: 'a0' },
      { id: 'note-child', title: 'Child', parent: 'note-parent', position: 'a0' },
    ])
    startCatalog(api)
    render(<NotesHome />)
    const buttons = await screen.findAllByRole('button', { name: 'Move Child to trash' })
    const row = buttons.at(-1)?.parentElement
    if (!row) throw new Error('missing row')
    fireEvent.drop(row, { dataTransfer: drag('note-parent') })
    expect((await screen.findByRole('alert')).textContent).toBe(
      'a note cannot move into its own subtree',
    )
  })
})
