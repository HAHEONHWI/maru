import { useEffect, useState } from 'react'
import { documentMarkdown } from '../../../shared/document-markdown'
import type { DocumentsApi, QuarantinedDocument } from '../../../shared/documents'
import { useDocumentsSnapshot } from '../catalog'
import { getDocumentsApi } from '../client'
import './status.css'

export function QuarantineList() {
  const api = getDocumentsApi()
  const snapshot = useDocumentsSnapshot()
  const [rows, setRows] = useState<readonly QuarantinedDocument[]>([])

  useEffect(() => {
    let cancelled = false
    void api.quarantine().then((next) => {
      if (!cancelled) setRows(next)
    })
    return () => {
      cancelled = true
    }
  }, [api, snapshot.eventSeq])

  if (rows.length === 0) return null
  return (
    <section className="documents-section documents-quarantine" aria-label="Not saved on server">
      <h2>Not saved on server</h2>
      <ul className="documents-list">
        {rows.map((row) => (
          <QuarantineRow key={`${row.dataId}:${row.id}`} api={api} row={row} />
        ))}
      </ul>
    </section>
  )
}

function QuarantineRow({ api, row }: { api: DocumentsApi; row: QuarantinedDocument }) {
  const [title, setTitle] = useState(row.id)

  useEffect(() => {
    let cancelled = false
    void api.quarantineState(row.dataId, row.id).then((bytes) => {
      if (cancelled || bytes === null || bytes.byteLength === 0) return
      setTitle(documentMarkdown(bytes).title)
    })
    return () => {
      cancelled = true
    }
  }, [api, row.dataId, row.id])

  const exportMarkdown = async () => {
    const bytes = await api.quarantineState(row.dataId, row.id)
    if (bytes === null || bytes.byteLength === 0) return
    const exported = documentMarkdown(bytes)
    await api.exportMarkdown(exported.fileName, exported.markdown)
  }

  return (
    <li className="documents-row">
      <span className="documents-row-title">{title}</span>
      <button type="button" className="documents-restore" onClick={() => void exportMarkdown()}>
        Export as Markdown
      </button>
    </li>
  )
}
