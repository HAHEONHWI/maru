/**
 * Per-bot memory/artifacts cleanup planner (spec 0020).
 * Never auto-deletes Profile, Facts, sites, work/, or artifacts/code/.
 */

import {
  MEMORY_CLEANUP_DEFAULTS,
  type EpisodicRetention,
  type MemoryCleanupThresholds,
} from './memory-prefs'
import { memoryTypeOfPath, type MemoryType } from './memory-layout'

export type CleanupCandidate = {
  readonly name: string
  readonly type: MemoryType
  readonly size: number
  readonly updatedAtMs: number | null
}

export type CleanupAction =
  | { readonly kind: 'clear'; readonly name: string; readonly reason: string }
  | {
      readonly kind: 'ask'
      readonly reason: string
      readonly names: readonly string[]
    }
  | { readonly kind: 'report'; readonly line: string }

export type CleanupPlan = {
  readonly agentId: string
  readonly actions: readonly CleanupAction[]
  readonly protectedSkipped: readonly string[]
  readonly gaps: readonly string[]
  readonly totalBytes: number
}

const PROTECTED: ReadonlySet<MemoryType> = new Set([
  'profile',
  'facts',
  'site',
  'work',
  'artifacts-code',
  'shared',
  'history',
])

const MS_DAY = 24 * 60 * 60 * 1000

export function retentionCutoffMs(retention: EpisodicRetention, nowMs: number): number | null {
  if (retention === 'never') return null
  const days = retention === '30' ? 30 : 90
  return nowMs - days * MS_DAY
}

export function planMemoryCleanup(input: {
  readonly agentId: string
  readonly files: readonly CleanupCandidate[]
  readonly retention: EpisodicRetention
  readonly thresholds?: MemoryCleanupThresholds
  readonly nowMs?: number
  /** True when a dreaming pass has completed since the last episodic GC. */
  readonly dreamingReady?: boolean
}): CleanupPlan {
  const thresholds = input.thresholds ?? MEMORY_CLEANUP_DEFAULTS
  const nowMs = input.nowMs ?? Date.now()
  const actions: CleanupAction[] = []
  const protectedSkipped: string[] = []
  const gaps: string[] = []

  const totalBytes = input.files.reduce((sum, file) => sum + Math.max(0, file.size), 0)

  const cacheFiles = input.files
    .filter((file) => file.type === 'artifacts-cache')
    .sort((a, b) => (a.updatedAtMs ?? 0) - (b.updatedAtMs ?? 0))
  const logFiles = input.files
    .filter((file) => file.type === 'artifacts-logs')
    .sort((a, b) => (a.updatedAtMs ?? 0) - (b.updatedAtMs ?? 0))
  const episodicFiles = input.files.filter((file) => file.type === 'episodic')

  if (cacheFiles.length === 0 && logFiles.length === 0) {
    gaps.push('cache/logs not visible via agents.files.list (Gateway allowlist)')
  }

  let cacheBytes = cacheFiles.reduce((sum, file) => sum + file.size, 0)
  for (const file of cacheFiles) {
    const unusedMs = file.updatedAtMs == null ? Number.POSITIVE_INFINITY : nowMs - file.updatedAtMs
    const unusedDays = unusedMs / MS_DAY
    if (unusedDays > thresholds.cacheUnusedDays || cacheBytes > thresholds.cacheMaxBytes) {
      actions.push({
        kind: 'clear',
        name: file.name,
        reason:
          unusedDays > thresholds.cacheUnusedDays
            ? `cache unused >${thresholds.cacheUnusedDays}d`
            : `cache over ${thresholds.cacheMaxBytes} bytes`,
      })
      cacheBytes -= file.size
    }
  }

  let logBytes = logFiles.reduce((sum, file) => sum + file.size, 0)
  for (const file of logFiles) {
    const ageMs = file.updatedAtMs == null ? 0 : nowMs - file.updatedAtMs
    const ageDays = ageMs / MS_DAY
    if (ageDays > thresholds.logsKeepDays || logBytes > thresholds.logsMaxBytes) {
      actions.push({
        kind: 'clear',
        name: file.name,
        reason:
          ageDays > thresholds.logsKeepDays
            ? `logs older than ${thresholds.logsKeepDays}d`
            : `logs over ${thresholds.logsMaxBytes} bytes`,
      })
      logBytes -= file.size
    }
  }

  const cutoff = retentionCutoffMs(input.retention, nowMs)
  if (cutoff !== null) {
    if (!input.dreamingReady) {
      actions.push({
        kind: 'report',
        line: 'Episodic retention deferred until after a dreaming pass.',
      })
    } else {
      for (const file of episodicFiles) {
        if (file.updatedAtMs != null && file.updatedAtMs < cutoff) {
          actions.push({
            kind: 'clear',
            name: file.name,
            reason: `episodic retention ${input.retention}d`,
          })
        }
      }
    }
  }

  for (const file of input.files) {
    if (PROTECTED.has(file.type)) protectedSkipped.push(file.name)
  }

  if (totalBytes > thresholds.botWarnBytes) {
    actions.push({
      kind: 'ask',
      reason: `Bot workspace is about ${totalBytes} bytes (warn at ${thresholds.botWarnBytes}).`,
      names: input.files.map((file) => file.name),
    })
  }

  const wouldTouchProtected = actions.some(
    (action) =>
      action.kind === 'clear' &&
      (() => {
        const type = memoryTypeOfPath(action.name)
        return type !== null && PROTECTED.has(type)
      })(),
  )
  if (wouldTouchProtected) {
    const names = actions
      .filter(
        (action): action is Extract<CleanupAction, { kind: 'clear' }> => action.kind === 'clear',
      )
      .map((action) => action.name)
      .filter((name) => {
        const type = memoryTypeOfPath(name)
        return type !== null && PROTECTED.has(type)
      })
    actions.push({
      kind: 'ask',
      reason: 'Cleanup would touch protected memory, work, or code paths.',
      names,
    })
  }

  const safeActions = actions.filter((action) => {
    if (action.kind !== 'clear') return true
    const type = memoryTypeOfPath(action.name)
    return type === 'artifacts-cache' || type === 'artifacts-logs' || type === 'episodic'
  })

  safeActions.push({
    kind: 'report',
    line: `cleanup agent=${input.agentId} cleared=${safeActions.filter((a) => a.kind === 'clear').length} bytes=${totalBytes}`,
  })

  return {
    agentId: input.agentId,
    actions: safeActions,
    protectedSkipped,
    gaps,
    totalBytes,
  }
}

export function nextLocalFourAm(nowMs: number, timeZone?: string): number {
  const now = new Date(nowMs)
  const tz = timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  // Build a Date for local 04:00 today in the given zone via formatting round-trip.
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
  const parts = Object.fromEntries(
    fmt
      .formatToParts(now)
      .filter((part) => part.type !== 'literal')
      .map((part) => [part.type, part.value]),
  )
  const year = Number(parts.year)
  const month = Number(parts.month)
  const day = Number(parts.day)
  const hour = Number(parts.hour)
  // Approximate: schedule 04:00 as UTC offset from the wall-clock date in local zone.
  const asUtc = Date.UTC(year, month - 1, day, 4, 0, 0)
  // Correct by the zone offset observed at `now`.
  const asUtcNow = Date.UTC(year, month - 1, day, hour, Number(parts.minute ?? '0'), 0)
  const offset = asUtcNow - nowMs
  let target = asUtc - offset
  if (target <= nowMs) target += MS_DAY
  return target
}
