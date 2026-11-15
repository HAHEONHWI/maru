import { describe, expect, it } from 'vitest'
import { DEFAULT_GATEWAY_URL, gatewayConfig } from './config'

const file = (token: unknown) => () => JSON.stringify({ gateway: { auth: { token } } })

describe('gatewayConfig', () => {
  it('prefers the environment over the OpenClaw config file', () => {
    expect(
      gatewayConfig(
        { MARU_GATEWAY_URL: 'ws://gateway.test:1', OPENCLAW_GATEWAY_TOKEN: 'env-token' },
        file('file-token'),
      ),
    ).toEqual({ url: 'ws://gateway.test:1', token: 'env-token' })
  })

  it('falls back to the OpenClaw config token and the local URL', () => {
    expect(gatewayConfig({}, file('file-token'))).toEqual({
      url: DEFAULT_GATEWAY_URL,
      token: 'file-token',
    })
  })

  it('has no token when the config file is missing, malformed, or lacks one', () => {
    expect(gatewayConfig({}, () => null).token).toBeUndefined()
    expect(gatewayConfig({}, () => '{ not json').token).toBeUndefined()
    expect(gatewayConfig({}, file(42)).token).toBeUndefined()
  })
})
