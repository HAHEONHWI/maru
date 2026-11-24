/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { resetCatalog, startCatalog } from './catalog'
import { DOCUMENT_DRAG, setDocumentAlert } from './commands'
import { createDocumentsMemory } from './memory'
import { setDocumentsApi } from './client'
import { ArtifactsHome } from './ArtifactsHome'
import { resetDocumentDocuments } from './documents'

afterEach(() => {
  cleanup()
  setDocumentsApi(null)
  resetCatalog()
  resetDocumentDocuments()
  setDocumentAlert(null)
})

function drag(id: string): DataTransfer {
  const values = new Map<string, string>([[DOCUMENT_DRAG, id]])
  return {
    dropEffect: 'move',
    effectAllowed: 'move',
    files: [] as unknown as FileList,
    items: [] as unknown as DataTransferItemList,
    types: [DOCUMENT_DRAG],
    setData: (type: string, value: string) => values.set(type, value),
    getData: (type: string) => values.get(type) ?? '',
    clearData: () => values.clear(),
    setDragImage: () => undefined,
  } as unknown as DataTransfer
}

describe('ArtifactsHome', () => {
  it('shows the server refusal when a document is dropped onto its child', async () => {
    const api = createDocumentsMemory()
    setDocumentsApi(api)
    api.seed([
      { id: 'document-parent', title: 'Parent', position: 'a0' },
      { id: 'document-child', title: 'Child', parent: 'document-parent', position: 'a0' },
    ])
    startCatalog(api)
    render(<ArtifactsHome />)
    const buttons = await screen.findAllByRole('button', { name: 'Move Child to trash' })
    const row = buttons.at(-1)?.parentElement
    if (!row) throw new Error('missing row')
    fireEvent.drop(row, { dataTransfer: drag('document-parent') })
    expect((await screen.findByRole('alert')).textContent).toBe(
      'a document cannot move into its own subtree',
    )
  })

  it('marks a document that still has changes waiting', async () => {
    const api = createDocumentsMemory()
    setDocumentsApi(api)
    api.seed([{ id: 'document-plan', title: 'Field report', position: 'a0' }])
    api.show({
      id: 'document-plan',
      level: 'device',
      pending: 1,
      backup: { at: null, documentSeq: 0 },
    })
    startCatalog(api)
    render(<ArtifactsHome />)
    expect(await screen.findByText('Waiting')).toBeTruthy()
  })
})
