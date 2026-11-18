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
  feedUrl: string | null
  emit(event: string, ...args: unknown[]): void
} {
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>()
  const auto: AutoUpdaterLike & {
    feedUrl: string | null
    emit(event: string, ...args: unknown[]): void
  } = {
    autoDownload: false,
    autoInstallOnAppQuit: false,
    allowPrerelease: false,
    allowDowngrade: false,
    feedUrl: null,
    setFeedURL(options) {
      auto.feedUrl =
        typeof options === 'string'
          ? options
          : typeof options === 'object' && options && 'url' in options
            ? String(options.url)
            : null
    },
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
  return auto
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
    auto.checkForUpdates = async () => {
      auto.emit('update-available', { version: '0.4.0' })
      auto.emit('download-progress', { percent: 40 })
      auto.emit('update-downloaded', { version: '0.4.0' })
      return null
    }
    const service = createUpdaterService({
      eligibility: signedMac,
      currentVersion: '0.3.0',
      settings: memorySettings(),
      createAutoUpdater: () => auto,
    })
    const seen: string[] = []
    service.onChange((snap) => seen.push(snap.status.kind))

    await service.check()

    expect(service.snapshot().status).toEqual({ kind: 'ready', version: '0.4.0' })
    expect(seen).toContain('checking')
    expect(seen).toContain('available')
    expect(seen).toContain('downloading')
    expect(seen).toContain('ready')

    service.restartToUpdate()
    expect(auto.quitAndInstall).toHaveBeenCalled()
  })

  it('maps a missing feed to an actionable message', async () => {
    const auto = fakeUpdater()
    auto.checkForUpdates = async () => {
      throw new Error('HttpError: 404 Not Found')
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
      message: expect.stringMatching(/releases\.maru\.chaeyn\.com/),
    })
  })

  it('skips automatic checks when the setting is off', async () => {
    const auto = fakeUpdater()
    const checkForUpdates = vi.spyOn(auto, 'checkForUpdates')
    const service = createUpdaterService({
      eligibility: signedMac,
      currentVersion: '0.3.0',
      settings: memorySettings({ autoCheck: false, channel: 'stable' }),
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

  it('points the Stable channel at desktop/latest without downgrade', async () => {
    const auto = fakeUpdater()
    const service = createUpdaterService({
      eligibility: signedMac,
      currentVersion: '0.7.0-nightly.12',
      settings: memorySettings(),
      createAutoUpdater: () => auto,
    })
    await service.check()
    expect(auto.feedUrl).toBe('https://releases.maru.chaeyn.com/desktop/latest')
    expect(auto.allowPrerelease).toBe(false)
    expect(auto.allowDowngrade).toBe(false)
  })

  it('points Nightly at desktop/nightly and allows prerelease builds', async () => {
    const auto = fakeUpdater()
    const service = createUpdaterService({
      eligibility: signedMac,
      currentVersion: '0.6.0',
      settings: memorySettings({ autoCheck: true, channel: 'nightly' }),
      createAutoUpdater: () => auto,
    })
    await service.check()
    expect(auto.feedUrl).toBe('https://releases.maru.chaeyn.com/desktop/nightly')
    expect(auto.allowPrerelease).toBe(true)
    expect(auto.allowDowngrade).toBe(false)
  })

  it('points Beta at desktop/beta without enabling downgrade', async () => {
    const auto = fakeUpdater()
    const service = createUpdaterService({
      eligibility: signedMac,
      currentVersion: '0.7.0-beta.2',
      settings: memorySettings({ autoCheck: true, channel: 'beta' }),
      createAutoUpdater: () => auto,
    })
    await service.check()
    expect(auto.feedUrl).toBe('https://releases.maru.chaeyn.com/desktop/beta')
    expect(auto.allowPrerelease).toBe(true)
    expect(auto.allowDowngrade).toBe(false)
  })

  it('re-checks when the channel changes without enabling downgrade', async () => {
    const auto = fakeUpdater()
    auto.checkForUpdates = async () => {
      auto.emit('update-not-available')
      return null
    }
    const checkForUpdates = vi.spyOn(auto, 'checkForUpdates')
    const service = createUpdaterService({
      eligibility: signedMac,
      currentVersion: '0.7.0-beta.2',
      settings: memorySettings({ autoCheck: false, channel: 'beta' }),
      createAutoUpdater: () => auto,
    })
    await service.check()
    checkForUpdates.mockClear()
    await service.saveSettings({ autoCheck: false, channel: 'stable' })
    // saveSettings kicks off check() without awaiting; flush the microtask queue.
    await Promise.resolve()
    await Promise.resolve()
    expect(auto.feedUrl).toBe('https://releases.maru.chaeyn.com/desktop/latest')
    expect(auto.allowDowngrade).toBe(false)
    expect(checkForUpdates).toHaveBeenCalled()
  })
})
