import { artifactMediaId, isArtifactUrl } from './artifacts'

/** Layout ref for a file artifact. The URL keeps its own scheme after this prefix. */
export function fileArtifactRef(url: string): string {
  return `file:${url}`
}

export function documentArtifactRef(id: string): string {
  return `doc:${id}`
}

/** The maru-artifact URL stored in a `file:` ref, or null when the ref is not one. */
export function fileUrlFromRef(ref: string | null): string | null {
  if (ref === null || !ref.startsWith('file:')) return null
  const url = ref.slice('file:'.length)
  return isArtifactUrl(url) ? url : null
}

export function documentIdFromRef(ref: string | null): string | null {
  if (ref === null || !ref.startsWith('doc:')) return null
  const id = ref.slice('doc:'.length)
  return id.length > 0 ? id : null
}

/**
 * The file a pane is showing. A `file:` ref is the current form. A browser pane whose
 * address is still a maru-artifact URL is the form a version 3 or 4 file may hold.
 */
export function openedFileUrl(pane: { kind: string; ref: string | null }): string | null {
  const filed = fileUrlFromRef(pane.ref)
  if (filed) return filed
  if (pane.kind === 'browser' && pane.ref !== null && isArtifactUrl(pane.ref)) return pane.ref
  return null
}

export function artifactMediaIdOfPane(pane: { kind: string; ref: string | null }): string | null {
  const url = openedFileUrl(pane)
  return url === null ? null : artifactMediaId(url)
}

/** A browser pane always has a guest. A document pane does not. A file pane does. */
export function paneKeepsGuest(
  pane: { kind: string; ref: string | null } | null | undefined,
): boolean {
  if (!pane) return false
  return pane.kind === 'browser' || fileUrlFromRef(pane.ref) !== null
}

export type ArtifactPaneBranch = 'file' | 'document' | 'list' | 'missing'

export function artifactPaneBranch(pane: { kind: string; ref: string | null }): ArtifactPaneBranch {
  if (pane.kind !== 'artifact') return 'missing'
  if (pane.ref === 'list') return 'list'
  if (fileUrlFromRef(pane.ref)) return 'file'
  if (documentIdFromRef(pane.ref)) return 'document'
  return 'missing'
}
