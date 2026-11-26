import { useEffect, useState } from 'react'
import type { DocumentRevision, DocumentSave, DocumentsBackup } from '../../../shared/documents'
import { useDocumentsSnapshot } from '../catalog'
import { getDocumentsApi } from '../client'
import { restoreDocument, setDocumentAlert } from '../commands'
import { documentHeader, formatWhen, revisionIsCurrent, savePlaceName } from './copy'
import './status.css'

const EMPTY_BACKUP: DocumentsBackup = { at: null, documentSeq: 0 }

export function DocumentStatus({ documentId }: { documentId: string }) {
  const api = getDocumentsApi()
  const snapshot = useDocumentsSnapshot()
  const save = snapshot.saves.find((row) => row.id === documentId) ?? null
  const [revision, setRevision] = useState<DocumentRevision | null>(null)
  const [now] = useState(() => Date.now())
  const place = savePlaceName(
    typeof window === 'undefined' ? 'linux' : (window.maru?.platform ?? 'linux'),
  )
  const header = documentHeader({
    place,
    pending: save?.pending ?? 0,
    offline: snapshot.offline || save?.offline === true,
    level: save?.level ?? 'server',
    backup: snapshot.backup ?? EMPTY_BACKUP,
    now,
  })

  useEffect(() => {
    let cancelled = false
    void api.revisions(documentId).then((rows) => {
      if (cancelled) return
      const newest = rows[0] ?? null
      setRevision(newest !== null && revisionIsCurrent(newest.created, now) ? newest : null)
    })
    return () => {
      cancelled = true
    }
  }, [api, documentId, now, snapshot.eventSeq])

  const undo = async () => {
    if (revision === null) return
    const result = await api.revert({
      id: documentId,
      revision: revision.id,
      key: crypto.randomUUID(),
    })
    if (!result.ok) setDocumentAlert(result.message)
  }

  if (header.lines.length === 0 && revision === null && !save?.trashedOn) return null

  return (
    <header
      className="document-status"
      aria-label="Document status"
      data-level={save?.level ?? 'server'}
    >
      {header.lines.map((line) => (
        <p key={line}>{line}</p>
      ))}
      {revision ? (
        <p className="document-status-row">
          <span>
            Edited by {revision.author} at {formatWhen(revision.created, now)}
          </span>
          <button type="button" className="documents-restore" onClick={() => void undo()}>
            Undo
          </button>
        </p>
      ) : null}
      {trashedLine(save)}
    </header>
  )
}

function trashedLine(save: DocumentSave | null) {
  const device = save?.trashedOn
  if (!device) return null
  return (
    <p className="document-status-row">
      <span>Moved to trash on {device}</span>
      <button
        type="button"
        className="documents-restore"
        onClick={() => {
          if (!save) return
          void restoreDocument(save.id)
        }}
      >
        Restore
      </button>
    </p>
  )
}
