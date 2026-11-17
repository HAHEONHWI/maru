import { planMemoryCleanup, type CleanupPlan } from '../../shared/memory-cleanup'
import type { MemoryType } from '../../shared/memory-layout'
import type { EpisodicRetention } from '../../shared/memory-prefs'
import { deleteMemoryItem, listMemoryByType, readMemoryFile, type MemoryGateway } from './memory'

const SCAN_TYPES: MemoryType[] = [
  'profile',
  'facts',
  'episodic',
  'site',
  'work',
  'artifacts-code',
  'artifacts-logs',
  'artifacts-cache',
]

export type MemoryCleanupClock = {
  now(): number
  setTimeout(callback: () => void, ms: number): () => void
}

export type MemoryCleanupDeps = {
  gateway: () => MemoryGateway | null
  scopes: () => readonly string[]
  agentIds: () => readonly string[]
  clock: MemoryCleanupClock
  prefsForAgent?: (agentId: string) => { episodicRetention: EpisodicRetention }
  onAsk?: (agentId: string, reason: string) => void
  onReport?: (agentId: string, line: string) => void
  dreamingReady?: (agentId: string) => boolean
}

async function inventory(
  gateway: MemoryGateway,
  agentId: string,
): Promise<{ name: string; type: MemoryType; size: number; updatedAtMs: number | null }[]> {
  const files: { name: string; type: MemoryType; size: number; updatedAtMs: number | null }[] = []
  for (const type of SCAN_TYPES) {
    const listed = await listMemoryByType(gateway, agentId, type)
    for (const item of listed.items) {
      if (item.missing) continue
      files.push({
        name: item.name,
        type,
        size: item.size ?? 0,
        updatedAtMs: item.updatedAtMs,
      })
    }
  }
  return files
}

export async function runMemoryCleanupForAgent(
  gateway: MemoryGateway,
  agentId: string,
  scopes: readonly string[],
  opts: {
    prefsForAgent?: MemoryCleanupDeps['prefsForAgent']
    dreamingReady?: boolean
    nowMs?: number
    onAsk?: (reason: string) => void
    onReport?: (line: string) => void
    applyClears?: boolean
  } = {},
): Promise<CleanupPlan> {
  const prefs = opts.prefsForAgent?.(agentId) ?? { episodicRetention: 'never' as const }
  const files = await inventory(gateway, agentId)
  const plan = planMemoryCleanup({
    agentId,
    files,
    retention: prefs.episodicRetention,
    dreamingReady: opts.dreamingReady ?? false,
    nowMs: opts.nowMs,
  })

  for (const action of plan.actions) {
    if (action.kind === 'ask') {
      opts.onAsk?.(action.reason)
      continue
    }
    if (action.kind === 'report') {
      opts.onReport?.(action.line)
      continue
    }
    if (opts.applyClears === false) continue
    const current = await readMemoryFile(gateway, agentId, action.name)
    if ('error' in current) continue
    await deleteMemoryItem(
      gateway,
      {
        agentId,
        name: action.name,
        expectedHash: current.missing ? null : current.hash,
      },
      scopes,
    )
  }

  return plan
}

/**
 * Desktop-side daily timer (~04:00 local) plus optional immediate size checks.
 * True always-on GC still needs Gateway workspace file RPCs (spec 0020 gap).
 */
export function startMemoryCleanupScheduler(deps: MemoryCleanupDeps): () => void {
  let stopped = false
  let cancelTimer: (() => void) | null = null

  const scheduleNext = () => {
    if (stopped) return
    const now = deps.clock.now()
    const delay = delayUntilFourAm(now)
    cancelTimer = deps.clock.setTimeout(() => {
      void runAll()
      scheduleNext()
    }, delay)
  }

  const runAll = async () => {
    const gateway = deps.gateway()
    if (!gateway) return
    for (const agentId of deps.agentIds()) {
      const plan = await runMemoryCleanupForAgent(gateway, agentId, deps.scopes(), {
        prefsForAgent: deps.prefsForAgent,
        dreamingReady: deps.dreamingReady?.(agentId) ?? false,
        nowMs: deps.clock.now(),
        applyClears: true,
        onAsk: (reason) => deps.onAsk?.(agentId, reason),
        onReport: (line) => deps.onReport?.(agentId, line),
      })
      deps.onReport?.(agentId, `scheduled cleanup actions=${plan.actions.length}`)
    }
  }

  scheduleNext()

  return () => {
    stopped = true
    cancelTimer?.()
  }
}

/** Cheap on-write check: plan only; ask when over warn threshold. */
export async function checkMemorySizeOnWrite(
  gateway: MemoryGateway,
  agentId: string,
  opts: {
    nowMs?: number
    onAsk?: (reason: string) => void
  } = {},
): Promise<CleanupPlan> {
  const files = await inventory(gateway, agentId)
  const plan = planMemoryCleanup({
    agentId,
    files,
    retention: 'never',
    dreamingReady: false,
    nowMs: opts.nowMs,
  })
  for (const action of plan.actions) {
    if (action.kind === 'ask') opts.onAsk?.(action.reason)
  }
  return plan
}

function delayUntilFourAm(nowMs: number): number {
  const now = new Date(nowMs)
  const next = new Date(nowMs)
  next.setHours(4, 0, 0, 0)
  if (next.getTime() <= now.getTime()) next.setDate(next.getDate() + 1)
  return Math.max(1_000, next.getTime() - now.getTime())
}
