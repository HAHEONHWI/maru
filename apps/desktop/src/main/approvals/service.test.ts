import type { ApprovalEvent, BridgeStatus, PendingApproval } from '@chaeyn/maru-openclaw-bridge'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ApprovalRequest, ApprovalsSnapshot } from '../../shared/approvals'
import type { AuditRecord } from './audit'
import { createApprovalsService, type ApprovalsBridge } from './service'

const NOW = Date.UTC(2026, 10, 15, 9, 0, 0)

const approval = (id: string, overrides: Partial<PendingApproval> = {}): PendingApproval => ({
  id,
  kind: 'exec',
  title: 'npm test',
  agentId: 'test-agent',
  sessionKey: 'agent:test-agent:main',
  detail: null,
  target: '/tmp/project',
  severity: null,
  createdAtMs: NOW,
  expiresAtMs: NOW + 600_000,
  ...overrides,
})

const asRequest = ({ title, ...rest }: PendingApproval): ApprovalRequest => ({
  ...rest,
  action: title,
})

type ResolveInput = Parameters<ApprovalsBridge['resolveApproval']>[0]

interface FakeGateway {
  listed: PendingApproval[]
  listError: Error | null
  resolveCalls: ResolveInput[]
  onResolve: ApprovalsBridge['resolveApproval']
}

function setup() {
  let status: BridgeStatus = { kind: 'connecting' }
  const statusListeners = new Set<(status: BridgeStatus) => void>()
  const approvalListeners = new Set<(event: ApprovalEvent) => void>()
  const gateway: FakeGateway = {
    listed: [],
    listError: null,
    resolveCalls: [],
    onResolve: () => Promise.resolve({ applied: true }),
  }
  const bridge: ApprovalsBridge = {
    get status() {
      return status
    },
    onStatus: (listener) => {
      statusListeners.add(listener)
      return () => statusListeners.delete(listener)
    },
    onApproval: (listener) => {
      approvalListeners.add(listener)
      return () => approvalListeners.delete(listener)
    },
    listApprovals: () =>
      gateway.listError ? Promise.reject(gateway.listError) : Promise.resolve([...gateway.listed]),
    resolveApproval: (input) => {
      gateway.resolveCalls.push(input)
      return gateway.onResolve(input)
    },
  }
  const audited: AuditRecord[] = []
  const notified: ApprovalRequest[] = []
  const service = createApprovalsService({
    bridge,
    audit: (record) => audited.push(record),
    notify: (request) => notified.push(request),
  })
  const snapshots: ApprovalsSnapshot[] = []
  service.onChange((snapshot) => snapshots.push(snapshot))
  const setStatus = (next: BridgeStatus) => {
    status = next
    for (const listener of statusListeners) listener(next)
  }
  const emit = (event: ApprovalEvent) => {
    for (const listener of approvalListeners) listener(event)
  }
  const connect = async () => {
    setStatus({
      kind: 'connected',
      scopes: ['operator.approvals'],
      methods: [],
      serverVersion: '2026.11.3',
    })
    await flush()
  }
  const outcomes = () => audited.map(({ id, decision, by }) => ({ id, decision, by }))
  return { service, gateway, audited, notified, snapshots, setStatus, emit, connect, outcomes }
}

const flush = () => new Promise<void>((resolve) => setImmediate(resolve))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  vi.setSystemTime(NOW)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('approvals service', () => {
  it('loads pending approvals when the Gateway connects, without notifying', async () => {
    const t = setup()
    t.gateway.listed = [approval('e1')]
    expect(t.service.snapshot()).toEqual({ link: { state: 'connecting' }, pending: [] })
    await t.connect()
    expect(t.service.snapshot()).toEqual({
      link: { state: 'connected' },
      pending: [asRequest(approval('e1'))],
    })
    expect(t.notified).toEqual([])
  })

  it('publishes and notifies a live request once', async () => {
    const t = setup()
    await t.connect()
    t.emit({ type: 'requested', approval: approval('e1') })
    t.emit({ type: 'requested', approval: approval('e1') })
    expect(t.notified).toEqual([asRequest(approval('e1'))])
    expect(t.snapshots.at(-1)?.pending).toEqual([asRequest(approval('e1'))])
  })

  it('approves once through the Gateway and audits it as decided by Maru', async () => {
    const t = setup()
    await t.connect()
    t.emit({ type: 'requested', approval: approval('e1') })
    await expect(t.service.resolve('e1', 'allow-once')).resolves.toEqual({ ok: true })
    t.emit({ type: 'resolved', id: 'e1', kind: 'exec', decision: 'allow-once' })
    expect(t.gateway.resolveCalls).toEqual([{ id: 'e1', kind: 'exec', decision: 'allow-once' }])
    expect(t.audited).toEqual([
      {
        ts: '2026-11-15T09:00:00.000Z',
        id: 'e1',
        kind: 'exec',
        decision: 'allow-once',
        by: 'maru',
      },
    ])
    expect(t.service.snapshot().pending).toEqual([])
  })

  it('credits Maru when the resolved event arrives before the RPC reply', async () => {
    const t = setup()
    await t.connect()
    t.emit({ type: 'requested', approval: approval('p1', { kind: 'plugin' }) })
    t.gateway.onResolve = ({ id, kind, decision }) => {
      t.emit({ type: 'resolved', id, kind, decision })
      return Promise.resolve({ applied: true })
    }
    await expect(t.service.resolve('p1', 'deny')).resolves.toEqual({ ok: true })
    expect(t.outcomes()).toEqual([{ id: 'p1', decision: 'deny', by: 'maru' }])
  })

  it('credits another client for decisions Maru did not make', async () => {
    const t = setup()
    await t.connect()
    t.emit({ type: 'requested', approval: approval('e1') })
    t.emit({ type: 'resolved', id: 'e1', kind: 'exec', decision: 'allow-always' })
    expect(t.outcomes()).toEqual([{ id: 'e1', decision: 'allow-always', by: 'other-client' }])
  })

  it('rejects allow-always, unknown decisions, and unknown ids without calling the Gateway', async () => {
    const t = setup()
    await t.connect()
    t.emit({ type: 'requested', approval: approval('e1') })
    await expect(t.service.resolve('e1', 'allow-always')).resolves.toMatchObject({
      ok: false,
      reason: 'failed',
    })
    await expect(t.service.resolve('e1', { decision: 'deny' })).resolves.toMatchObject({
      ok: false,
      reason: 'failed',
    })
    await expect(t.service.resolve('e9', 'deny')).resolves.toEqual({
      ok: false,
      reason: 'not-pending',
    })
    await expect(t.service.resolve(42, 'deny')).resolves.toEqual({
      ok: false,
      reason: 'not-pending',
    })
    expect(t.gateway.resolveCalls).toEqual([])
    expect(t.service.snapshot().pending).toHaveLength(1)
  })

  it('refuses a second decision while the first is in flight', async () => {
    const t = setup()
    await t.connect()
    t.emit({ type: 'requested', approval: approval('e1') })
    const first = t.service.resolve('e1', 'deny')
    await expect(t.service.resolve('e1', 'allow-once')).resolves.toEqual({
      ok: false,
      reason: 'not-pending',
    })
    await expect(first).resolves.toEqual({ ok: true })
    expect(t.gateway.resolveCalls).toHaveLength(1)
  })

  it('reports already-resolved and waits for the resolved event to drop the request', async () => {
    const t = setup()
    await t.connect()
    t.emit({ type: 'requested', approval: approval('e1') })
    t.gateway.onResolve = () => Promise.resolve({ applied: false })
    await expect(t.service.resolve('e1', 'allow-once')).resolves.toEqual({
      ok: false,
      reason: 'already-resolved',
    })
    expect(t.service.snapshot().pending).toHaveLength(1)
    t.emit({ type: 'resolved', id: 'e1', kind: 'exec', decision: 'deny' })
    expect(t.outcomes()).toEqual([{ id: 'e1', decision: 'deny', by: 'other-client' }])
  })

  it('reports a failed RPC and re-syncs from the Gateway', async () => {
    const t = setup()
    t.gateway.listed = [approval('e1')]
    await t.connect()
    t.gateway.listed = []
    t.gateway.onResolve = () => Promise.reject(new Error('unknown approval id'))
    await expect(t.service.resolve('e1', 'deny')).resolves.toEqual({
      ok: false,
      reason: 'failed',
      message: 'unknown approval id',
    })
    await flush()
    expect(t.service.snapshot().pending).toEqual([])
    expect(t.outcomes()).toEqual([{ id: 'e1', decision: 'gone', by: 'gateway' }])
  })

  it('expires a request at its deadline', async () => {
    const t = setup()
    await t.connect()
    t.emit({ type: 'requested', approval: approval('e1', { expiresAtMs: NOW + 60_000 }) })
    vi.advanceTimersByTime(59_999)
    expect(t.service.snapshot().pending).toHaveLength(1)
    vi.advanceTimersByTime(1)
    expect(t.service.snapshot().pending).toEqual([])
    expect(t.snapshots.at(-1)?.pending).toEqual([])
    expect(t.audited).toEqual([
      { ts: '2026-11-15T09:01:00.000Z', id: 'e1', kind: 'exec', decision: 'timeout', by: 'expiry' },
    ])
  })

  it('re-syncs after a reconnect and marks approvals that vanished meanwhile as gone', async () => {
    const t = setup()
    t.gateway.listed = [approval('e1')]
    await t.connect()
    t.setStatus({ kind: 'reconnecting', code: 1006, reason: 'abnormal', failure: null })
    expect(t.service.snapshot().link).toMatchObject({ state: 'offline' })
    t.gateway.listed = [approval('e2', { createdAtMs: NOW + 1 })]
    await t.connect()
    expect(t.service.snapshot().pending.map((request) => request.id)).toEqual(['e2'])
    expect(t.outcomes()).toEqual([{ id: 'e1', decision: 'gone', by: 'gateway' }])
    expect(t.notified).toEqual([])
  })

  it('reports approvals it cannot load instead of an empty connected list', async () => {
    const t = setup()
    t.gateway.listError = new Error('missing scope: operator.approvals')
    await t.connect()
    expect(t.service.snapshot().link).toEqual({
      state: 'offline',
      problem: {
        code: 'gateway-refused',
        detail: 'Could not load approvals: missing scope: operator.approvals',
      },
    })
  })

  it('does not call the Gateway while offline', async () => {
    const t = setup()
    t.gateway.listed = [approval('e1')]
    await t.connect()
    t.setStatus({ kind: 'paused', detailCode: 'AUTH_TOKEN_MISSING', reason: 'token missing' })
    expect(t.service.snapshot().link).toEqual({
      state: 'offline',
      problem: { code: 'gateway-auth-failed', detail: 'AUTH_TOKEN_MISSING: token missing' },
    })
    await expect(t.service.resolve('e1', 'deny')).resolves.toMatchObject({
      ok: false,
      reason: 'failed',
    })
    expect(t.gateway.resolveCalls).toEqual([])
  })
})
