import { createContext, useContext } from 'react'
import { artifactMediaId, artifactUrl } from '../../shared/artifacts'
import { composerFill } from './composerFill'

// Renderer memory only: a page opened before a restart has no origin and its Ask button stays disabled.
const origins = new Map<string, string>()
const listeners = new Set<() => void>()

export const ArtifactOriginContext = createContext<string | null>(null)

export function useArtifactOriginKey(): string | null {
  return useContext(ArtifactOriginContext)
}

export function recordArtifactOrigin(url: string, key: string | null): void {
  const mediaId = artifactMediaId(url)
  if (!mediaId || !key) return
  const canonical = artifactUrl(mediaId)
  if (origins.get(canonical) === key) return
  origins.set(canonical, key)
  for (const listener of listeners) listener()
}

export function artifactOriginKey(url: string): string | null {
  const mediaId = artifactMediaId(url)
  return mediaId ? (origins.get(artifactUrl(mediaId)) ?? null) : null
}

export function subscribeArtifactOrigins(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function askFixKey(ref: string | null): string | null {
  if (!ref) return null
  const key = artifactOriginKey(ref)
  if (!key || !composerFill.available(key)) return null
  return key
}

export function subscribeAskFix(listener: () => void): () => void {
  const stopOrigins = subscribeArtifactOrigins(listener)
  const stopFill = composerFill.subscribe(listener)
  return () => {
    stopOrigins()
    stopFill()
  }
}
