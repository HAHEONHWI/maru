/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { resetCatalog, startCatalog } from './catalog'
import { setNotesApi } from './client'
import { resetNoteDocuments } from './documents'
import { NoteEditor } from './NoteEditor'
import { createNotesMemory } from './memory'

afterEach(() => {
  cleanup()
  setNotesApi(null)
  resetCatalog()
  resetNoteDocuments()
})

describe('NoteEditor', () => {
  it('shows a title typed in one pane in the other pane', async () => {
    const api = createNotesMemory()
    setNotesApi(api)
    api.seed([{ id: 'note-plan', title: 'Field', body: 'River' }])
    startCatalog(api)
    render(
      <>
        <NoteEditor noteId="note-plan" />
        <NoteEditor noteId="note-plan" />
      </>,
    )
    const titles = (await screen.findAllByLabelText('Title')) as HTMLInputElement[]
    expect(titles).toHaveLength(2)
    const first = titles[0]
    expect(first?.value).toBe('Field')
    if (!first) return
    fireEvent.change(first, { target: { value: 'River notes' } })
    const after = screen.getAllByLabelText('Title') as HTMLInputElement[]
    expect(after[0]?.value).toBe('River notes')
    expect(after[1]?.value).toBe('River notes')
    expect(screen.getAllByRole('button', { name: 'Add property' })).toHaveLength(2)
  })

  it('shows the parent collection schema instead of Add property', async () => {
    const api = createNotesMemory()
    setNotesApi(api)
    api.seed([
      {
        id: 'collection-1',
        title: 'Tasks',
        kind: 'collection',
        schema: { status: { type: 'select', name: 'Status' } },
      },
      { id: 'note-row', title: 'Row', parent: 'collection-1' },
    ])
    startCatalog(api)
    render(<NoteEditor noteId="note-row" />)
    expect(await screen.findByLabelText('Status')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Add property' })).toBeNull()
  })
})
