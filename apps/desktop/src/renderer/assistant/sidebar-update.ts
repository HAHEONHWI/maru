import type { UpdateGate, UpdateStatus, UpdaterSnapshot } from '../../shared/updater'

/** Version shown in fake mode (`?fake=1&fakeUpdate=ready`) for the UI audit. */
export const FAKE_SIDEBAR_UPDATE_VERSION = '0.2.0'

type UpdateView = {
  readonly status: UpdateStatus
  readonly gate: UpdateGate
}

function versionText(version: string): string | null {
  const trimmed = version.trim()
  return trimmed.length > 0 ? trimmed : null
}

/**
 * Version for the sidebar footer button, or null when the button stays hidden.
 * A forced update keeps its own screen. A download in progress keeps `previous`.
 */
export function nextSidebarUpdateVersion(
  previous: string | null,
  snapshot: UpdateView | null | undefined,
): string | null {
  if (!snapshot || snapshot.gate.kind === 'forced') return null
  if (
    snapshot.status.kind === 'ready' ||
    snapshot.status.kind === 'available' ||
    snapshot.status.kind === 'updating-server'
  ) {
    return versionText(snapshot.status.version)
  }
  if (snapshot.gate.kind === 'optional') return versionText(snapshot.gate.latest)
  if (snapshot.status.kind === 'downloading' && previous) return previous
  return null
}

export function sidebarUpdateVersion(
  snapshot: Pick<UpdaterSnapshot, 'status' | 'gate'> | null | undefined,
): string | null {
  return nextSidebarUpdateVersion(null, snapshot)
}

/** Audit query only. A normal launch never reads this. */
export function fakeSidebarUpdateVersion(search: string): string | null {
  const params = new URLSearchParams(search)
  if (params.get('fake') !== '1') return null
  if (params.get('fakeUpdate') !== 'ready') return null
  return FAKE_SIDEBAR_UPDATE_VERSION
}
