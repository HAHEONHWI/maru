/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DocumentCreateInput } from '../../shared/documents'
import { listPanes } from '../workspace/splitTree'
import { getWorkspaceState, resetWorkspaceState } from '../workspace/workspaceStore'
import {
  documentTabTitle,
  listDocuments,
  listPaletteDocuments,
  resetCatalog,
  startCatalog,
} from './catalog'
import { setDocumentsApi } from './client'
import { createAndOpenDocument, searchDocuments, setDocumentAlert } from './commands'
import { DocumentEditor } from './DocumentEditor'
import { resetDocumentDocuments } from './documents'
import { ArtifactsHome } from './ArtifactsHome'
import { createDocumentsMemory } from './memory'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  setDocumentsApi(null)
  resetCatalog()
  resetDocumentDocuments()
  setDocumentAlert(null)
  resetWorkspaceState()
  document.body.innerHTML = ''
})

function installFrames(): { flush(): void } {
  const queued: FrameRequestCallback[] = []
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    queued.push(callback)
    return queued.length
  })
  return {
    flush() {
      const batch = queued.splice(0, queued.length)
      for (const callback of batch) callback(0)
    },
  }
}

describe('New document', () => {
  it('creates two empty pages and opens each in the artifact pane', async () => {
    const memory = createDocumentsMemory()
    const created: DocumentCreateInput[] = []
    const api = {
      ...memory,
      create: async (input: DocumentCreateInput) => {
        created.push(input)
        return memory.create(input)
      },
    }
    setDocumentsApi(api)
    startCatalog(api)
    await new Promise((resolve) => setTimeout(resolve, 0))
    resetWorkspaceState()

    await createAndOpenDocument()
    await createAndOpenDocument()

    expect(created).toHaveLength(2)
    expect(created[0]?.id).not.toBe(created[1]?.id)
    for (const input of created) {
      expect(input.kind).toBe('page')
      expect(input.parent).toBeNull()
      expect(input.title).toBe('')
      expect(input).not.toHaveProperty('conversation')
      expect(input).not.toHaveProperty('name')
    }
    const stored = await memory.index()
    expect(stored.documents.map((document) => document.title)).toEqual(['', ''])
    expect(stored.documents.map((document) => document.position)).toEqual(['a0', 'a00'])
    const panes = listPanes(getWorkspaceState().tree).filter(
      (pane) => pane.kind === 'artifact' && pane.ref?.startsWith('doc:'),
    )
    expect(panes.map((pane) => pane.ref)).toEqual([
      `doc:${created[0]?.id}`,
      `doc:${created[1]?.id}`,
    ])
    expect(getWorkspaceState().focusedPaneId).toBe(panes[1]?.id)
    expect(listDocuments().map((document) => documentTabTitle(document.id))).toEqual([
      'Untitled',
      'Untitled',
    ])
    expect(listPaletteDocuments().map((document) => document.title)).toEqual([
      'Untitled',
      'Untitled',
    ])
  })

  it('shows an empty title as Untitled and keeps the stored title empty', async () => {
    const api = createDocumentsMemory()
    setDocumentsApi(api)
    api.seed([{ id: 'document-empty', title: '' }])
    startCatalog(api)
    render(
      <>
        <ArtifactsHome />
        <DocumentEditor documentId="document-empty" />
      </>,
    )
    expect(await screen.findAllByRole('button', { name: 'Untitled' })).toHaveLength(2)
    const title = (await screen.findByLabelText('Title')) as HTMLInputElement
    expect(title.value).toBe('')
    expect(title.placeholder).toBe('Untitled')
    expect((await api.index()).documents[0]?.title).toBe('')
    fireEvent.change(title, { target: { value: 'Field report' } })
    expect((await api.index()).documents[0]?.title).toBe('Field report')
    expect(documentTabTitle('document-empty')).toBe('Field report')
  })
})

describe('Search documents', () => {
  it('focuses the title filter even when the list takes many frames to mount', async () => {
    const frames = installFrames()
    resetWorkspaceState()
    searchDocuments()
    const pane = listPanes(getWorkspaceState().tree).find(
      (entry) => entry.kind === 'artifact' && entry.ref === 'list',
    )
    expect(pane).toBeTruthy()
    for (let frame = 0; frame < 12; frame += 1) frames.flush()
    const slot = document.createElement('div')
    slot.dataset.paneId = pane?.id
    const filter = document.createElement('input')
    filter.className = 'documents-search'
    slot.append(filter)
    document.body.append(slot)
    await waitFor(() => expect(document.activeElement).toBe(filter))
    expect(getWorkspaceState().focusedPaneId).toBe(pane?.id)
  })
})
