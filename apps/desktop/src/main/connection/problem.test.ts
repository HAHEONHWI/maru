import { describe, expect, it } from 'vitest'
import { problemFromFailure, problemFromPause, problemFromStatus } from './problem'

const failure = (code: string | null, message = 'boom', httpStatus: number | null = null) => ({
  code,
  message,
  httpStatus,
})

describe('problemFromFailure', () => {
  it.each([
    ['ENOTFOUND', 'dns'],
    ['EAI_AGAIN', 'dns'],
    ['CERT_HAS_EXPIRED', 'tls'],
    ['ERR_TLS_CERT_ALTNAME_INVALID', 'tls'],
    ['DEPTH_ZERO_SELF_SIGNED_CERT', 'tls'],
    ['ETIMEDOUT', 'timeout'],
    ['ECONNREFUSED', 'unreachable'],
    ['EHOSTUNREACH', 'unreachable'],
    [null, 'unreachable'],
  ])('maps %s to %s', (code, expected) => {
    expect(problemFromFailure(failure(code, 'socket said no'))).toEqual({
      code: expected,
      detail: 'socket said no',
    })
  })

  it('names a rejected upgrade by its HTTP status', () => {
    expect(problemFromFailure(failure('UNAVAILABLE', 'rejected (HTTP 530)', 530))).toEqual({
      code: 'upgrade-rejected',
      detail: 'rejected (HTTP 530)',
    })
  })

  it('calls a 401 or 403 upgrade an Access rejection', () => {
    expect(problemFromFailure(failure('UNAVAILABLE', 'HTTP 403', 403)).code).toBe('access-rejected')
  })

  it('recognises the Gateway client’s plaintext refusal', () => {
    expect(
      problemFromFailure(
        failure(null, 'SECURITY ERROR: Cannot connect to "gw" over plaintext ws://.'),
      ).code,
    ).toBe('insecure-url')
  })
})

describe('problemFromPause', () => {
  it('maps Access and auth detail codes', () => {
    expect(problemFromPause('EDGE_ACCESS_REJECTED', 'x').code).toBe('access-rejected')
    expect(problemFromPause('AUTH_TOKEN_MISMATCH', 'token mismatch')).toEqual({
      code: 'gateway-auth-failed',
      detail: 'AUTH_TOKEN_MISMATCH: token mismatch',
    })
  })

  it('keeps any other refusal with its detail code', () => {
    expect(problemFromPause('PROTOCOL_MISMATCH', 'too old')).toEqual({
      code: 'gateway-refused',
      detail: 'PROTOCOL_MISMATCH: too old',
    })
  })
})

describe('problemFromStatus', () => {
  it('prefers the failure that caused a reconnect over the close code', () => {
    expect(
      problemFromStatus({
        kind: 'reconnecting',
        code: 1006,
        reason: '',
        failure: failure('ENOTFOUND', 'getaddrinfo ENOTFOUND gateway.example.com'),
      }),
    ).toEqual({ code: 'dns', detail: 'getaddrinfo ENOTFOUND gateway.example.com' })
  })

  it('reports a dropped connection with its close code and reason', () => {
    expect(
      problemFromStatus({ kind: 'reconnecting', code: 1012, reason: 'restart', failure: null }),
    ).toEqual({ code: 'closed', detail: 'close code 1012: restart' })
    expect(
      problemFromStatus({ kind: 'reconnecting', code: 1006, reason: '', failure: null }),
    ).toEqual({ code: 'closed', detail: 'close code 1006' })
  })
})
