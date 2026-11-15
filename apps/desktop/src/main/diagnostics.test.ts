import { describe, expect, it } from 'vitest'
import { diagnosticsReport, type DiagnosticsInput } from './diagnostics'

const TOKEN = 'synthetic-gateway-token-0123456789'
const CF_SECRET = 'synthetic-access-secret-abcdef'

const input = (extra: Partial<DiagnosticsInput> = {}): DiagnosticsInput => ({
  app: {
    version: '0.1.0',
    build: 'abc1234def56',
    platform: 'darwin',
    arch: 'arm64',
    electron: '45.3.2',
  },
  userData: '/Users/test-person/Library/Application Support/Maru',
  home: '/Users/test-person',
  migration: { from: null, copied: [] },
  connection: {
    url: 'wss://gateway.example.com',
    source: 'env',
    hasToken: true,
    hasCfAccess: true,
  },
  secureStorage: { available: true, reason: null },
  device: { id: 'a1b2c3d4e5f6', persistent: true, unsavedReason: null },
  status: {
    kind: 'reconnecting',
    retryInMs: null,
    problem: { code: 'dns', detail: 'getaddrinfo ENOTFOUND gateway.example.com' },
  },
  logTail: [`2026-11-15T12:00:00.000Z INFO  [connection] token ${TOKEN}`],
  secrets: [TOKEN, CF_SECRET],
  ...extra,
})

describe('diagnosticsReport', () => {
  it('states the build, settings source, storage, identity, and the concrete problem', () => {
    const text = diagnosticsReport(input())
    expect(text).toContain('Maru 0.1.0 (build abc1234def56) on darwin-arm64, Electron 45.3.2')
    expect(text).toContain('data folder: ~/Library/Application Support/Maru')
    expect(text).toContain('gateway url: wss://gateway.example.com (from env)')
    expect(text).toContain('gateway token set: yes')
    expect(text).toContain('secure storage: available')
    expect(text).toContain('device: a1b2c3d4, saved: yes')
    expect(text).toContain('status: reconnecting: Can’t find the Gateway host.')
    expect(text).toContain('(dns: getaddrinfo ENOTFOUND gateway.example.com)')
  })

  it('never contains a secret or the home folder', () => {
    const text = diagnosticsReport(input())
    expect(text).not.toContain(TOKEN)
    expect(text).not.toContain(CF_SECRET)
    expect(text).not.toContain('/Users/test-person')
  })

  it('reports why the identity is unsaved and how one connect attempt went', () => {
    const text = diagnosticsReport(
      input({
        secureStorage: { available: false, reason: 'secure storage did not answer within 10 s' },
        device: {
          id: 'a1b2c3d4e5f6',
          persistent: false,
          unsavedReason: 'secure storage did not answer within 10 s',
        },
        attempt: { kind: 'failed', problem: { code: 'access-rejected', detail: 'HTTP 403' } },
      }),
    )
    expect(text).toContain(
      'secure storage: unavailable (secure storage did not answer within 10 s)',
    )
    expect(text).toContain('saved: no (secure storage did not answer within 10 s)')
    expect(text).toContain('connect attempt: failed: Cloudflare Access rejected the request.')
  })

  it('reports approved scopes in use and a pending operator.admin upgrade', () => {
    const text = diagnosticsReport(
      input({
        status: {
          kind: 'connected',
          serverVersion: '2026.11.3',
          scopes: ['operator.read', 'operator.write', 'operator.approvals'],
          methods: [],
          scopeUpgrade: { requestId: 'req-9', missingScopes: ['operator.admin'] },
        },
        attempt: {
          kind: 'ok',
          serverVersion: '2026.11.3',
          scopes: ['operator.read', 'operator.write', 'operator.approvals'],
          scopeUpgrade: { requestId: 'req-9', missingScopes: ['operator.admin'] },
        },
      }),
    )
    expect(text).toContain('status: connected (Gateway 2026.11.3)')
    expect(text).toContain('scopes in use: operator.read operator.write operator.approvals')
    expect(text).toContain('pending scope upgrade: operator.admin (request req-9)')
    expect(text).toContain('connect attempt: ok (Gateway 2026.11.3)')
  })
})
