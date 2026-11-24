import type { MouseEvent } from 'react'
import type { DocumentSearchHit } from '../../../shared/document-links'
import { openDocumentTab } from '../commands'
import type { DocumentSearchState } from './query'

/** Path and snippet sit outside the button so its name stays the title. */
export function SearchResults({ state }: { state: DocumentSearchState }) {
  if (state.status === 'idle') return null
  return (
    <section className="documents-section" aria-label="Matches">
      <h2>Matches</h2>
      {state.notice ? <p className="documents-offline-search">{state.notice}</p> : null}
      {state.status === 'ready' && state.hits.length === 0 ? (
        <p className="documents-empty">No documents match.</p>
      ) : null}
      <ul className="documents-list">
        {state.hits.map((hit) => (
          <li key={hit.id}>
            <SearchHit hit={hit} />
          </li>
        ))}
      </ul>
    </section>
  )
}

function SearchHit({ hit }: { hit: DocumentSearchHit }) {
  const title = hit.title.trim() || 'Untitled'
  return (
    <>
      <button type="button" className="documents-open" onClick={(event) => openHit(event, hit.id)}>
        {title}
      </button>
      {hit.path ? <span className="documents-path">{hit.path}</span> : null}
      {hit.snippet ? <span className="documents-snippet">{hit.snippet}</span> : null}
    </>
  )
}

function openHit(event: MouseEvent, id: string): void {
  openDocumentTab(id, event.metaKey || event.ctrlKey)
}
