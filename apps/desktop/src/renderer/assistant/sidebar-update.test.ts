import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { UpdateGate, UpdateStatus, UpdaterSnapshot } from '../../shared/updater'
import {
  FAKE_SIDEBAR_UPDATE_VERSION,
  fakeSidebarUpdateVersion,
  nextSidebarUpdateVersion,
  sidebarUpdateVersion,
} from './sidebar-update'

function view(
  status: UpdateStatus,
  gate: UpdateGate = { kind: 'hidden' },
): Pick<UpdaterSnapshot, 'status' | 'gate'> {
  return { status, gate }
}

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
    expect(nextSidebarUpdateVersion('0.2.0', view({ kind: 'downloading', percent: 40 }))).toBe(
      '0.2.0',
    )
    expect(nextSidebarUpdateVersion(null, view({ kind: 'downloading', percent: 40 }))).toBeNull()
    expect(
      nextSidebarUpdateVersion(
        '0.2.0',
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
})

describe('fakeSidebarUpdateVersion', () => {
  it('reads only the audit query', () => {
    expect(fakeSidebarUpdateVersion('?fake=1&fakeUpdate=ready')).toBe(FAKE_SIDEBAR_UPDATE_VERSION)
    expect(fakeSidebarUpdateVersion('?fakeUpdate=ready')).toBeNull()
    expect(fakeSidebarUpdateVersion('?fake=1')).toBeNull()
    expect(fakeSidebarUpdateVersion('')).toBeNull()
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
