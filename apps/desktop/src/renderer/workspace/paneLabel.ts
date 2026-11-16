import type { PaneKind } from './splitTree'

const KIND_LABEL: Record<PaneKind, string> = {
  chat: 'Chat',
  terminal: 'Terminal',
  run: 'Run',
  browser: 'Browser',
  new: 'New pane',
}

/** Accessible name: kind, title, and location for terminals/runs (issue #115). */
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
