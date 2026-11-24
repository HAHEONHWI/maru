/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { resetCatalog, startCatalog } from '../catalog'
import { setDocumentsApi } from '../client'
import { resetDocumentDocuments } from '../documents'
import { createDocumentsMemory } from '../memory'
import { QuarantineList } from './QuarantineList'

afterEach(() => {
  cleanup()
  setDocumentsApi(null)
  resetCatalog()
  resetDocumentDocuments()
})

describe('QuarantineList', () => {
  it('exports a document the server refused as a Markdown file', async () => {
    const api = createDocumentsMemory()
    setDocumentsApi(api)
    api.show({
      id: 'document-plan',
      quarantine: [
        {
          dataId: 'memory',
          id: 'document-plan',
          reason: 'the server has no such document',
          title: 'Field report',
          body: 'A line about the river.',
        },
      ],
    })
    startCatalog(api)
    render(<QuarantineList />)
    expect(await screen.findByRole('heading', { name: 'Not saved on server' })).toBeTruthy()
    expect(await screen.findByText('Field report')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Export as Markdown' }))
    await waitFor(() => {
      expect(api.exports).toEqual([
        {
          name: 'Field report.md',
          markdown: '# Field report\n\nA line about the river.\n',
        },
      ])
    })
  })
})
