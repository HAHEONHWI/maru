import { isArtifactUrl } from '../../shared/artifacts'
import { desktopPaneTitle, isDesktopRef } from '../../shared/linux-desktop'
import { documentIdFromRef, fileUrlFromRef } from '../../shared/artifact-ref'
import { parseSessionKey, runName, type RunsListing } from '../../shared/runs'
import { artifactPaneTitle } from './artifactTabNames'
import type { IconName } from '../assistant/icons'
import { documentTabTitle } from '../artifacts/catalog'
import type { PaneKind, PaneNode } from './splitTree'

const KIND_LABEL: Record<PaneKind, string> = {
  chat: 'Chat',
  terminal: 'Terminal',
  run: 'Run',
  browser: 'Browser',
  new: 'New pane',
  artifact: 'Artifact',
}

export function paneAccessibleName(
  kind: PaneKind,
  title: string,
  location?: string | null,
): string {
  const base = `${KIND_LABEL[kind]}: ${title}`
  if ((kind === 'terminal' || kind === 'run') && location) {
    return `${base}, ${location}`
  }
  return base
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).host || null
  } catch {
    return null
  }
}

export function paneTabTitle(pane: PaneNode, listing: RunsListing | null = null): string {
  if (pane.kind === 'browser') {
    if (isDesktopRef(pane.ref)) return desktopPaneTitle(pane.ref)
    if (pane.ref && isArtifactUrl(pane.ref)) return artifactPaneTitle(pane)
    return (pane.ref && hostOf(pane.ref)) || 'New tab'
  }
  if (pane.kind === 'new') return 'New tab'
  if (pane.kind === 'artifact' && pane.ref === 'list') return 'Artifacts'
  if (pane.kind === 'artifact' && fileUrlFromRef(pane.ref)) return artifactPaneTitle(pane)
  if (pane.kind === 'artifact') return documentTabTitle(documentIdFromRef(pane.ref))
  if (pane.kind === 'terminal' || pane.kind === 'run') {
    const ref = parseSessionKey(pane.ref)
    if (!ref) return KIND_LABEL[pane.kind]
    if (pane.kind === 'terminal') {
      return listing?.terminals.find((terminal) => terminal.key === pane.ref)?.name ?? ref.id
    }
    return listing?.runs.find((run) => run.key === pane.ref)?.name ?? runName(ref.id)
  }
  return KIND_LABEL[pane.kind]
}

export function tabElementId(paneId: string): string {
  return `workspace-tab-${paneId}`
}

export function tabPanelId(paneId: string): string {
  return `workspace-tabpanel-${paneId}`
}

export const KIND_ICON: Record<PaneKind, IconName> = {
  chat: 'chat',
  terminal: 'terminal',
  run: 'terminal',
  browser: 'globe',
  new: 'plus',
  artifact: 'fileText',
}
