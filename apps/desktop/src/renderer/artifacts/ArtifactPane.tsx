import type { PaneNode } from '../workspace/splitTree'
import { DocumentEditor } from './DocumentEditor'
import { ArtifactsHome } from './ArtifactsHome'
import './artifacts.css'

export function ArtifactPaneContent({ pane }: { pane: PaneNode }) {
  if (pane.kind === 'artifact' && pane.ref === 'list') return <ArtifactsHome />
  if (pane.kind === 'artifact' && pane.ref?.startsWith('doc:') && pane.ref.length > 4) {
    return <DocumentEditor documentId={pane.ref.slice(4)} />
  }
  return <p className="documents-empty">This document is missing.</p>
}
