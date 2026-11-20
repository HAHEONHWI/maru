import { useEffect, useState } from 'react'
import type { Agent, AssistantIndex, ConnectionState } from '../../shared/assistant'
import type {
  ConnectionApi,
  ConnectionSource,
  ConnectionView,
  MaruServerApi,
  MaruServerStatus,
  MaruServerView,
  TestResult,
} from '../../shared/connection'
import { PROBLEMS, type ConnectionProblem } from '../../shared/problems'

export type Tone = 'ok' | 'pending' | 'error'

export type Pairing = { requestId: string | null; deviceId: string }

/** `detail` is the raw cause and `action` the next step, both shown under `text`. */
export type Summary = {
  tone: Tone
  text: string
  detail?: string
  action?: string
  pairing?: Pairing
}

export function problemSummary(problem: ConnectionProblem, tone: Tone = 'error'): Summary {
  const { title, action } = PROBLEMS[problem.code]
  return { tone, text: title, detail: problem.detail, action }
}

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

export function scopeUpgradeSummary(
  status: Extract<ConnectionState, { kind: 'connected' }>,
): Summary | null {
  if (!status.scopeUpgrade) return null
  const id = status.scopeUpgrade.requestId ?? 'unknown'
  return {
    tone: 'pending',
    text: `Routine and memory editing need operator.admin approval — request ${id}`,
    action: 'Retry approval',
    pairing: undefined,
  }
}

export function statusSummary(status: ConnectionState): Summary {
  switch (status.kind) {
    case 'connected':
      return { tone: 'ok', text: `Connected to Gateway ${status.serverVersion}` }
    case 'connecting':
      return { tone: 'pending', text: 'Connecting…' }
    case 'reconnecting':
      return problemSummary(status.problem, 'pending')
    case 'pairing-required':
      return {
        tone: 'pending',
        text: PAIRING_TITLE,
        pairing: { requestId: status.requestId, deviceId: status.deviceId },
      }
    case 'unavailable':
      return problemSummary(status.problem)
  }
}

export function testSummary(result: TestResult): Summary {
  switch (result.kind) {
    case 'ok':
      return { tone: 'ok', text: `Connection works. Gateway ${result.serverVersion}.` }
    case 'pairing-required':
      return statusSummary({
        kind: 'pairing-required',
        requestId: result.requestId,
        deviceId: result.deviceId,
      })
    case 'failed':
      return problemSummary(result.problem)
    case 'invalid':
      return { tone: 'error', text: result.reason }
  }
}

export function maruServerSummary(status: MaruServerStatus): Summary {
  switch (status.kind) {
    case 'off':
      return { tone: 'pending', text: 'Off' }
    case 'connecting':
      return { tone: 'pending', text: 'Connecting…' }
    case 'connected':
      return { tone: 'ok', text: 'Connected' }
    case 'reconnecting':
      return {
        tone: 'pending',
        text: `Reconnecting in ${String(Math.max(1, Math.round(status.retryInMs / 1000)))} s`,
        detail: status.reason,
      }
    case 'refused':
      return { tone: 'error', text: status.reason }
  }
}

export type BotConnection =
  | { backend: 'gateway'; connected: boolean; connection: ConnectionState }
  | { backend: 'maru-server'; connected: boolean; status: MaruServerStatus }

export function botConnection(index: AssistantIndex, agent: Agent | null): BotConnection {
  if (agent?.backend === 'maru-server') {
    const status = index.server ?? { kind: 'off' }
    return { backend: 'maru-server', connected: status.kind === 'connected', status }
  }
  return {
    backend: 'gateway',
    connected: index.connection.kind === 'connected',
    connection: index.connection,
  }
}

export function serverOfflineSummary(status: MaruServerStatus): Summary | null {
  switch (status.kind) {
    case 'connected':
      return null
    case 'off':
      return { tone: 'error', text: 'Maru Server is not paired on this device.' }
    case 'connecting':
      return { tone: 'pending', text: 'Connecting to Maru Server…' }
    case 'reconnecting':
      return {
        tone: 'pending',
        text: 'Maru Server is offline. Reconnecting…',
        detail: status.reason,
      }
    case 'refused':
      return { tone: 'error', text: 'Maru Server refused this device.', detail: status.reason }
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

export function useMaruServerView(api: MaruServerApi): MaruServerView | null {
  const [view, setView] = useState<MaruServerView | null>(null)
  useEffect(() => {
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
