import { artifactTabName } from '../../shared/artifacts'
import { fileUrlFromRef } from '../../shared/artifact-ref'
import type { PaneNode } from './splitTree'

type ArtifactTabName = {
  readonly openedName: string
  readonly pageTitle: string
}

const names = new Map<string, ArtifactTabName>()
const listeners = new Set<() => void>()
let version = 0

function emit(): void {
  version += 1
  for (const listener of listeners) listener()
}

function update(paneId: string, patch: Partial<ArtifactTabName>): void {
  const current = names.get(paneId) ?? { openedName: '', pageTitle: '' }
  const next = { ...current, ...patch }
  if (next.openedName === current.openedName && next.pageTitle === current.pageTitle) return
  names.set(paneId, next)
  emit()
}

export function setArtifactOpenedName(paneId: string, openedName: string): void {
  update(paneId, { openedName })
}

export function setArtifactPageTitle(paneId: string, pageTitle: string): void {
  update(paneId, { pageTitle })
}

export function forgetArtifactName(paneId: string): void {
  if (names.delete(paneId)) emit()
}

export function resetArtifactTabNames(): void {
  if (names.size === 0) return
  names.clear()
  emit()
}

export function subscribeToArtifactTabNames(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function artifactTabNamesVersion(): number {
  return version
}

/** The name an artifact pane's tab shows (spec 0035): the page's title, the opened name, or "Page". */
export function artifactPaneTitle(pane: PaneNode): string {
  const entry = names.get(pane.id)
  const url = fileUrlFromRef(pane.ref) ?? pane.ref ?? ''
  return artifactTabName(entry?.pageTitle ?? '', url, entry?.openedName ?? '')
}
