import { versionMismatch, type UpdaterSnapshot } from '../../shared/updater'

export const FAKE_SIDEBAR_UPDATE_VERSION = '0.2.0'

export type SidebarUpdate = {
  readonly version: string
  readonly target: 'app' | 'server'
}

type UpdateView = Pick<UpdaterSnapshot, 'status' | 'gate' | 'currentVersion' | 'server'>

function versionText(version: string): string | null {
  const trimmed = version.trim()
  return trimmed.length > 0 ? trimmed : null
}

function app(version: string): SidebarUpdate | null {
  const text = versionText(version)
  return text ? { version: text, target: 'app' } : null
}

export function nextSidebarUpdate(
  previous: SidebarUpdate | null,
  snapshot: UpdateView | null | undefined,
): SidebarUpdate | null {
  if (!snapshot || snapshot.gate.kind === 'forced') return null
  const { status, gate } = snapshot
  if (status.kind === 'ready' || status.kind === 'available' || status.kind === 'updating-server') {
    return app(status.version)
  }
  if (gate.kind === 'optional') return app(gate.latest)
  if (status.kind === 'downloading' && previous) return previous
  const mismatch = versionMismatch(snapshot.currentVersion, snapshot.server)
  if (!mismatch) return null
  return mismatch.behind === 'app'
    ? app(mismatch.server)
    : { version: mismatch.app, target: 'server' }
}

export function sidebarUpdate(snapshot: UpdateView | null | undefined): SidebarUpdate | null {
  return nextSidebarUpdate(null, snapshot)
}

export function sidebarUpdateLabel(update: SidebarUpdate): string {
  return update.target === 'server' ? `Maru Server ${update.version}` : update.version
}

export function fakeSidebarUpdate(search: string): (SidebarUpdate & { percent?: number }) | null {
  const params = new URLSearchParams(search)
  if (params.get('fake') !== '1') return null
  switch (params.get('fakeUpdate')) {
    case 'ready':
      return { version: FAKE_SIDEBAR_UPDATE_VERSION, target: 'app' }
    case 'downloading':
      return { version: FAKE_SIDEBAR_UPDATE_VERSION, target: 'app', percent: 58 }
    case 'server-behind':
      return { version: FAKE_SIDEBAR_UPDATE_VERSION, target: 'server' }
    default:
      return null
  }
}
