import type { Bridge } from '@chaeyn/maru-openclaw-bridge/core'
import { EDGE_ACCESS_REJECTED } from '@chaeyn/maru-openclaw-bridge/core'
import type { TestResult } from '../../shared/connection'

export type ProbeBridge = Pick<Bridge, 'connect' | 'onStatus' | 'close'>

export const PROBE_TIMEOUT_MS = 8000

const AUTH_REASONS: Record<string, string> = {
  AUTH_TOKEN_MISSING: 'The Gateway needs a token.',
  AUTH_TOKEN_MISMATCH: 'The Gateway rejected this token.',
  AUTH_RATE_LIMITED: 'Too many failed attempts. Wait a minute and try again.',
}

export function authFailureReason(detailCode: string | null): string | null {
  if (!detailCode?.startsWith('AUTH_')) return null
  return AUTH_REASONS[detailCode] ?? `The Gateway refused the connection (${detailCode}).`
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

// The bridge's error classes can load twice (source alias and built package), so match on shape.
function classify(error: unknown, deviceId: string): TestResult {
  const fields = (error ?? {}) as {
    name?: unknown
    detailCode?: unknown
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
  const detailCode = typeof fields.detailCode === 'string' ? fields.detailCode : null
  if (detailCode === EDGE_ACCESS_REJECTED || fields.name === 'AccessRejectedError') {
    return {
      kind: 'access-rejected',
      reason: 'Cloudflare Access rejected the request. Check the service token.',
    }
  }
  const auth = authFailureReason(detailCode)
  if (auth) return { kind: 'auth-failed', reason: auth }
  return { kind: 'unreachable', reason: messageOf(error) }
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
    return { kind: 'invalid', reason: messageOf(error) }
  }
  const controller = new AbortController()
  const timer = setTimeout(
    () => controller.abort(new Error(`No answer within ${String(timeoutMs / 1000)} s.`)),
    timeoutMs,
  )
  const off = bridge.onStatus((status) => {
    if (status.kind === 'reconnecting') {
      controller.abort(
        new Error(
          status.reason || `Could not reach the Gateway (close code ${String(status.code)}).`,
        ),
      )
    }
  })
  try {
    const info = await bridge.connect({ signal: controller.signal })
    return { kind: 'ok', serverVersion: info.serverVersion }
  } catch (error) {
    return classify(error, deviceId)
  } finally {
    clearTimeout(timer)
    off()
    await bridge.close().catch(() => undefined)
  }
}
