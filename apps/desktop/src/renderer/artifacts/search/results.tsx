import type { MouseEvent } from 'react'
import type { DocumentSearchHit } from '../../../shared/document-links'
import { openDocumentTab } from '../commands'
import { FULL_TEXT_NEEDS_SERVER, type DocumentSearchState } from './query'
import { useT } from '../../i18n'

export function SearchResults({ state }: { state: DocumentSearchState }) {
  const t = useT()
  if (state.status === 'idle') return null
  return (
    <section className="documents-section" aria-label={t('artifacts.search.matches')}>
      <h2>{t('artifacts.search.matches')}</h2>
      {state.notice ? (
        <p className="documents-offline-search">
          {state.notice === FULL_TEXT_NEEDS_SERVER
            ? t('artifacts.search.needsServer')
            : state.notice}
        </p>
      ) : null}
      {state.status === 'ready' && state.hits.length === 0 ? (
        <p className="documents-empty">{t('artifacts.search.noMatches')}</p>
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
  const t = useT()
  const title = hit.title.trim() || t('artifacts.untitled')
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
