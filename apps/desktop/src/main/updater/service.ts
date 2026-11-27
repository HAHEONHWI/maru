import type {
  UpdateChannel,
  UpdateEligibility,
  UpdateGate,
  UpdateStatus,
  UpdateRestart,
  UpdaterSettings,
  UpdaterSnapshot,
} from '../../shared/updater'
import {
  disableReason,
  feedUrlForChannel,
  UPDATE_GATE_HIDDEN,
  UPDATER_CHECK_INTERVAL_MS,
  UPDATER_DEFAULTS,
  updaterFlagsForChannel,
  updatesAllowed,
  versionMismatch,
} from '../../shared/updater'
import { decideFeed, type SupportManifest } from './feed'
import { realClock, updateServerTo, type JointClock, type ServerPeer } from './joint'
import type { UpdaterSettingsStore } from './settings'

export type AutoUpdaterLike = {
  autoDownload: boolean
  autoInstallOnAppQuit: boolean
  allowPrerelease: boolean
  allowDowngrade: boolean
  setFeedURL(options: string | { provider: 'generic'; url: string }): void
  checkForUpdates(): Promise<unknown>
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void
  on(event: string, listener: (...args: unknown[]) => void): void
  removeAllListeners(event?: string): void
}

export type UpdaterService = {
  snapshot(): UpdaterSnapshot
  settings(): Promise<UpdaterSettings>
  saveSettings(settings: UpdaterSettings): Promise<UpdaterSettings>
  check(): Promise<UpdaterSnapshot>
  restartToUpdate(): Promise<UpdateRestart>
  updateServer(): Promise<UpdateRestart>
  /**
   * Reads the paired server's version again, for example after it reconnects.
   * A server that is now ahead of the app starts an update check at once.
   */
  refreshServer(): Promise<void>
  start(): () => void
  onChange(listener: (snapshot: UpdaterSnapshot) => void): () => void
}

export type UpdaterServiceDeps = {
  eligibility: UpdateEligibility
  currentVersion: string
  settings: UpdaterSettingsStore
  createAutoUpdater: () => AutoUpdaterLike
  /** Reads `support.json` for the feed. Omitted in tests so they never touch the network. */
  readManifest?: (feedUrl: string) => Promise<SupportManifest | null>
  /** The paired server. Absent when the app has no server wiring (tests that do not need it). */
  peer?: ServerPeer
  clock?: JointClock
  /** Calls `listener` when the computer wakes from sleep. */
  onResume?: (listener: () => void) => () => void
  setIntervalFn?: typeof setInterval
  clearIntervalFn?: typeof clearInterval
  log?: (message: string, error?: unknown) => void
  /** Runs right before the app quits to install, so window state such as the open chat is on disk. */
  beforeRestart?: () => Promise<void>
}

type UpdateInfoLike = { version?: string }
type ProgressLike = { percent?: number }

export function createUpdaterService(deps: UpdaterServiceDeps): UpdaterService {
  const setIntervalFn = deps.setIntervalFn ?? setInterval
  const clearIntervalFn = deps.clearIntervalFn ?? clearInterval
  const log = deps.log ?? (() => {})

  let settingsCache: UpdaterSettings = { ...UPDATER_DEFAULTS }
  let status: UpdateStatus = initialStatus(deps.eligibility)
  let gate: UpdateGate = UPDATE_GATE_HIDDEN
  let server: string | null = null
  const listeners = new Set<(snapshot: UpdaterSnapshot) => void>()
  let updater: AutoUpdaterLike | null = null
  let timer: ReturnType<typeof setInterval> | null = null
  let checking = false

  const allowed = updatesAllowed(deps.eligibility)

  function snapshot(): UpdaterSnapshot {
    return {
      status,
      settings: settingsCache,
      currentVersion: deps.currentVersion,
      allowed,
      gate,
      server,
    }
  }

  function notify(): void {
    const view = snapshot()
    for (const listener of listeners) listener(view)
  }

  function publish(next: UpdateStatus): void {
    status = next
    const view = snapshot()
    for (const listener of listeners) listener(view)
  }

  function applyChannel(instance: AutoUpdaterLike, channel: UpdateChannel): void {
    const flags = updaterFlagsForChannel(channel)
    instance.setFeedURL({ provider: 'generic', url: feedUrlForChannel(channel) })
    instance.allowPrerelease = flags.allowPrerelease
    instance.allowDowngrade = flags.allowDowngrade
  }

  function attachUpdater(): AutoUpdaterLike | null {
    if (!allowed) return null
    if (updater) {
      applyChannel(updater, settingsCache.channel)
      return updater
    }
    try {
      updater = deps.createAutoUpdater()
      updater.autoDownload = true
      updater.autoInstallOnAppQuit = true
      applyChannel(updater, settingsCache.channel)
      updater.on('checking-for-update', () => {
        checking = true
        publish({ kind: 'checking' })
      })
      updater.on('update-available', (info) => {
        const version = versionOf(info)
        publish({ kind: 'available', version })
      })
      updater.on('update-not-available', () => {
        checking = false
        publish({ kind: 'not-available' })
      })
      updater.on('download-progress', (progress) => {
        const percent = percentOf(progress)
        publish({ kind: 'downloading', percent })
      })
      updater.on('update-downloaded', (info) => {
        checking = false
        publish({ kind: 'ready', version: versionOf(info) })
      })
      updater.on('error', (error) => {
        checking = false
        const message = error instanceof Error ? error.message : String(error)
        log('updater error', error)
        publish({ kind: 'error', message: friendlyError(message) })
      })
      return updater
    } catch (error) {
      log('could not create autoUpdater', error)
      publish({
        kind: 'error',
        message: 'Could not start the update service.',
      })
      return null
    }
  }

  async function refreshSettings(): Promise<UpdaterSettings> {
    settingsCache = await deps.settings.load()
    return settingsCache
  }

  async function refreshGate(): Promise<void> {
    if (!deps.readManifest) return
    let next: UpdateGate = UPDATE_GATE_HIDDEN
    try {
      const manifest = await deps.readManifest(feedUrlForChannel(settingsCache.channel))
      next = decideFeed(deps.currentVersion, manifest)
    } catch (error) {
      log('update manifest failed', error)
      next = UPDATE_GATE_HIDDEN
    }
    if (JSON.stringify(gate) === JSON.stringify(next)) return
    gate = next
    const view = snapshot()
    for (const listener of listeners) listener(view)
  }

  /** True when the server's version changed. */
  async function readServer(): Promise<boolean> {
    if (!deps.peer) return false
    const next = await deps.peer.version().catch(() => null)
    if (next === server) return false
    server = next
    notify()
    return true
  }

  async function refreshServer(): Promise<void> {
    const changed = await readServer()
    if (!changed || !allowed || !settingsCache.autoCheck || checking) return
    if (versionMismatch(deps.currentVersion, server)?.behind === 'app') void check()
  }

  async function check(): Promise<UpdaterSnapshot> {
    if (deps.peer) await readServer()
    if (!allowed) return snapshot()
    await refreshSettings()
    await refreshGate()
    if (status.kind === 'ready' || status.kind === 'updating-server') return snapshot()
    const instance = attachUpdater()
    if (!instance) return snapshot()
    if (checking) return snapshot()
    try {
      checking = true
      publish({ kind: 'checking' })
      await instance.checkForUpdates()
    } catch (error) {
      checking = false
      const message = error instanceof Error ? error.message : String(error)
      log('checkForUpdates failed', error)
      publish({ kind: 'error', message: friendlyError(message) })
    }
    return snapshot()
  }

  async function restartToUpdate(): Promise<UpdateRestart> {
    if (status.kind === 'updating-server') {
      return { ok: false, message: 'Maru Server is already updating.' }
    }
    if (status.kind !== 'ready') {
      throw new Error('No update is ready to install.')
    }
    const instance = attachUpdater()
    if (!instance) throw new Error('Updates are not available in this build.')
    const version = status.version
    if (deps.peer) {
      publish({ kind: 'updating-server', version })
      const outcome = await updateServerTo(deps.peer, version, deps.clock ?? realClock)
      await readServer()
      publish({ kind: 'ready', version })
      if (!outcome.ok)
        return { ok: false, message: `${outcome.message} The app was not restarted.` }
    }
    await deps.beforeRestart?.().catch((error: unknown) => {
      log('Could not save window state before restarting', error)
    })
    instance.quitAndInstall(false, true)
    return { ok: true }
  }

  async function updateServer(): Promise<UpdateRestart> {
    if (!deps.peer) return { ok: false, message: 'No Maru Server is paired.' }
    const outcome = await updateServerTo(deps.peer, deps.currentVersion, deps.clock ?? realClock)
    await readServer()
    return outcome
  }

  function start(): () => void {
    let cancelled = false
    const stopResume = deps.onResume?.(() => {
      if (allowed && settingsCache.autoCheck) void check()
      else void refreshServer()
    })
    void deps.settings.load().then((loaded) => {
      if (cancelled) return
      settingsCache = loaded
      for (const listener of listeners) listener(snapshot())
      if (!allowed || !loaded.autoCheck) return
      void check()
      timer = setIntervalFn(() => {
        if (settingsCache.autoCheck) void check()
      }, UPDATER_CHECK_INTERVAL_MS)
    })
    return () => {
      cancelled = true
      stopResume?.()
      if (timer) {
        clearIntervalFn(timer)
        timer = null
      }
      updater?.removeAllListeners()
      updater = null
    }
  }

  return {
    snapshot,
    async settings() {
      settingsCache = await deps.settings.load()
      return settingsCache
    },
    async saveSettings(next) {
      const previousChannel = settingsCache.channel
      settingsCache = await deps.settings.save(next)
      if (updater) applyChannel(updater, settingsCache.channel)
      for (const listener of listeners) listener(snapshot())
      const channelChanged = previousChannel !== settingsCache.channel
      if (allowed && (channelChanged || (settingsCache.autoCheck && status.kind === 'idle'))) {
        if (channelChanged && status.kind !== 'disabled' && status.kind !== 'ready') {
          checking = false
          status = { kind: 'idle' }
        }
        if (settingsCache.autoCheck || channelChanged) void check()
      }
      return settingsCache
    },
    check,
    restartToUpdate,
    updateServer,
    refreshServer,
    start,
    onChange(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

function initialStatus(eligibility: UpdateEligibility): UpdateStatus {
  const reason = disableReason(eligibility)
  if (reason) return { kind: 'disabled', reason }
  return { kind: 'idle' }
}

function versionOf(info: unknown): string {
  if (typeof info === 'object' && info !== null && 'version' in info) {
    const version = (info as UpdateInfoLike).version
    if (typeof version === 'string' && version.length > 0) return version
  }
  return 'unknown'
}

function percentOf(progress: unknown): number {
  if (typeof progress === 'object' && progress !== null && 'percent' in progress) {
    const percent = (progress as ProgressLike).percent
    if (typeof percent === 'number' && Number.isFinite(percent)) {
      return Math.max(0, Math.min(100, percent))
    }
  }
  return 0
}

function friendlyError(message: string): string {
  const lower = message.toLowerCase()
  if (lower.includes('404') || lower.includes('not found')) {
    return 'No update feed found on releases.maru.chaeyn.com yet.'
  }
  if (lower.includes('enotfound') || lower.includes('network') || lower.includes('econnrefused')) {
    return 'Could not reach the public release host to check for updates.'
  }
  return message
}

export function loadElectronAutoUpdater(): AutoUpdaterLike {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const mod = require('electron-updater') as { autoUpdater: AutoUpdaterLike }
  return mod.autoUpdater
}
