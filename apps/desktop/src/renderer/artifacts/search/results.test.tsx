/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { listPanes } from '../../workspace/splitTree'
import { getWorkspaceState, resetWorkspaceState } from '../../workspace/workspaceStore'
import { ArtifactsHome } from '../ArtifactsHome'
import { resetCatalog, startCatalog } from '../catalog'
import { setDocumentsApi } from '../client'
import { FULL_TEXT_NEEDS_SERVER } from './query'

afterEach(() => {
  cleanup()
  setDocumentsApi(null)
  resetCatalog()
  resetWorkspaceState()
})

describe('document search results', () => {
  it('finds a title offline and says full text needs the server', async () => {
    const api = (await import('../memory')).createDocumentsMemory()
    setDocumentsApi(api)
    api.seed([{ id: 'document-ko', title: '계획', position: 'a0' }])
    api.show({
      id: 'document-ko',
      offline: true,
      backup: { at: null, documentSeq: 0 },
    })
    startCatalog(api)
    render(<ArtifactsHome />)
    fireEvent.change(screen.getByLabelText('Filter documents'), {
      target: { value: '계획'.normalize('NFD') },
    })
    expect(await screen.findByText(FULL_TEXT_NEEDS_SERVER)).toBeTruthy()
    expect(screen.getByRole('button', { name: '계획' })).toBeTruthy()
  })

  it('opens the first result when Enter is pressed', async () => {
    const api = (await import('../memory')).createDocumentsMemory()
    setDocumentsApi(api)
    api.seed([
      { id: 'document-other', title: 'Other', body: 'padding' },
      { id: 'document-gauge', title: 'Gauge', body: 'The 하천 reading is high.' },
    ])
    startCatalog(api)
    render(<ArtifactsHome />)
    fireEvent.change(screen.getByLabelText('Filter documents'), { target: { value: '하천' } })
    expect(await screen.findByRole('button', { name: 'Gauge' })).toBeTruthy()
    expect(screen.getByText('The 하천 reading is high.')).toBeTruthy()
    fireEvent.keyDown(screen.getByLabelText('Filter documents'), { key: 'Enter' })
    const pane = listPanes(getWorkspaceState().tree).find((item) => item.kind === 'artifact')
    expect(pane?.ref).toBe('doc:document-gauge')
  })
})
