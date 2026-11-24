import { useEffect, useState } from 'react'
import { titleHits, type DocumentSearchHit } from '../../../shared/document-links'
import { nfc } from '../../../shared/nfc'
import { useDocumentsSnapshot } from '../catalog'
import { getDocumentsApi } from '../client'

export const FULL_TEXT_NEEDS_SERVER = 'Full text search needs the server.'

export type DocumentSearchState = {
  readonly status: 'idle' | 'loading' | 'ready'
  readonly hits: readonly DocumentSearchHit[]
  readonly notice: string | null
}

const IDLE: DocumentSearchState = { status: 'idle', hits: [], notice: null }
const LOADING: DocumentSearchState = { status: 'loading', hits: [], notice: null }

type RemoteSearch = {
  readonly query: string
  readonly seq: number
  readonly offline: boolean
  readonly state: DocumentSearchState
}

/** Full text while online. Titles only, with a notice, while offline. */
export function useDocumentSearch(query: string): DocumentSearchState {
  const snapshot = useDocumentsSnapshot()
  const trimmed = nfc(query).trim()
  const [remote, setRemote] = useState<RemoteSearch | null>(null)

  useEffect(() => {
    if (trimmed.length === 0 || snapshot.offline) return
    let stale = false
    const seq = snapshot.eventSeq
    const offline = snapshot.offline
    void getDocumentsApi()
      .search(trimmed)
      .then((answer) => {
        if (stale) return
        const state: DocumentSearchState = answer.offline
          ? {
              status: 'ready',
              hits: titleHits(snapshot.documents, trimmed),
              notice: FULL_TEXT_NEEDS_SERVER,
            }
          : { status: 'ready', hits: answer.documents, notice: null }
        setRemote({ query: trimmed, seq, offline, state })
      })
    return () => {
      stale = true
    }
  }, [trimmed, snapshot.offline, snapshot.eventSeq, snapshot.documents])

  if (trimmed.length === 0) return IDLE
  if (snapshot.offline) {
    return {
      status: 'ready',
      hits: titleHits(snapshot.documents, trimmed),
      notice: FULL_TEXT_NEEDS_SERVER,
    }
  }
  if (
    remote &&
    remote.query === trimmed &&
    remote.seq === snapshot.eventSeq &&
    remote.offline === snapshot.offline
  ) {
    return remote.state
  }
  return LOADING
}
