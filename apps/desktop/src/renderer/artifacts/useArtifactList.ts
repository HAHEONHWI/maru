import { useEffect, useState } from 'react'
import type { ArtifactListSupport, ListedArtifact } from '../../shared/artifactList'
import {
  artifactListSupport,
  ensureArtifactListSupport,
  loadArtifactList,
  subscribeArtifactList,
} from './listClient'
import { isFake } from '../assistant/demoMode'

function readSupport(): ArtifactListSupport {
  if (
    artifactListSupport() === 'unknown' &&
    typeof window !== 'undefined' &&
    isFake(new URLSearchParams(window.location.search).get('fake'))
  ) {
    ensureArtifactListSupport()
  }
  return artifactListSupport()
}

export function useArtifactListSupport(): ArtifactListSupport {
  const [value, setValue] = useState(readSupport)
  useEffect(() => subscribeArtifactList(() => setValue(artifactListSupport())), [])
  useEffect(() => {
    ensureArtifactListSupport()
    const timer = window.setTimeout(() => {
      if (artifactListSupport() === 'unknown') ensureArtifactListSupport()
    }, 2000)
    return () => window.clearTimeout(timer)
  }, [])
  return value
}

export function useArtifactPaletteItems(active: boolean): ListedArtifact[] | null {
  const request = active ? 'open' : 'closed'
  const [loaded, setLoaded] = useState<{ request: string; rows: ListedArtifact[] | null }>({
    request: 'closed',
    rows: null,
  })
  if (loaded.request !== request) setLoaded({ request, rows: null })
  useEffect(() => {
    if (!active) return
    let live = true
    void loadArtifactList({}).then((next) => {
      if (live) setLoaded({ request: 'open', rows: next })
    })
    return () => {
      live = false
    }
  }, [active])
  return active ? loaded.rows : null
}
