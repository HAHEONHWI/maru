import { describe, expect, it } from 'vitest'
import {
  describeUpdateStatus,
  disableReason,
  hasActiveAgentWork,
  parseUpdaterSettings,
  restartWithActiveWorkMessage,
  updateReadyNotice,
  UPDATER_DEFAULTS,
  updatesAllowed,
  type UpdateEligibility,
  type UpdateStatus,
} from './updater'

const packagedMacSigned: UpdateEligibility = {
  isPackaged: true,
  platform: 'darwin',
  isCodeSigned: true,
  isAppImage: false,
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

  it('allows Linux only as an AppImage', () => {
    const base: UpdateEligibility = {
      isPackaged: true,
      platform: 'linux',
      isCodeSigned: false,
      isAppImage: true,
    }
    expect(updatesAllowed(base)).toBe(true)
    expect(updatesAllowed({ ...base, isAppImage: false })).toBe(false)
    expect(disableReason({ ...base, isAppImage: false })).toBe('unsupported')
  })

  it('rejects other platforms', () => {
    expect(
      updatesAllowed({
        isPackaged: true,
        platform: 'win32',
        isCodeSigned: true,
        isAppImage: false,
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

  it('rejects a missing autoCheck flag', () => {
    expect(parseUpdaterSettings({})).toMatch(/Automatic update/)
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
  })

  it('warns before restarting over active work', () => {
    expect(restartWithActiveWorkMessage()).toMatch(/Agent runs are still active/)
  })
})
