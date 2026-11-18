import type { LocationId } from './runs'
import type { PackageManager, SetupProbeResult, SetupToolRow, ToolId } from './required-tools'

export const SETUP_CHANNELS = {
  snapshot: 'setup:snapshot',
  install: 'setup:install',
  dismiss: 'setup:dismiss',
  copy: 'setup:copy',
} as const

export interface SetupLocationView {
  readonly location: LocationId
  readonly label: string
  readonly probe: SetupProbeResult
  readonly rows: readonly SetupToolRowView[]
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
  /** True when local required tools are missing and the user has not dismissed. */
  readonly openOnLaunch: boolean
}

export type SetupInstallResult =
  { readonly ok: true; readonly stdout: string } | { readonly ok: false; readonly reason: string }

export interface SetupInstallInput {
  readonly location: LocationId
  readonly command: string
}

export interface SetupApi {
  snapshot(): Promise<SetupSnapshot>
  install(input: SetupInstallInput): Promise<SetupInstallResult>
  dismiss(): Promise<void>
  copy(text: string): Promise<void>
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
