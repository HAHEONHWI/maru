import type { BridgeStatus } from '@chaeyn/maru-openclaw-bridge/core'
import { describe, expect, it } from 'vitest'
import { probeGateway, probeGatewayWithScopeFallback, type ProbeBridge } from './probe'

type Outcome = { connected: string } | { error: Error } | { status: BridgeStatus } | 'hang'

function fakeBridge(outcome: Outcome) {
  const listeners = new Set<(status: BridgeStatus) => void>()
  const bridge: ProbeBridge & { closed: boolean } = {
    closed: false,
    onStatus(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    connect({ signal } = {}) {
      return new Promise((resolve, reject) => {
        signal?.addEventListener('abort', () => reject(signal.reason as Error))
        if (outcome === 'hang') return
        if ('connected' in outcome) resolve({ scopes: [], serverVersion: outcome.connected })
        else if ('error' in outcome) reject(outcome.error)
        else for (const listener of listeners) listener(outcome.status)
      })
    },
    close() {
      bridge.closed = true
      return Promise.resolve()
    },
  }
  return bridge
}

const DEVICE_ID = 'local-device-id'

const named = (name: string, fields: object) => Object.assign(new Error(name), { name, ...fields })

describe('probeGateway', () => {
  it('reports ok and closes the throwaway bridge', async () => {
    const bridge = fakeBridge({ connected: '2026.11.3' })
    expect(await probeGateway(() => bridge, DEVICE_ID)).toEqual({
      kind: 'ok',
      serverVersion: '2026.11.3',
      scopes: [],
    })
    expect(bridge.closed).toBe(true)
  })

  it('reports an auth failure from the pause detail code', async () => {
    const error = named('BridgePausedError', {
      detailCode: 'AUTH_TOKEN_MISMATCH',
      reason: 'token mismatch',
    })
    expect(await probeGateway(() => fakeBridge({ error }), DEVICE_ID)).toEqual({
      kind: 'failed',
      problem: { code: 'gateway-auth-failed', detail: 'AUTH_TOKEN_MISMATCH: token mismatch' },
    })
  })

  it('reports Access rejected from the EDGE_ACCESS_REJECTED pause detail', async () => {
    const error = named('BridgePausedError', { detailCode: 'EDGE_ACCESS_REJECTED' })
    expect(await probeGateway(() => fakeBridge({ error }), DEVICE_ID)).toMatchObject({
      kind: 'failed',
      problem: { code: 'access-rejected' },
    })
  })

  it('reports pairing with the device the Gateway named, else this device', async () => {
    const fromGateway = named('PairingRequiredError', {
      requestId: 'req-1',
      deviceId: 'gateway-device',
    })
    expect(await probeGateway(() => fakeBridge({ error: fromGateway }), DEVICE_ID)).toEqual({
      kind: 'pairing-required',
      requestId: 'req-1',
      deviceId: 'gateway-device',
    })
    const anonymous = named('PairingRequiredError', { requestId: null, deviceId: null })
    expect(await probeGateway(() => fakeBridge({ error: anonymous }), DEVICE_ID)).toEqual({
      kind: 'pairing-required',
      requestId: null,
      deviceId: DEVICE_ID,
    })
  })

  it('reports why the socket closed, or a timeout when nothing answers', async () => {
    const closed = fakeBridge({
      status: {
        kind: 'reconnecting',
        code: 1006,
        reason: '',
        failure: {
          message: 'getaddrinfo ENOTFOUND gw.example.com',
          code: 'ENOTFOUND',
          httpStatus: null,
        },
      },
    })
    expect(await probeGateway(() => closed, DEVICE_ID)).toEqual({
      kind: 'failed',
      problem: { code: 'dns', detail: 'getaddrinfo ENOTFOUND gw.example.com' },
    })
    expect(closed.closed).toBe(true)
    expect(await probeGateway(() => fakeBridge('hang'), DEVICE_ID, 5)).toMatchObject({
      kind: 'failed',
      problem: { code: 'timeout', detail: expect.stringContaining('No answer') as string },
    })
  })

  it('reports an invalid setting when the bridge cannot be built', async () => {
    expect(
      await probeGateway(() => {
        throw new Error('bad url')
      }, DEVICE_ID),
    ).toEqual({ kind: 'failed', problem: { code: 'invalid-config', detail: 'bad url' } })
  })
})

describe('probeGatewayWithScopeFallback', () => {
  it('falls back to approved scopes when a full connect needs a scope upgrade', async () => {
    const approved = ['operator.read', 'operator.write', 'operator.approvals']
    const full = named('PairingRequiredError', { requestId: 'req-up', deviceId: DEVICE_ID })
    const result = await probeGatewayWithScopeFallback({
      createFull: () => fakeBridge({ error: full }),
      createApproved: (scopes) => {
        expect(scopes).toEqual(approved)
        return fakeBridge({ connected: '2026.11.3' })
      },
      approvedScopes: approved,
      deviceId: DEVICE_ID,
    })
    expect(result).toEqual({
      kind: 'ok',
      serverVersion: '2026.11.3',
      scopes: approved,
      scopeUpgrade: { requestId: 'req-up', missingScopes: ['operator.admin'] },
    })
  })

  it('keeps pairing-required when there are no approved scopes to fall back to', async () => {
    const full = named('PairingRequiredError', { requestId: 'req-1', deviceId: DEVICE_ID })
    expect(
      await probeGatewayWithScopeFallback({
        createFull: () => fakeBridge({ error: full }),
        createApproved: () => fakeBridge({ connected: '2026.11.3' }),
        approvedScopes: null,
        deviceId: DEVICE_ID,
      }),
    ).toEqual({ kind: 'pairing-required', requestId: 'req-1', deviceId: DEVICE_ID })
  })
})
