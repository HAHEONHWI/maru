/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { resetCatalog, startCatalog } from './catalog'
import { setDocumentsApi } from './client'
import { resetDocumentDocuments } from './documents'
import { DocumentEditor } from './DocumentEditor'
import { createDocumentsMemory } from './memory'

afterEach(() => {
  cleanup()
  setDocumentsApi(null)
  resetCatalog()
  resetDocumentDocuments()
})

describe('DocumentEditor', () => {
  it('shows a title typed in one pane in the other pane', async () => {
    const api = createDocumentsMemory()
    setDocumentsApi(api)
    api.seed([{ id: 'document-plan', title: 'Field', body: 'River' }])
    startCatalog(api)
    render(
      <>
        <DocumentEditor documentId="document-plan" />
        <DocumentEditor documentId="document-plan" />
      </>,
    )
    const titles = (await screen.findAllByLabelText('Title')) as HTMLInputElement[]
    expect(titles).toHaveLength(2)
    const first = titles[0]
    expect(first?.value).toBe('Field')
    if (!first) return
    fireEvent.change(first, { target: { value: 'River documents' } })
    const after = screen.getAllByLabelText('Title') as HTMLInputElement[]
    expect(after[0]?.value).toBe('River documents')
    expect(after[1]?.value).toBe('River documents')
    expect(screen.getAllByRole('button', { name: 'Add property' })).toHaveLength(2)
  })

  it('shows the parent collection schema instead of Add property', async () => {
    const api = createDocumentsMemory()
    setDocumentsApi(api)
    api.seed([
      {
        id: 'collection-1',
        title: 'Tasks',
        kind: 'collection',
        schema: { status: { type: 'select', name: 'Status' } },
      },
      { id: 'document-row', title: 'Row', parent: 'collection-1' },
    ])
    startCatalog(api)
    render(<DocumentEditor documentId="document-row" />)
    expect(await screen.findByLabelText('Status')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Add property' })).toBeNull()
  })
})
