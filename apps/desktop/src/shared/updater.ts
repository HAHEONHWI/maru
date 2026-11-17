/**
 * Desktop auto-update types and pure policy (ADR 0011, spec 0014).
 * Main owns electron-updater; the renderer only sees this shape over the bridge.
 */

export const UPDATER_CHANNELS = {
  get: 'updater:get',
  settings: 'updater:settings',
  saveSettings: 'updater:save-settings',
  check: 'updater:check',
  restart: 'updater:restart',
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
  | { readonly kind: 'error'; readonly message: string }

export type UpdaterSettings = {
  /** When true, Maru checks the public R2 release feed on launch and every few hours. */
  readonly autoCheck: boolean
}

export const UPDATER_DEFAULTS: UpdaterSettings = {
  autoCheck: true,
}

/** How often automatic checks run after the first launch check. */
export const UPDATER_CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000

export type UpdaterSnapshot = {
  readonly status: UpdateStatus
  readonly settings: UpdaterSettings
  readonly currentVersion: string
  readonly allowed: boolean
}

export interface UpdaterApi {
  get(): Promise<UpdaterSnapshot>
  settings(): Promise<UpdaterSettings>
  saveSettings(settings: UpdaterSettings): Promise<UpdaterSettings>
  check(): Promise<UpdaterSnapshot>
  /** Applies a downloaded update. Quits the app. */
  restartToUpdate(): Promise<void>
  onChange(listener: (snapshot: UpdaterSnapshot) => void): () => void
}

export type UpdatePlatform = 'darwin' | 'linux' | 'win32' | string

export type UpdateEligibility = {
  readonly isPackaged: boolean
  readonly platform: UpdatePlatform
  /** macOS: Developer ID (or equivalent) verified. Ignored on other platforms. */
  readonly isCodeSigned: boolean
  /** Linux: running inside an AppImage (`APPIMAGE` set). */
  readonly isAppImage: boolean
}

/**
 * Dev and unsigned mac builds never talk to the update feed.
 * Linux updates only for AppImage (electron-updater's supported target here).
 */
export function updatesAllowed(env: UpdateEligibility): boolean {
  if (!env.isPackaged) return false
  if (env.platform === 'darwin') return env.isCodeSigned
  if (env.platform === 'linux') return env.isAppImage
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

/** True when restarting would interrupt live agent work. */
export function hasActiveAgentWork(probe: ActiveWorkProbe): boolean {
  return probe.assistantRunsRunning || probe.workspaceRunsRunning
}

export function parseUpdaterSettings(raw: unknown): UpdaterSettings | string {
  if (typeof raw !== 'object' || raw === null) return 'Updater settings are missing.'
  const { autoCheck } = raw as { autoCheck?: unknown }
  if (typeof autoCheck !== 'boolean') return 'Automatic update checks must be on or off.'
  return { autoCheck }
}

export function describeDisabledReason(reason: UpdaterDisableReason): string {
  switch (reason) {
    case 'dev':
      return 'This development build does not check for updates.'
    case 'unsigned':
      return 'This unsigned build does not check for updates.'
    case 'unsupported':
      return 'Automatic updates are only available for the macOS and Linux AppImage installs.'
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
