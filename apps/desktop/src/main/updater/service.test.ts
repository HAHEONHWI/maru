import { describe, expect, it, vi } from 'vitest'
import { UPDATER_DEFAULTS, type UpdateEligibility } from '../../shared/updater'
import { createUpdaterService, type AutoUpdaterLike } from './service'
import type { UpdaterSettingsStore } from './settings'

function memorySettings(
  initial = UPDATER_DEFAULTS,
): UpdaterSettingsStore & { value: typeof UPDATER_DEFAULTS } {
  const store = {
    value: { ...initial },
    async load() {
      return store.value
    },
    async save(settings: typeof UPDATER_DEFAULTS) {
      store.value = settings
      return settings
    },
  }
  return store
}

function fakeUpdater(): AutoUpdaterLike & {
  emit(event: string, ...args: unknown[]): void
} {
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>()
  return {
    autoDownload: false,
    autoInstallOnAppQuit: false,
    async checkForUpdates() {
      return null
    },
    quitAndInstall: vi.fn(),
    on(event, listener) {
      const set = listeners.get(event) ?? new Set()
      set.add(listener)
      listeners.set(event, set)
    },
    removeAllListeners(event) {
      if (event) listeners.delete(event)
      else listeners.clear()
    },
    emit(event, ...args) {
      for (const listener of listeners.get(event) ?? []) listener(...args)
    },
  }
}

const signedMac: UpdateEligibility = {
  isPackaged: true,
  platform: 'darwin',
  isCodeSigned: true,
  isAppImage: false,
}

describe('createUpdaterService', () => {
  it('stays disabled for unsigned builds and never creates autoUpdater', async () => {
    const createAutoUpdater = vi.fn()
    const service = createUpdaterService({
      eligibility: { ...signedMac, isCodeSigned: false },
      currentVersion: '0.3.0',
      settings: memorySettings(),
      createAutoUpdater,
    })
    expect(service.snapshot().status).toEqual({ kind: 'disabled', reason: 'unsigned' })
    expect(service.snapshot().allowed).toBe(false)
    await service.check()
    expect(createAutoUpdater).not.toHaveBeenCalled()
  })

  it('checks, downloads, and marks ready', async () => {
    const auto = fakeUpdater()
    const service = createUpdaterService({
      eligibility: signedMac,
      currentVersion: '0.3.0',
      settings: memorySettings(),
      createAutoUpdater: () => auto,
    })
    const seen: string[] = []
    service.onChange((snap) => seen.push(snap.status.kind))

    const checkPromise = service.check()
    auto.emit('update-available', { version: '0.4.0' })
    auto.emit('download-progress', { percent: 40 })
    auto.emit('update-downloaded', { version: '0.4.0' })
    await checkPromise

    expect(service.snapshot().status).toEqual({ kind: 'ready', version: '0.4.0' })
    expect(seen).toContain('checking')
    expect(seen).toContain('available')
    expect(seen).toContain('downloading')
    expect(seen).toContain('ready')

    service.restartToUpdate()
    expect(auto.quitAndInstall).toHaveBeenCalled()
  })

  it('maps private-repo auth errors to an actionable message', async () => {
    const auto = fakeUpdater()
    auto.checkForUpdates = async () => {
      throw new Error('HttpError: 401 Unauthorized')
    }
    const service = createUpdaterService({
      eligibility: signedMac,
      currentVersion: '0.3.0',
      settings: memorySettings(),
      createAutoUpdater: () => auto,
    })
    await service.check()
    expect(service.snapshot().status).toMatchObject({
      kind: 'error',
      message: expect.stringMatching(/GH_TOKEN|public/),
    })
  })

  it('skips automatic checks when the setting is off', async () => {
    const auto = fakeUpdater()
    const checkForUpdates = vi.spyOn(auto, 'checkForUpdates')
    const service = createUpdaterService({
      eligibility: signedMac,
      currentVersion: '0.3.0',
      settings: memorySettings({ autoCheck: false }),
      createAutoUpdater: () => auto,
      setIntervalFn: () => 1 as unknown as ReturnType<typeof setInterval>,
      clearIntervalFn: () => {},
    })
    const stop = service.start()
    await Promise.resolve()
    await Promise.resolve()
    expect(checkForUpdates).not.toHaveBeenCalled()
    stop()
  })
})
