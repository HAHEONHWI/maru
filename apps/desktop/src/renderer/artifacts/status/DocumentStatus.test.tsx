/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { resetCatalog, startCatalog } from '../catalog'
import { setDocumentsApi } from '../client'
import { setDocumentAlert } from '../commands'
import { resetDocumentDocuments } from '../documents'
import { createDocumentsMemory } from '../memory'
import { DocumentStatus } from './DocumentStatus'

afterEach(() => {
  cleanup()
  setDocumentsApi(null)
  resetCatalog()
  resetDocumentDocuments()
  setDocumentAlert(null)
  delete (window as { maru?: unknown }).maru
})

beforeEach(() => {
  Object.assign(window, { maru: { platform: 'darwin' } })
})

function bodyOf(bytes: Uint8Array): string {
  const doc = new Y.Doc()
  Y.applyUpdate(doc, bytes)
  const text = doc.getText('body').toString()
  doc.destroy()
  return text
}

describe('DocumentStatus', () => {
  it('moves from this Mac to the server to a backup and does not skip back', async () => {
    const api = createDocumentsMemory()
    setDocumentsApi(api)
    api.seed([{ id: 'document-plan', title: 'Field report', body: 'River' }])
    api.show({
      id: 'document-plan',
      level: 'device',
      pending: 1,
      offline: false,
      backup: { at: null, documentSeq: 0 },
    })
    startCatalog(api)
    render(<DocumentStatus documentId="document-plan" />)
    const header = await screen.findByLabelText('Document status')
    expect(await screen.findByText('Saved on this Mac')).toBeTruthy()

    api.show({
      id: 'document-plan',
      level: 'server',
      pending: 0,
      backup: { at: null, documentSeq: 0 },
    })
    expect((await screen.findByText('Saved on server')).textContent).toBe('Saved on server')
    expect(header.textContent).not.toContain('Saved on this Mac')
    expect(header.textContent).not.toContain('Backed up')

    const recent = new Date(Date.now() - 60_000).toISOString()
    api.show({
      id: 'document-plan',
      level: 'backed-up',
      pending: 0,
      backup: { at: recent, documentSeq: 9 },
    })
    await screen.findByText(/^Backed up /)
    expect(header.textContent).not.toContain('Saved on server')
    expect(header.textContent).not.toContain('Saved on this Mac')
  })

  it('keeps later typing when Undo restores an agent write', async () => {
    const api = createDocumentsMemory()
    setDocumentsApi(api)
    api.seed([{ id: 'document-plan', title: 'Field report', body: 'hi world!' }])
    api.show({
      id: 'document-plan',
      level: 'server',
      pending: 0,
      revision: {
        id: 'rev-1',
        author: 'agent',
        created: new Date().toISOString(),
        body: 'hello world',
        after: 'hi world',
      },
    })
    startCatalog(api)
    render(<DocumentStatus documentId="document-plan" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    await waitFor(async () => {
      const bytes = await api.state('document-plan')
      if (bytes === null) throw new Error('missing state')
      expect(bodyOf(bytes)).toBe('hello world!')
    })
  })

  it('offers Restore when the document was trashed on another device', async () => {
    const api = createDocumentsMemory()
    setDocumentsApi(api)
    api.seed([{ id: 'document-plan', title: 'Field report', body: 'River' }])
    api.show({ id: 'document-plan', level: 'server', pending: 0, trashedOn: 'Phone' })
    startCatalog(api)
    render(<DocumentStatus documentId="document-plan" />)
    expect(await screen.findByText('Moved to trash on Phone')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Restore' }))
    await waitFor(() => expect(screen.queryByText(/Moved to trash/)).toBeNull())
  })
})
