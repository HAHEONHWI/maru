import { artifactPaneBranch, documentIdFromRef } from '../../shared/artifact-ref'
import type { PaneNode } from '../workspace/splitTree'
import { DocumentEditor } from './DocumentEditor'
import { ArtifactsHome } from './ArtifactsHome'
import './artifacts.css'

export function ArtifactPaneContent({ pane }: { pane: PaneNode }) {
  const branch = artifactPaneBranch(pane)
  if (branch === 'list') return <ArtifactsHome />
  if (branch === 'document') {
    const documentId = documentIdFromRef(pane.ref)
    if (documentId) return <DocumentEditor documentId={documentId} />
  }
  if (branch === 'file') return null
  return <p className="documents-empty">This document is missing.</p>
}
