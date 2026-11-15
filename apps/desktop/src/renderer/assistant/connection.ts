import { useEffect, useState } from 'react'
import type { ConnectionState } from '../../shared/assistant'
import type {
  ConnectionApi,
  ConnectionSource,
  ConnectionView,
  TestResult,
} from '../../shared/connection'

export type Tone = 'ok' | 'pending' | 'error'

export type Pairing = { requestId: string | null; deviceId: string }

export type Summary = { tone: Tone; text: string; pairing?: Pairing }

export const PAIRING_TITLE = 'Waiting for approval on your Gateway'

/** The id prefix `openclaw devices list` shows, so the owner can match this device. */
export function shortDeviceCode(deviceId: string): string {
  return deviceId.slice(0, 8)
}

export function approveHint({ requestId, deviceId }: Pairing): { lead: string; command: string } {
  const code = shortDeviceCode(deviceId)
  return requestId
    ? {
        lead: `Approve device ${code} on the Gateway host:`,
        command: `openclaw devices approve ${requestId}`,
      }
    : {
        lead: `Find the request from device ${code} on the Gateway host:`,
        command: 'openclaw devices list',
      }
}

const AUTH_TEXT: Record<string, string> = {
  AUTH_TOKEN_MISSING: 'Authentication failed. The Gateway needs a token.',
  AUTH_TOKEN_MISMATCH: 'Authentication failed. The Gateway rejected the token.',
  AUTH_RATE_LIMITED: 'Authentication failed. Too many attempts, try again in a minute.',
  EDGE_ACCESS_REJECTED: 'Cloudflare Access rejected the request. Check the service token.',
}

export function statusSummary(status: ConnectionState): Summary {
  switch (status.kind) {
    case 'connected':
      return { tone: 'ok', text: `Connected to Gateway ${status.serverVersion}` }
    case 'connecting':
      return { tone: 'pending', text: 'Connecting…' }
    case 'reconnecting':
      return { tone: 'pending', text: 'Can’t reach the Gateway. Retrying…' }
    case 'pairing-required':
      return {
        tone: 'pending',
        text: PAIRING_TITLE,
        pairing: { requestId: status.requestId, deviceId: status.deviceId },
      }
    case 'unavailable':
      return {
        tone: 'error',
        text:
          AUTH_TEXT[status.reason] ??
          (status.reason.startsWith('AUTH_')
            ? `Authentication failed (${status.reason}).`
            : `Gateway unavailable: ${status.reason}`),
      }
  }
}

export function testSummary(result: TestResult): Summary {
  switch (result.kind) {
    case 'ok':
      return { tone: 'ok', text: `Connection works. Gateway ${result.serverVersion}.` }
    case 'auth-failed':
      return { tone: 'error', text: `Authentication failed. ${result.reason}` }
    case 'access-rejected':
      return { tone: 'error', text: `Access rejected. ${result.reason}` }
    case 'pairing-required':
      return statusSummary({
        kind: 'pairing-required',
        requestId: result.requestId,
        deviceId: result.deviceId,
      })
    case 'unreachable':
      return { tone: 'error', text: `Unreachable. ${result.reason}` }
    case 'invalid':
      return { tone: 'error', text: result.reason }
  }
}

export const SOURCE_LABEL: Record<ConnectionSource, string> = {
  saved: 'Saved in this app',
  env: 'From environment variables',
  'local-openclaw': 'From the local OpenClaw config',
  default: 'Default local Gateway',
}

export function useConnectionView(api: ConnectionApi | null): ConnectionView | null {
  const [view, setView] = useState<ConnectionView | null>(null)
  useEffect(() => {
    if (!api) return
    let live = true
    const off = api.onChange((next) => setView(next))
    void api.get().then((next) => {
      if (live) setView(next)
    })
    return () => {
      live = false
      off()
    }
  }, [api])
  return view
}
