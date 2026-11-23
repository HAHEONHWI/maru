import type { GetStartedOutcome, GetStartedPrefs } from './get-started'
import type { LocationId } from './runs'
import type { PackageManager, SetupProbeResult, SetupToolRow, ToolId } from './required-tools'

export const SETUP_CHANNELS = {
  snapshot: 'setup:snapshot',
  install: 'setup:install',
  dismiss: 'setup:dismiss',
  copy: 'setup:copy',
  serverInstall: 'setup:server-install',
  serverCancel: 'setup:server-cancel',
  serverProgress: 'setup:server-progress',
  getStarted: 'setup:get-started',
  closeGetStarted: 'setup:close-get-started',
  reopenGetStarted: 'setup:reopen-get-started',
} as const

export interface SetupServerView {
  readonly installed: boolean
  readonly version: string | null
}

export interface SetupLocationView {
  readonly location: LocationId
  readonly label: string
  readonly probe: SetupProbeResult
  readonly rows: readonly SetupToolRowView[]
  readonly server: SetupServerView
}

export interface SetupToolRowView {
  readonly id: ToolId
  readonly label: string
  readonly why: string
  readonly level: 'required' | 'optional'
  readonly present: boolean
  readonly command: string | null
  readonly needsHomebrew: boolean
}

export interface SetupSnapshot {
  readonly locations: readonly SetupLocationView[]
  readonly homebrewInstallCommand: string
  readonly openOnLaunch: boolean
  readonly pairedServer: string | null
}

export type SetupInstallResult =
  { readonly ok: true; readonly stdout: string } | { readonly ok: false; readonly reason: string }

export interface SetupInstallInput {
  readonly location: LocationId
  readonly command: string
}

export type ServerInstallOutcome =
  | { readonly kind: 'paired'; readonly url: string; readonly installed: boolean }
  | { readonly kind: 'already-paired'; readonly url: string; readonly installed: boolean }
  | { readonly kind: 'installed-remote'; readonly label: string; readonly installed: boolean }
  | { readonly kind: 'failed'; readonly reason: string }
  | { readonly kind: 'cancelled' }

export interface SetupServerApi {
  installServer(location: LocationId): Promise<ServerInstallOutcome>
  cancelServerInstall(): Promise<void>
  onServerInstallProgress(listener: (line: string) => void): () => void
}

export interface SetupApi extends SetupServerApi {
  snapshot(): Promise<SetupSnapshot>
  install(input: SetupInstallInput): Promise<SetupInstallResult>
  dismiss(): Promise<void>
  copy(text: string): Promise<void>
  getStarted?(): Promise<GetStartedPrefs>
  closeGetStarted?(outcome: GetStartedOutcome): Promise<GetStartedPrefs>
  reopenGetStarted?(): Promise<GetStartedPrefs>
}

export function toSetupToolRowView(row: SetupToolRow): SetupToolRowView {
  return {
    id: row.tool.id,
    label: row.tool.label,
    why: row.tool.why,
    level: row.tool.level,
    present: row.present,
    command: row.command,
    needsHomebrew: row.needsHomebrew,
  }
}

export type { PackageManager, SetupProbeResult }
