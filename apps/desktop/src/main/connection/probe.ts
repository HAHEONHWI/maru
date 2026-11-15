import type { Bridge } from '@chaeyn/maru-openclaw-bridge/core'
import type { TestResult } from '../../shared/connection'
import type { ConnectionProblem } from '../../shared/problems'
import { problemFromPause, problemFromStatus } from './problem'
import { canFallBackToApprovedScopes, scopeUpgradeFrom } from './scope-fallback'

export type ProbeBridge = Pick<Bridge, 'connect' | 'onStatus' | 'close'>

export const PROBE_TIMEOUT_MS = 8000

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

class ProblemError extends Error {
  constructor(readonly problem: ConnectionProblem) {
    super(problem.detail)
  }
}

// The bridge's error classes can load twice (source alias and built package), so match on shape.
function classify(error: unknown, deviceId: string): TestResult {
  if (error instanceof ProblemError) return { kind: 'failed', problem: error.problem }
  const fields = (error ?? {}) as {
    name?: unknown
    detailCode?: unknown
    reason?: unknown
    requestId?: unknown
    deviceId?: unknown
  }
  if (fields.name === 'PairingRequiredError') {
    return {
      kind: 'pairing-required',
      requestId: typeof fields.requestId === 'string' ? fields.requestId : null,
      deviceId: typeof fields.deviceId === 'string' ? fields.deviceId : deviceId,
    }
  }
  if (fields.name === 'BridgePausedError') {
    const detailCode = typeof fields.detailCode === 'string' ? fields.detailCode : null
    const reason = typeof fields.reason === 'string' ? fields.reason : messageOf(error)
    return { kind: 'failed', problem: problemFromPause(detailCode, reason) }
  }
  return { kind: 'failed', problem: { code: 'unreachable', detail: messageOf(error) } }
}

/** Opens a throwaway connection with the given settings and reports how it went. */
export async function probeGateway(
  createBridge: () => ProbeBridge,
  deviceId: string,
  timeoutMs = PROBE_TIMEOUT_MS,
): Promise<TestResult> {
  let bridge: ProbeBridge
  try {
    bridge = createBridge()
  } catch (error) {
    return { kind: 'failed', problem: { code: 'invalid-config', detail: messageOf(error) } }
  }
  const controller = new AbortController()
  const timer = setTimeout(
    () =>
      controller.abort(
        new ProblemError({
          code: 'timeout',
          detail: `No answer within ${String(timeoutMs / 1000)} s.`,
        }),
      ),
    timeoutMs,
  )
  const off = bridge.onStatus((status) => {
    if (status.kind === 'reconnecting')
      controller.abort(new ProblemError(problemFromStatus(status)))
  })
  try {
    const info = await bridge.connect({ signal: controller.signal })
    return { kind: 'ok', serverVersion: info.serverVersion, scopes: info.scopes }
  } catch (error) {
    return classify(error, deviceId)
  } finally {
    clearTimeout(timer)
    off()
    await bridge.close().catch(() => undefined)
  }
}

/**
 * Tries a full-scope connect first. On pairing-required with saved approved scopes,
 * retries with those scopes so Test / `--diag` match the live assistant fallback.
 */
export async function probeGatewayWithScopeFallback(opts: {
  createFull: () => ProbeBridge
  createApproved: (scopes: readonly string[]) => ProbeBridge
  approvedScopes: readonly string[] | null
  deviceId: string
  timeoutMs?: number
}): Promise<TestResult> {
  const { deviceId, timeoutMs } = opts
  const full = await probeGateway(opts.createFull, deviceId, timeoutMs)
  if (full.kind !== 'pairing-required') return full
  const approved = opts.approvedScopes
  if (!canFallBackToApprovedScopes(approved)) return full
  const reduced = await probeGateway(() => opts.createApproved(approved), deviceId, timeoutMs)
  if (reduced.kind !== 'ok') return full
  return {
    kind: 'ok',
    serverVersion: reduced.serverVersion,
    scopes: reduced.scopes?.length ? reduced.scopes : approved,
    scopeUpgrade: scopeUpgradeFrom(approved, full.requestId),
  }
}
