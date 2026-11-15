import type { BridgeStatus } from '@chaeyn/maru-openclaw-bridge/core'
import { describe, expect, it } from 'vitest'
import { probeGateway, type ProbeBridge } from './probe'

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
    })
    expect(bridge.closed).toBe(true)
  })

  it('reports an auth failure from the pause detail code', async () => {
    const error = named('BridgePausedError', { detailCode: 'AUTH_TOKEN_MISMATCH' })
    expect(await probeGateway(() => fakeBridge({ error }), DEVICE_ID)).toEqual({
      kind: 'auth-failed',
      reason: 'The Gateway rejected this token.',
    })
  })

  it('reports Access rejected from the EDGE_ACCESS_REJECTED pause detail', async () => {
    const error = named('BridgePausedError', { detailCode: 'EDGE_ACCESS_REJECTED' })
    expect(await probeGateway(() => fakeBridge({ error }), DEVICE_ID)).toEqual({
      kind: 'access-rejected',
      reason: 'Cloudflare Access rejected the request. Check the service token.',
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

  it('reports unreachable when the socket closes or nothing answers', async () => {
    const closed = fakeBridge({ status: { kind: 'reconnecting', code: 1006, reason: '' } })
    expect(await probeGateway(() => closed, DEVICE_ID)).toMatchObject({ kind: 'unreachable' })
    expect(closed.closed).toBe(true)
    expect(await probeGateway(() => fakeBridge('hang'), DEVICE_ID, 5)).toMatchObject({
      kind: 'unreachable',
      reason: expect.stringContaining('No answer') as string,
    })
  })

  it('reports an invalid setting when the bridge cannot be built', async () => {
    expect(
      await probeGateway(() => {
        throw new Error('bad url')
      }, DEVICE_ID),
    ).toEqual({ kind: 'invalid', reason: 'bad url' })
  })
})
