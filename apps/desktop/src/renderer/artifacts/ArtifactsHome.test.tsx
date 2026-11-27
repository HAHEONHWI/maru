/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { artifactUrl, ARTIFACT_PAGE_PATH } from '../../shared/artifacts'
import { fileArtifactRef } from '../../shared/artifact-ref'
import { listPanes } from '../workspace/splitTree'
import { getWorkspaceState, resetWorkspaceState } from '../workspace/workspaceStore'
import { resetCatalog, startCatalog } from './catalog'
import { DOCUMENT_DRAG, setDocumentAlert } from './commands'
import { createDocumentsMemory } from './memory'
import { setDocumentsApi } from './client'
import { ArtifactsHome } from './ArtifactsHome'
import { resetDocumentDocuments } from './documents'
import { installArtifactListSource, resetArtifactListClient } from './listClient'
import { setCurrentLanguage } from '../../shared/i18n'

afterEach(() => {
  cleanup()
  setCurrentLanguage('en', ['en-US'])
  setDocumentsApi(null)
  resetCatalog()
  resetDocumentDocuments()
  setDocumentAlert(null)
  resetArtifactListClient()
  resetWorkspaceState()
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
  it('shows the sections in Korean', async () => {
    setCurrentLanguage('ko', ['ko-KR'])
    const api = createDocumentsMemory()
    setDocumentsApi(api)
    api.seed([{ id: 'document-plan', title: '', position: 'a0' }])
    startCatalog(api)
    render(<ArtifactsHome />)
    expect(await screen.findByRole('heading', { name: '휴지통' })).toBeTruthy()
    expect(screen.getByPlaceholderText('문서 필터')).toBeTruthy()
    expect(screen.getAllByRole('button', { name: '제목 없음' }).length).toBeGreaterThan(0)
  })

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

  it('shows Files beside Documents, Recent, Inbox, and Trash', async () => {
    const media = 'a'.repeat(64)
    installArtifactListSource({
      support: async () => 'yes',
      list: async () => ({
        ok: true,
        page: {
          artifacts: [
            {
              media,
              name: 'weekly-report.html',
              type: 'text/html',
              size: 20,
              conversation: 'conv-weekly',
              message: 'msg-report',
              sender: { kind: 'bot', id: 'chief' },
              time: '2026-11-20T15:04:05.000Z',
              conversationTitle: 'Weekly plan',
              sessionKey: 'agent:chief:main',
            },
          ],
          more: false,
        },
      }),
    })
    const api = createDocumentsMemory()
    setDocumentsApi(api)
    api.seed([{ id: 'document-plan', title: '계획', position: 'a0' }])
    startCatalog(api)
    await new Promise((resolve) => setTimeout(resolve, 0))
    render(<ArtifactsHome />)
    for (const name of ['Documents', 'Recent', 'Inbox', 'Trash', 'Files']) {
      expect(await screen.findByRole('heading', { name })).toBeTruthy()
    }
    fireEvent.click(await screen.findByRole('button', { name: /weekly-report\.html/ }))
    const pane = listPanes(getWorkspaceState().tree).find((item) => item.kind === 'artifact')
    expect(pane?.ref).toBe(fileArtifactRef(artifactUrl(media, ARTIFACT_PAGE_PATH)))
    fireEvent.change(screen.getByLabelText('Filter documents'), {
      target: { value: '계획'.normalize('NFD') },
    })
    expect(await screen.findAllByRole('button', { name: '계획' })).not.toHaveLength(0)
  })
})
