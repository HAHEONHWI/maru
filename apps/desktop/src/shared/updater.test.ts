import { describe, expect, it } from 'vitest'
import {
  describeUpdateStatus,
  disableReason,
  feedUrlForChannel,
  hasActiveAgentWork,
  isBetaBuild,
  isNightlyBuild,
  normalizeUpdateChannel,
  parseUpdaterSettings,
  restartWithActiveWorkMessage,
  updateReadyNotice,
  UPDATER_DEFAULTS,
  updaterFlagsForChannel,
  updatesAllowed,
  versionMismatch,
  versionMismatchText,
  type UpdateEligibility,
  type UpdateStatus,
} from './updater'

const packagedMacSigned: UpdateEligibility = {
  isPackaged: true,
  platform: 'darwin',
  isCodeSigned: true,
}

describe('updatesAllowed', () => {
  it('rejects unpackaged (dev) builds', () => {
    expect(updatesAllowed({ ...packagedMacSigned, isPackaged: false })).toBe(false)
    expect(disableReason({ ...packagedMacSigned, isPackaged: false })).toBe('dev')
  })

  it('rejects unsigned mac packages', () => {
    expect(updatesAllowed({ ...packagedMacSigned, isCodeSigned: false })).toBe(false)
    expect(disableReason({ ...packagedMacSigned, isCodeSigned: false })).toBe('unsigned')
  })

  it('allows signed mac packages', () => {
    expect(updatesAllowed(packagedMacSigned)).toBe(true)
    expect(disableReason(packagedMacSigned)).toBeNull()
  })

  it('rejects Linux', () => {
    const linux: UpdateEligibility = {
      isPackaged: true,
      platform: 'linux',
      isCodeSigned: false,
    }
    expect(updatesAllowed(linux)).toBe(false)
    expect(disableReason(linux)).toBe('unsupported')
  })

  it('rejects other platforms', () => {
    expect(
      updatesAllowed({
        isPackaged: true,
        platform: 'win32',
        isCodeSigned: true,
      }),
    ).toBe(false)
  })
})

describe('hasActiveAgentWork', () => {
  it('is false when nothing is running', () => {
    expect(hasActiveAgentWork({ assistantRunsRunning: false, workspaceRunsRunning: false })).toBe(
      false,
    )
  })

  it('is true for assistant or workspace runs', () => {
    expect(hasActiveAgentWork({ assistantRunsRunning: true, workspaceRunsRunning: false })).toBe(
      true,
    )
    expect(hasActiveAgentWork({ assistantRunsRunning: false, workspaceRunsRunning: true })).toBe(
      true,
    )
  })
})

describe('parseUpdaterSettings', () => {
  it('accepts the default shape', () => {
    expect(parseUpdaterSettings(UPDATER_DEFAULTS)).toEqual(UPDATER_DEFAULTS)
  })

  it('defaults a missing channel to Stable for older settings files', () => {
    expect(parseUpdaterSettings({ autoCheck: true })).toEqual({
      autoCheck: true,
      channel: 'stable',
    })
  })

  it('maps legacy Development channel ids to Nightly', () => {
    expect(parseUpdaterSettings({ autoCheck: true, channel: 'development' })).toEqual({
      autoCheck: true,
      channel: 'nightly',
    })
    expect(parseUpdaterSettings({ autoCheck: false, channel: 'dev' })).toEqual({
      autoCheck: false,
      channel: 'nightly',
    })
  })

  it('accepts Beta and Nightly', () => {
    expect(parseUpdaterSettings({ autoCheck: true, channel: 'beta' })).toEqual({
      autoCheck: true,
      channel: 'beta',
    })
    expect(parseUpdaterSettings({ autoCheck: true, channel: 'nightly' })).toEqual({
      autoCheck: true,
      channel: 'nightly',
    })
  })

  it('rejects a missing autoCheck flag', () => {
    expect(parseUpdaterSettings({})).toMatch(/Automatic update/)
  })

  it('rejects an unknown channel', () => {
    expect(parseUpdaterSettings({ autoCheck: true, channel: 'canary' })).toMatch(/channel/)
  })
})

describe('update channel policy', () => {
  it('maps Stable, Beta, and Nightly to their public feeds', () => {
    expect(feedUrlForChannel('stable')).toBe('https://releases.maru.chaeyn.com/desktop/0/latest')
    expect(feedUrlForChannel('beta')).toBe('https://releases.maru.chaeyn.com/desktop/0/beta')
    expect(feedUrlForChannel('nightly')).toBe('https://releases.maru.chaeyn.com/desktop/0/nightly')
  })

  it('never enables downgrade; Beta and Nightly allow prerelease', () => {
    expect(updaterFlagsForChannel('stable')).toEqual({
      allowPrerelease: false,
      allowDowngrade: false,
    })
    expect(updaterFlagsForChannel('beta')).toEqual({
      allowPrerelease: true,
      allowDowngrade: false,
    })
    expect(updaterFlagsForChannel('nightly')).toEqual({
      allowPrerelease: true,
      allowDowngrade: false,
    })
  })

  it('normalizes legacy Development ids', () => {
    expect(normalizeUpdateChannel('development')).toBe('nightly')
    expect(normalizeUpdateChannel('dev')).toBe('nightly')
    expect(normalizeUpdateChannel('stable')).toBe('stable')
    expect(normalizeUpdateChannel('other')).toBeNull()
  })

  it('detects CI Nightly and Beta build versions', () => {
    expect(isNightlyBuild('0.7.0-nightly.31')).toBe(true)
    expect(isNightlyBuild('0.5.0-dev.42')).toBe(true)
    expect(isNightlyBuild('0.7.0-beta.1')).toBe(false)
    expect(isNightlyBuild('0.7.0')).toBe(false)
    expect(isBetaBuild('0.7.0-beta.3')).toBe(true)
    expect(isBetaBuild('0.7.0-nightly.1')).toBe(false)
  })
})

describe('status copy', () => {
  it('names a ready update for the quiet notice', () => {
    const ready: UpdateStatus = { kind: 'ready', version: '0.4.0' }
    expect(updateReadyNotice(ready)).toBe('Restart to update')
    expect(describeUpdateStatus(ready)).toContain('0.4.0')
    expect(updateReadyNotice({ kind: 'idle' })).toBeNull()
  })

  it('explains disabled builds', () => {
    expect(describeUpdateStatus({ kind: 'disabled', reason: 'dev' })).toMatch(/development/)
    expect(describeUpdateStatus({ kind: 'disabled', reason: 'unsigned' })).toMatch(/unsigned/)
    expect(describeUpdateStatus({ kind: 'disabled', reason: 'unsupported' })).toMatch(/macOS/)
  })

  it('warns before restarting over active work', () => {
    expect(restartWithActiveWorkMessage()).toMatch(/Agent runs are still active/)
  })
})

describe('versionMismatch', () => {
  it('names the side that is behind', () => {
    const server = versionMismatch('0.3.0', '0.2.0')
    expect(server).toEqual({ behind: 'server', app: '0.3.0', server: '0.2.0' })
    expect(server && versionMismatchText(server)).toBe('Maru Server is 0.2.0. This app is 0.3.0.')
    const app = versionMismatch('0.2.0', '0.3.0')
    expect(app?.behind).toBe('app')
    expect(app && versionMismatchText(app)).toBe('This app is 0.2.0. Maru Server is 0.3.0.')
  })

  it('stays quiet when versions match or the server is unknown', () => {
    expect(versionMismatch('0.3.0', '0.3.0')).toBeNull()
    expect(versionMismatch('0.3.0', null)).toBeNull()
    expect(versionMismatch('0.3.0', 'unknown')).toBeNull()
  })

  it('describes the server step', () => {
    expect(describeUpdateStatus({ kind: 'updating-server', version: '0.4.0' })).toBe(
      'Updating Maru Server to 0.4.0…',
    )
  })
})
