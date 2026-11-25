import { compareReleaseVersions } from '@chaeyn/maru-protocol'

export const UPDATER_CHANNELS = {
  get: 'updater:get',
  settings: 'updater:settings',
  saveSettings: 'updater:save-settings',
  check: 'updater:check',
  restart: 'updater:restart',
  updateServer: 'updater:update-server',
  changed: 'updater:changed',
} as const

export type UpdaterDisableReason = 'dev' | 'unsigned' | 'unsupported'

export type UpdateStatus =
  | { readonly kind: 'idle' }
  | { readonly kind: 'disabled'; readonly reason: UpdaterDisableReason }
  | { readonly kind: 'checking' }
  | { readonly kind: 'available'; readonly version: string }
  | { readonly kind: 'not-available' }
  | { readonly kind: 'downloading'; readonly percent: number }
  | { readonly kind: 'ready'; readonly version: string }
  /** The app update is downloaded and the paired server installs the same version first. */
  | { readonly kind: 'updating-server'; readonly version: string }
  | { readonly kind: 'error'; readonly message: string }

export type UpdateChannel = 'stable' | 'beta' | 'nightly'

export type UpdaterSettings = {
  readonly autoCheck: boolean
  readonly channel: UpdateChannel
}

export const UPDATER_DEFAULTS: UpdaterSettings = {
  autoCheck: true,
  channel: 'stable',
}

export const UPDATE_FEED_BASE = 'https://releases.maru.chaeyn.com/desktop'

export const UPDATE_FEED_URLS: Record<UpdateChannel, string> = {
  stable: `${UPDATE_FEED_BASE}/0/latest`,
  beta: `${UPDATE_FEED_BASE}/0/beta`,
  nightly: `${UPDATE_FEED_BASE}/0/nightly`,
}

/** The desktop and the server both read the release feed this often (spec 0048). */
export const UPDATER_CHECK_INTERVAL_MS = 30 * 60 * 1000

/** What the release feed says about this install. A failed read stays hidden. */
export type UpdateGate =
  | { readonly kind: 'hidden' }
  | { readonly kind: 'optional'; readonly latest: string; readonly text: string }
  | { readonly kind: 'forced'; readonly latest: string; readonly text: string }

export const UPDATE_GATE_HIDDEN: UpdateGate = { kind: 'hidden' }

export type UpdaterSnapshot = {
  readonly status: UpdateStatus
  readonly settings: UpdaterSettings
  readonly currentVersion: string
  readonly allowed: boolean
  readonly gate: UpdateGate
  /** Release version of the paired server, or null when no server answered. */
  readonly server: string | null
}

/** What a joint update or a server update did. A failure leaves the app as it was. */
export type UpdateRestart = { readonly ok: true } | { readonly ok: false; readonly message: string }

export interface UpdaterApi {
  get(): Promise<UpdaterSnapshot>
  settings(): Promise<UpdaterSettings>
  saveSettings(settings: UpdaterSettings): Promise<UpdaterSettings>
  check(): Promise<UpdaterSnapshot>
  /** Updates the paired server to the downloaded version first, then restarts the app. */
  restartToUpdate(): Promise<UpdateRestart>
  /** Brings the paired server to this app's version. */
  updateServer(): Promise<UpdateRestart>
  onChange(listener: (snapshot: UpdaterSnapshot) => void): () => void
}

export type UpdatePlatform = 'darwin' | 'linux' | 'win32' | string

export type UpdateEligibility = {
  readonly isPackaged: boolean
  readonly platform: UpdatePlatform
  readonly isCodeSigned: boolean
}

export function updatesAllowed(env: UpdateEligibility): boolean {
  if (!env.isPackaged) return false
  if (env.platform === 'darwin') return env.isCodeSigned
  return false
}

export function disableReason(env: UpdateEligibility): UpdaterDisableReason | null {
  if (updatesAllowed(env)) return null
  if (!env.isPackaged) return 'dev'
  if (env.platform === 'darwin' && !env.isCodeSigned) return 'unsigned'
  return 'unsupported'
}

export type ActiveWorkProbe = {
  readonly assistantRunsRunning: boolean
  readonly workspaceRunsRunning: boolean
}

export function hasActiveAgentWork(probe: ActiveWorkProbe): boolean {
  return probe.assistantRunsRunning || probe.workspaceRunsRunning
}

export function isUpdateChannel(value: unknown): value is UpdateChannel {
  return value === 'stable' || value === 'beta' || value === 'nightly'
}

export function normalizeUpdateChannel(value: unknown): UpdateChannel | null {
  if (isUpdateChannel(value)) return value
  if (value === 'development' || value === 'dev') return 'nightly'
  return null
}

export function feedUrlForChannel(channel: UpdateChannel): string {
  return UPDATE_FEED_URLS[channel]
}

export function updaterFlagsForChannel(channel: UpdateChannel): {
  readonly allowPrerelease: boolean
  readonly allowDowngrade: boolean
} {
  return {
    allowPrerelease: channel === 'beta' || channel === 'nightly',
    allowDowngrade: false,
  }
}

export function isNightlyBuild(version: string): boolean {
  return /-nightly\.\d+/.test(version) || /-dev\.\d+/.test(version)
}

export function isBetaBuild(version: string): boolean {
  return /-beta\.\d+/.test(version)
}

export function parseUpdaterSettings(raw: unknown): UpdaterSettings | string {
  if (typeof raw !== 'object' || raw === null) return 'Updater settings are missing.'
  const { autoCheck, channel } = raw as { autoCheck?: unknown; channel?: unknown }
  if (typeof autoCheck !== 'boolean') return 'Automatic update checks must be on or off.'
  if (channel === undefined) return { autoCheck, channel: 'stable' }
  const normalized = normalizeUpdateChannel(channel)
  if (!normalized) return 'Update channel must be Stable, Beta, or Nightly.'
  return { autoCheck, channel: normalized }
}

export function describeDisabledReason(reason: UpdaterDisableReason): string {
  switch (reason) {
    case 'dev':
      return 'This development build does not check for updates.'
    case 'unsigned':
      return 'This unsigned build does not check for updates.'
    case 'unsupported':
      return 'Automatic updates are only available for the signed macOS install.'
  }
}

export function describeUpdateStatus(status: UpdateStatus): string {
  switch (status.kind) {
    case 'idle':
      return 'No update check yet.'
    case 'disabled':
      return describeDisabledReason(status.reason)
    case 'checking':
      return 'Checking for updates…'
    case 'available':
      return `Version ${status.version} is available. Downloading…`
    case 'not-available':
      return 'You are up to date.'
    case 'downloading':
      return `Downloading update… ${Math.round(status.percent)}%`
    case 'ready':
      return `Version ${status.version} is ready. Restart to update.`
    case 'updating-server':
      return `Updating Maru Server to ${status.version}…`
    case 'error':
      return status.message
  }
}

export function updateReadyNotice(status: UpdateStatus): string | null {
  if (status.kind !== 'ready') return null
  return 'Restart to update'
}

export function restartWithActiveWorkMessage(): string {
  return 'Agent runs are still active. Restarting now can interrupt them. Restart anyway?'
}

/** App and paired server on different releases, as the mismatch banner shows it. */
export type VersionMismatch = {
  readonly behind: 'server' | 'app'
  readonly app: string
  readonly server: string
}

export function versionMismatch(app: string, server: string | null): VersionMismatch | null {
  if (server === null) return null
  const order = compareReleaseVersions(app, server)
  if (order === null || order === 0) return null
  return { behind: order > 0 ? 'server' : 'app', app, server }
}

export function versionMismatchText(mismatch: VersionMismatch): string {
  if (mismatch.behind === 'server') {
    return `Maru Server is ${mismatch.server}. This app is ${mismatch.app}.`
  }
  return `This app is ${mismatch.app}. Maru Server is ${mismatch.server}.`
}
