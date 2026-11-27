import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  UPDATER_CHECK_INTERVAL_MS,
  UPDATER_DEFAULTS,
  type UpdateEligibility,
} from '../../shared/updater'
import type { JointClock, ServerPeer } from './joint'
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

    await expect(service.restartToUpdate()).resolves.toEqual({ ok: true })
    expect(auto.quitAndInstall).toHaveBeenCalled()
  })

  it('saves window state before it quits to install, even when saving fails', async () => {
    const auto = fakeUpdater()
    auto.checkForUpdates = async () => {
      auto.emit('update-downloaded', { version: '0.4.0' })
      return null
    }
    const order: string[] = []
    auto.quitAndInstall = vi.fn(() => {
      order.push('quit')
    })
    const service = createUpdaterService({
      eligibility: signedMac,
      currentVersion: '0.3.0',
      settings: memorySettings(),
      createAutoUpdater: () => auto,
      beforeRestart: async () => {
        order.push('save')
        throw new Error('disk full')
      },
    })
    await service.check()

    await expect(service.restartToUpdate()).resolves.toEqual({ ok: true })
    expect(order).toEqual(['save', 'quit'])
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

  it('points the Stable channel at desktop/0/latest without downgrade', async () => {
    const auto = fakeUpdater()
    const service = createUpdaterService({
      eligibility: signedMac,
      currentVersion: '0.7.0-nightly.12',
      settings: memorySettings(),
      createAutoUpdater: () => auto,
    })
    await service.check()
    expect(auto.feedUrl).toBe('https://releases.maru.chaeyn.com/desktop/0/latest')
    expect(auto.allowPrerelease).toBe(false)
    expect(auto.allowDowngrade).toBe(false)
  })

  it('points Nightly at desktop/0/nightly and allows prerelease builds', async () => {
    const auto = fakeUpdater()
    const service = createUpdaterService({
      eligibility: signedMac,
      currentVersion: '0.6.0',
      settings: memorySettings({ autoCheck: true, channel: 'nightly' }),
      createAutoUpdater: () => auto,
    })
    await service.check()
    expect(auto.feedUrl).toBe('https://releases.maru.chaeyn.com/desktop/0/nightly')
    expect(auto.allowPrerelease).toBe(true)
    expect(auto.allowDowngrade).toBe(false)
  })

  it('points Beta at desktop/0/beta without enabling downgrade', async () => {
    const auto = fakeUpdater()
    const service = createUpdaterService({
      eligibility: signedMac,
      currentVersion: '0.7.0-beta.2',
      settings: memorySettings({ autoCheck: true, channel: 'beta' }),
      createAutoUpdater: () => auto,
    })
    await service.check()
    expect(auto.feedUrl).toBe('https://releases.maru.chaeyn.com/desktop/0/beta')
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
    await Promise.resolve()
    await Promise.resolve()
    expect(auto.feedUrl).toBe('https://releases.maru.chaeyn.com/desktop/0/latest')
    expect(auto.allowDowngrade).toBe(false)
    expect(checkForUpdates).toHaveBeenCalled()
  })
})

afterEach(() => {
  vi.useRealTimers()
})

/** A server on `version` that moves to `target` when `update` succeeds. */
function fakePeer(version: string | null, fail?: string): ServerPeer & { calls: string[] } {
  let current = version
  const calls: string[] = []
  return {
    calls,
    version: async () => current,
    update: async (target) => {
      calls.push(target)
      if (fail) throw new Error(fail)
      current = target
    },
  }
}

const instantClock: JointClock = {
  now: (() => {
    let at = 0
    return () => (at += 1000)
  })(),
  sleep: async () => undefined,
}

function readyService(peer: ServerPeer) {
  const auto = fakeUpdater()
  auto.checkForUpdates = async () => {
    auto.emit('update-downloaded', { version: '0.4.0' })
    return null
  }
  const service = createUpdaterService({
    eligibility: signedMac,
    currentVersion: '0.3.0',
    settings: memorySettings(),
    createAutoUpdater: () => auto,
    peer,
    clock: instantClock,
  })
  return { auto, service }
}

describe('update timing', () => {
  it('checks on start, every 30 minutes, and on wake from sleep', async () => {
    vi.useFakeTimers()
    expect(UPDATER_CHECK_INTERVAL_MS).toBe(30 * 60 * 1000)
    const auto = fakeUpdater()
    const checkForUpdates = vi.fn(async () => {
      auto.emit('update-not-available')
      return null
    })
    auto.checkForUpdates = checkForUpdates
    let wake: () => void = () => undefined
    const service = createUpdaterService({
      eligibility: signedMac,
      currentVersion: '0.3.0',
      settings: memorySettings(),
      createAutoUpdater: () => auto,
      onResume: (listener) => {
        wake = listener
        return () => {
          wake = () => undefined
        }
      },
    })
    const stop = service.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(checkForUpdates).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(UPDATER_CHECK_INTERVAL_MS - 1)
    expect(checkForUpdates).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(checkForUpdates).toHaveBeenCalledTimes(2)
    wake()
    await vi.advanceTimersByTimeAsync(0)
    expect(checkForUpdates).toHaveBeenCalledTimes(3)
    stop()
    await vi.advanceTimersByTimeAsync(UPDATER_CHECK_INTERVAL_MS * 2)
    expect(checkForUpdates).toHaveBeenCalledTimes(3)
  })
})

describe('joint update', () => {
  it('updates the paired server first, then restarts the app', async () => {
    const peer = fakePeer('0.3.0')
    const { auto, service } = readyService(peer)
    await service.check()
    expect(service.snapshot().server).toBe('0.3.0')
    const kinds: string[] = []
    service.onChange((snap) => kinds.push(snap.status.kind))

    await expect(service.restartToUpdate()).resolves.toEqual({ ok: true })

    expect(peer.calls).toEqual(['0.4.0'])
    expect(kinds).toContain('updating-server')
    expect(service.snapshot().server).toBe('0.4.0')
    expect(auto.quitAndInstall).toHaveBeenCalledWith(false, true)
  })

  it('stops before the app restarts when the server update fails', async () => {
    const peer = fakePeer(
      '0.3.0',
      'The server update failed: no network. Maru Server keeps running 0.3.0.',
    )
    const { auto, service } = readyService(peer)
    await service.check()

    const outcome = await service.restartToUpdate()

    expect(outcome).toEqual({
      ok: false,
      message:
        'Maru Server did not update. The server update failed: no network. Maru Server keeps running 0.3.0. The app was not restarted.',
    })
    expect(auto.quitAndInstall).not.toHaveBeenCalled()
    expect(service.snapshot().server).toBe('0.3.0')
    expect(service.snapshot().status).toEqual({ kind: 'ready', version: '0.4.0' })
  })

  it('stops when the server does not come back on the new version', async () => {
    const peer: ServerPeer = { version: async () => '0.3.0', update: async () => undefined }
    const { auto, service } = readyService(peer)
    await service.check()

    const outcome = await service.restartToUpdate()

    expect(outcome.ok).toBe(false)
    expect(outcome.ok ? '' : outcome.message).toContain(
      'did not come back on 0.4.0, so it keeps 0.3.0',
    )
    expect(auto.quitAndInstall).not.toHaveBeenCalled()
  })

  it('restarts the app alone when no server answers or it is already current', async () => {
    for (const peer of [fakePeer(null), fakePeer('0.4.0')]) {
      const { auto, service } = readyService(peer)
      await service.check()
      await expect(service.restartToUpdate()).resolves.toEqual({ ok: true })
      expect(peer.calls).toEqual([])
      expect(auto.quitAndInstall).toHaveBeenCalled()
    }
  })

  it('checks at once when the server turns out to be ahead of the app', async () => {
    for (const [version, checks] of [
      ['0.4.0', 1],
      ['0.2.0', 0],
      ['0.3.0', 0],
    ] as const) {
      const { auto, service } = readyService(fakePeer(version))
      const checkForUpdates = vi.spyOn(auto, 'checkForUpdates')
      await service.refreshServer()
      await vi.waitFor(() => expect(checkForUpdates).toHaveBeenCalledTimes(checks))
      await service.refreshServer()
      expect(checkForUpdates).toHaveBeenCalledTimes(checks)
    }
  })

  it('brings a server that is behind to the app version', async () => {
    const peer = fakePeer('0.2.0')
    const service = createUpdaterService({
      eligibility: signedMac,
      currentVersion: '0.3.0',
      settings: memorySettings(),
      createAutoUpdater: fakeUpdater,
      peer,
      clock: instantClock,
    })
    await service.refreshServer()
    expect(service.snapshot().server).toBe('0.2.0')
    await expect(service.updateServer()).resolves.toEqual({ ok: true })
    expect(peer.calls).toEqual(['0.3.0'])
    expect(service.snapshot().server).toBe('0.3.0')
  })
})
