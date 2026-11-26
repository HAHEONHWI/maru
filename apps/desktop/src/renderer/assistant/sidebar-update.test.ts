import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { UpdateGate, UpdateStatus, UpdaterSnapshot } from '../../shared/updater'
import {
  FAKE_SIDEBAR_UPDATE_VERSION,
  fakeSidebarUpdate,
  nextSidebarUpdate,
  sidebarUpdate,
  sidebarUpdateLabel,
  type SidebarUpdate,
} from './sidebar-update'

function view(
  status: UpdateStatus,
  gate: UpdateGate = { kind: 'hidden' },
  server: string | null = null,
): Pick<UpdaterSnapshot, 'status' | 'gate' | 'currentVersion' | 'server'> {
  return { status, gate, currentVersion: '0.1.0', server }
}

/** The tooltip, or null when the button is hidden. */
function sidebarUpdateVersion(snapshot: Parameters<typeof sidebarUpdate>[0]): string | null {
  const update = sidebarUpdate(snapshot)
  return update ? sidebarUpdateLabel(update) : null
}

const app = (version: string): SidebarUpdate => ({ version, target: 'app' })

describe('sidebarUpdateVersion', () => {
  it('hides the button when there is no update', () => {
    expect(sidebarUpdateVersion(null)).toBeNull()
    expect(sidebarUpdateVersion(undefined)).toBeNull()
    expect(sidebarUpdateVersion(view({ kind: 'idle' }))).toBeNull()
    expect(sidebarUpdateVersion(view({ kind: 'not-available' }))).toBeNull()
    expect(sidebarUpdateVersion(view({ kind: 'checking' }))).toBeNull()
    expect(sidebarUpdateVersion(view({ kind: 'disabled', reason: 'dev' }))).toBeNull()
    expect(sidebarUpdateVersion(view({ kind: 'error', message: 'offline' }))).toBeNull()
  })

  it('shows the ready or available version', () => {
    expect(sidebarUpdateVersion(view({ kind: 'ready', version: '0.2.0' }))).toBe('0.2.0')
    expect(sidebarUpdateVersion(view({ kind: 'available', version: '0.2.1' }))).toBe('0.2.1')
    expect(sidebarUpdateVersion(view({ kind: 'updating-server', version: '0.2.2' }))).toBe('0.2.2')
  })

  it('shows the feed version for an optional update', () => {
    expect(
      sidebarUpdateVersion(
        view({ kind: 'idle' }, { kind: 'optional', latest: '0.3.0', text: 'Notes' }),
      ),
    ).toBe('0.3.0')
  })

  it('prefers the updater version over the feed version', () => {
    expect(
      sidebarUpdateVersion(
        view(
          { kind: 'ready', version: '0.2.4' },
          { kind: 'optional', latest: '0.2.0', text: 'Notes' },
        ),
      ),
    ).toBe('0.2.4')
  })

  it('stays hidden for a forced update', () => {
    expect(
      sidebarUpdateVersion(
        view({ kind: 'ready', version: '0.2.0' }, { kind: 'forced', latest: '0.2.0', text: 'Now' }),
      ),
    ).toBeNull()
  })

  it('keeps the last version while a download is in progress', () => {
    expect(nextSidebarUpdate(app('0.2.0'), view({ kind: 'downloading', percent: 40 }))).toEqual(
      app('0.2.0'),
    )
    expect(nextSidebarUpdate(null, view({ kind: 'downloading', percent: 40 }))).toBeNull()
    expect(
      nextSidebarUpdate(
        app('0.2.0'),
        view(
          { kind: 'downloading', percent: 10 },
          { kind: 'forced', latest: '0.2.0', text: 'Now' },
        ),
      ),
    ).toBeNull()
  })

  it('ignores a blank version', () => {
    expect(sidebarUpdateVersion(view({ kind: 'ready', version: '   ' }))).toBeNull()
  })

  it('offers an app update when the server is ahead', () => {
    expect(sidebarUpdate(view({ kind: 'not-available' }, undefined, '0.2.0'))).toEqual(app('0.2.0'))
    expect(sidebarUpdate(view({ kind: 'idle' }, undefined, '0.2.0'))).toEqual(app('0.2.0'))
  })

  it('offers a server update when the server is behind', () => {
    const update = sidebarUpdate(view({ kind: 'not-available' }, undefined, '0.0.9'))
    expect(update).toEqual({ version: '0.1.0', target: 'server' })
    expect(update && sidebarUpdateLabel(update)).toBe('Maru Server 0.1.0')
  })

  it('lets a known app update carry the server along', () => {
    expect(sidebarUpdate(view({ kind: 'ready', version: '0.2.0' }, undefined, '0.0.9'))).toEqual(
      app('0.2.0'),
    )
  })

  it('stays hidden when versions match, no server answers, or an update is forced', () => {
    expect(sidebarUpdate(view({ kind: 'not-available' }, undefined, '0.1.0'))).toBeNull()
    expect(sidebarUpdate(view({ kind: 'not-available' }, undefined, null))).toBeNull()
    expect(
      sidebarUpdate(
        view({ kind: 'idle' }, { kind: 'forced', latest: '0.2.0', text: 'Now' }, '0.0.9'),
      ),
    ).toBeNull()
  })
})

describe('fakeSidebarUpdate', () => {
  it('reads only the audit query', () => {
    expect(fakeSidebarUpdate('?fake=1&fakeUpdate=ready')).toEqual(app(FAKE_SIDEBAR_UPDATE_VERSION))
    expect(fakeSidebarUpdate('?fake=1&fakeUpdate=server-behind')).toEqual({
      version: FAKE_SIDEBAR_UPDATE_VERSION,
      target: 'server',
    })
    expect(fakeSidebarUpdate('?fakeUpdate=ready')).toBeNull()
    expect(fakeSidebarUpdate('?fake=1')).toBeNull()
    expect(fakeSidebarUpdate('')).toBeNull()
  })
})

describe('sidebar update styles', () => {
  it('uses the primary background tokens', () => {
    const css = readFileSync(new URL('./sidebar-update.css', import.meta.url), 'utf8')
    expect(css).toContain('var(--bg-primary)')
    expect(css).toContain('var(--text-inverted)')
    expect(css).not.toContain('--accent')
  })
})
