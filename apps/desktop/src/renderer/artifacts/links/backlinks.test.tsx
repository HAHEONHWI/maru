/** @vitest-environment jsdom */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { resetCatalog, startCatalog } from '../catalog'
import { setDocumentsApi } from '../client'
import { resetDocumentDocuments } from '../documents'
import { DocumentEditor } from '../DocumentEditor'
import { createDocumentsMemory } from '../memory'

afterEach(() => {
  cleanup()
  setDocumentsApi(null)
  resetCatalog()
  resetDocumentDocuments()
})

describe('document backlinks', () => {
  it('lists every linking document under Linked from N documents', async () => {
    const api = createDocumentsMemory()
    setDocumentsApi(api)
    api.seed([
      { id: 'document-plan', title: 'Project plan', body: 'Body.' },
      {
        id: 'document-source',
        title: 'Source',
        body: 'see [Project plan](maru://document/document-plan) today',
      },
    ])
    startCatalog(api)
    render(<DocumentEditor documentId="document-plan" />)
    expect(await screen.findByText('Linked from 1 documents')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Source' })).toBeTruthy()
    expect(screen.getByText('see [Project plan](maru://document/document-plan) today')).toBeTruthy()
  })

  it('hides the section when nothing links here', async () => {
    const api = createDocumentsMemory()
    setDocumentsApi(api)
    api.seed([{ id: 'document-plan', title: 'Project plan', body: 'Body.' }])
    startCatalog(api)
    render(<DocumentEditor documentId="document-plan" />)
    expect(await screen.findByLabelText('Title')).toBeTruthy()
    expect(screen.queryByText(/Linked from/)).toBeNull()
  })
})
