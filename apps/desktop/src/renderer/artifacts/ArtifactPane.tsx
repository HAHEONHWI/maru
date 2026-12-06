import { artifactPaneBranch, documentIdFromRef } from '../../shared/artifact-ref'
import { filePreviewTargetFromRef } from '../../shared/file-preview'
import { FilePane } from './files/FilePane'
import type { PaneNode } from '../workspace/splitTree'
import { useDocumentsSnapshot } from './catalog'
import { CollectionView } from './collections/CollectionView'
import { DocumentEditor } from './DocumentEditor'
import { ArtifactsHome } from './ArtifactsHome'
import { NotesPane } from '../notes/NotesPane'
import { useT } from '../i18n'
import './artifacts.css'

export function ArtifactPaneContent({ pane }: { pane: PaneNode }) {
  const t = useT()
  const snapshot = useDocumentsSnapshot()
  const branch = artifactPaneBranch(pane)
  if (branch === 'list') return <ArtifactsHome />
  if (branch === 'notes') return <NotesPane pane={pane} />
  if (branch === 'document') {
    const documentId = documentIdFromRef(pane.ref)
    if (!documentId) return <p className="documents-empty">{t('artifacts.documentMissing')}</p>
    const record = snapshot.documents.find((document) => document.id === documentId)
    if (record?.kind === 'collection') return <CollectionView documentId={documentId} />
    return <DocumentEditor documentId={documentId} />
  }
  if (branch === 'file') return null
  if (branch === 'attachment') {
    const target = filePreviewTargetFromRef(pane.ref)
    if (target) return <FilePane key={target.mediaId} target={target} />
  }
  return <p className="documents-empty">{t('artifacts.documentMissing')}</p>
}
