/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { createPane } from '../workspace/splitTree'
import { ArtifactPaneContent } from './ArtifactPane'
import { resetCatalog } from './catalog'
import { setDocumentsApi } from './client'
import { resetDocumentDocuments } from './documents'

afterEach(() => {
  cleanup()
  setDocumentsApi(null)
  resetCatalog()
  resetDocumentDocuments()
})

describe('ArtifactPaneContent', () => {
  it('shows the list, the filter, and the empty lines', () => {
    render(<ArtifactPaneContent pane={createPane('artifact', 'list', 'list-1')} />)
    expect(screen.getByLabelText('Filter documents')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Documents' })).toBeTruthy()
    expect(screen.getByText('No documents yet.')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Filter documents'), { target: { value: 'zzz' } })
    expect(screen.getByText('No documents match.')).toBeTruthy()
  })

  it('says when a document is missing', () => {
    render(<ArtifactPaneContent pane={createPane('artifact', null, 'gone')} />)
    expect(screen.getByText('This document is missing.')).toBeTruthy()
  })
})
