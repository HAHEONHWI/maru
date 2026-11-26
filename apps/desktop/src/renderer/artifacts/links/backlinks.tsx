import { useEffect, useState } from 'react'
import type { DocumentBacklink, DocumentBacklinkAnswer } from '../../../shared/document-links'
import { useDocumentsSnapshot } from '../catalog'
import { getDocumentsApi } from '../client'
import { openDocumentTab } from '../commands'

const EMPTY: DocumentBacklinkAnswer = { links: [], mentions: [] }

/** Linked from N documents, then unresolved mentions of this title. */
export function DocumentBacklinks({ documentId }: { documentId: string }) {
  const snapshot = useDocumentsSnapshot()
  const [answer, setAnswer] = useState<DocumentBacklinkAnswer>(EMPTY)

  useEffect(() => {
    let stale = false
    void getDocumentsApi()
      .backlinks(documentId)
      .then((next) => {
        if (!stale) setAnswer(next)
      })
    return () => {
      stale = true
    }
  }, [documentId, snapshot.eventSeq, snapshot.offline])

  if (answer.links.length === 0 && answer.mentions.length === 0) return null

  const sources = new Set(answer.links.map((link) => link.id))
  return (
    <details className="documents-backlinks" open>
      <summary>Linked from {sources.size} documents</summary>
      <ul className="documents-list">
        {answer.links.map((link, index) => (
          <BacklinkRow key={`${link.id}:${index}:${link.snippet}`} link={link} />
        ))}
      </ul>
      {answer.mentions.length > 0 ? (
        <ul className="documents-list" aria-label="Unresolved mentions">
          {answer.mentions.map((link, index) => (
            <BacklinkRow key={`${link.id}:${index}:${link.snippet}`} link={link} />
          ))}
        </ul>
      ) : null}
    </details>
  )
}

function BacklinkRow({ link }: { link: DocumentBacklink }) {
  const title = link.title.trim() || 'Untitled'
  return (
    <li>
      <button type="button" className="documents-open" onClick={() => openDocumentTab(link.id)}>
        {title}
      </button>
      {link.snippet ? <span className="documents-snippet">{link.snippet}</span> : null}
    </li>
  )
}
