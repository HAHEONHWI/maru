import type { BridgeStatus, ConnectFailure } from '@chaeyn/maru-openclaw-bridge/core'
import { EDGE_ACCESS_REJECTED } from '@chaeyn/maru-openclaw-bridge/core'
import type { ConnectionProblem, ProblemCode } from '../../shared/problems'

const DNS_CODES = new Set(['ENOTFOUND', 'EAI_AGAIN', 'EAI_NONAME', 'EAI_FAIL'])
const TIMEOUT_CODES = new Set(['ETIMEDOUT', 'ESOCKETTIMEDOUT'])

function isTlsCode(code: string): boolean {
  return (
    code.startsWith('CERT_') ||
    code.startsWith('ERR_TLS_') ||
    code.startsWith('ERR_SSL_') ||
    code.includes('SELF_SIGNED') ||
    code.startsWith('UNABLE_TO_')
  )
}

function failureCode({ code, message, httpStatus }: ConnectFailure): ProblemCode {
  if (httpStatus === 401 || httpStatus === 403) return 'access-rejected'
  if (httpStatus !== null) return 'upgrade-rejected'
  if (message.startsWith('SECURITY ERROR')) return 'insecure-url'
  if (code === null) return 'unreachable'
  if (DNS_CODES.has(code)) return 'dns'
  if (TIMEOUT_CODES.has(code)) return 'timeout'
  if (isTlsCode(code)) return 'tls'
  return 'unreachable'
}

export function problemFromFailure(failure: ConnectFailure): ConnectionProblem {
  return { code: failureCode(failure), detail: failure.message }
}

/** Pause detail for a bridge Maru could not even create from the current settings. */
export const INVALID_CONFIG = 'MARU_INVALID_CONFIG'

export function problemFromPause(detailCode: string | null, reason: string): ConnectionProblem {
  if (detailCode === INVALID_CONFIG) return { code: 'invalid-config', detail: reason }
  if (detailCode === EDGE_ACCESS_REJECTED) return { code: 'access-rejected', detail: reason }
  const detail = detailCode ? `${detailCode}: ${reason}` : reason
  if (detailCode?.startsWith('AUTH_')) return { code: 'gateway-auth-failed', detail }
  return { code: 'gateway-refused', detail }
}

export type FailedStatus = Extract<BridgeStatus, { kind: 'reconnecting' | 'paused' | 'stopped' }>

export function problemFromStatus(status: FailedStatus): ConnectionProblem {
  switch (status.kind) {
    case 'reconnecting': {
      if (status.failure) return problemFromFailure(status.failure)
      const close = `close code ${String(status.code)}`
      return { code: 'closed', detail: status.reason ? `${close}: ${status.reason}` : close }
    }
    case 'paused':
      return problemFromPause(status.detailCode, status.reason)
    case 'stopped':
      return { code: 'closed', detail: 'the connection was stopped' }
  }
}
