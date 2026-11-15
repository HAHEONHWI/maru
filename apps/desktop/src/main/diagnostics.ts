import type { ConnectionState } from '../shared/assistant'
import type { ConnectionSource, TestResult } from '../shared/connection'
import { describeProblem } from '../shared/problems'
import { redact } from './log'

export type DiagnosticsInput = {
  app: { version: string; build: string; platform: string; arch: string; electron: string }
  userData: string
  home: string
  migration: { from: string | null; copied: readonly string[] }
  connection: {
    url: string
    source: ConnectionSource
    hasToken: boolean
    hasCfAccess: boolean
  }
  secureStorage: { available: boolean; reason: string | null }
  device: { id: string; persistent: boolean; unsavedReason: string | null }
  status?: ConnectionState
  attempt?: TestResult
  logTail: readonly string[]
  secrets: readonly (string | undefined)[]
}

function scopesLine(scopes: readonly string[] | undefined): string | null {
  return scopes && scopes.length > 0 ? `scopes in use: ${scopes.join(' ')}` : null
}

function upgradeLine(upgrade: {
  requestId: string | null
  missingScopes: readonly string[]
}): string {
  const missing = upgrade.missingScopes.length > 0 ? upgrade.missingScopes.join(' ') : 'scopes'
  return `pending scope upgrade: ${missing} (request ${upgrade.requestId ?? 'unknown'})`
}

function statusLine(status: ConnectionState): string {
  switch (status.kind) {
    case 'connected':
      return `connected (Gateway ${status.serverVersion})`
    case 'connecting':
      return 'connecting'
    case 'pairing-required':
      return `pairing required (request ${status.requestId ?? 'unknown'}, device ${status.deviceId.slice(0, 8)})`
    case 'reconnecting':
    case 'unavailable':
      return `${status.kind}: ${describeProblem(status.problem)}`
  }
}

function attemptLine(result: TestResult): string {
  switch (result.kind) {
    case 'ok':
      return `ok (Gateway ${result.serverVersion})`
    case 'pairing-required':
      return `reached the Gateway; pairing required (request ${result.requestId ?? 'unknown'}, device ${result.deviceId.slice(0, 8)})`
    case 'failed':
      return `failed: ${describeProblem(result.problem)}`
    case 'invalid':
      return `invalid settings: ${result.reason}`
  }
}

const yesNo = (value: boolean) => (value ? 'yes' : 'no')

/** A plain-text report a user can paste into an issue. Holds no secrets and no home path. */
export function diagnosticsReport(input: DiagnosticsInput): string {
  const { app, connection, secureStorage, device } = input
  const lines = [
    `Maru ${app.version} (build ${app.build}) on ${app.platform}-${app.arch}, Electron ${app.electron}`,
    `data folder: ${input.userData}`,
    `migrated: ${input.migration.from ? `${input.migration.copied.join(', ')} from ${input.migration.from}` : 'nothing'}`,
    `gateway url: ${connection.url} (from ${connection.source})`,
    `gateway token set: ${yesNo(connection.hasToken)}`,
    `cloudflare access set: ${yesNo(connection.hasCfAccess)}`,
    `secure storage: ${secureStorage.available ? 'available' : `unavailable (${secureStorage.reason ?? 'no reason given'})`}`,
    `device: ${device.id.slice(0, 8)}, saved: ${device.persistent ? 'yes' : `no (${device.unsavedReason ?? 'no reason given'})`}`,
  ]
  if (input.status) {
    lines.push(`status: ${statusLine(input.status)}`)
    if (input.status.kind === 'connected') {
      const scopes = scopesLine(input.status.scopes)
      if (scopes) lines.push(scopes)
      if (input.status.scopeUpgrade) lines.push(upgradeLine(input.status.scopeUpgrade))
    }
  }
  if (input.attempt) {
    lines.push(`connect attempt: ${attemptLine(input.attempt)}`)
    if (input.attempt.kind === 'ok') {
      const scopes = scopesLine(input.attempt.scopes)
      if (scopes) lines.push(scopes)
      if (input.attempt.scopeUpgrade) lines.push(upgradeLine(input.attempt.scopeUpgrade))
    }
  }
  if (input.logTail.length > 0) lines.push('', 'recent log:', ...input.logTail)
  const text = redact(lines.join('\n'), input.secrets)
  return input.home ? text.split(input.home).join('~') : text
}
