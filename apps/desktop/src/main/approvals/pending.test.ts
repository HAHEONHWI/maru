import { describe, expect, it } from 'vitest'
import type { ApprovalRequest } from '../../shared/approvals'
import { EMPTY_PENDING, reducePending, type PendingEvent, type PendingState } from './pending'

const NOW = Date.UTC(2026, 10, 15, 9, 0, 0)

const request = (id: string, overrides: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  id,
  kind: 'exec',
  agentId: 'test-agent',
  sessionKey: 'agent:test-agent:main',
  action: 'npm test',
  detail: null,
  target: '/tmp/project',
  severity: null,
  createdAtMs: NOW - 1_000,
  expiresAtMs: NOW + 60_000,
  ...overrides,
})

function run(events: PendingEvent[], now = NOW, from: PendingState = EMPTY_PENDING) {
  let state = from
  const added: ApprovalRequest[] = []
  const removed: unknown[] = []
  for (const event of events) {
    const transition = reducePending(state, event, now)
    state = transition.state
    added.push(...transition.added)
    removed.push(...transition.removed)
  }
  return { state, added, removed, ids: [...state.pending.keys()] }
}

describe('reducePending', () => {
  it('adds a requested approval once', () => {
    const result = run([
      { type: 'requested', request: request('e1') },
      { type: 'requested', request: request('e1', { action: 'changed' }) },
    ])
    expect(result.ids).toEqual(['e1'])
    expect(result.added).toEqual([request('e1')])
    expect(result.removed).toEqual([])
  })

  it('audits a resolved approval with its decision and who made it', () => {
    const result = run([
      { type: 'requested', request: request('p1', { kind: 'plugin' }) },
      { type: 'resolved', id: 'p1', decision: 'deny', by: 'other-client' },
    ])
    expect(result.ids).toEqual([])
    expect(result.removed).toEqual([
      {
        ts: '2026-11-15T09:00:00.000Z',
        id: 'p1',
        kind: 'plugin',
        decision: 'deny',
        by: 'other-client',
      },
    ])
  })

  it('ignores a resolution for an approval it never saw', () => {
    const result = run([{ type: 'resolved', id: 'e9', decision: 'allow-once', by: 'maru' }])
    expect(result.removed).toEqual([])
  })

  it('expires approvals at expiresAtMs and keeps ones without an expiry', () => {
    const { state } = run([
      { type: 'requested', request: request('e1', { expiresAtMs: NOW + 1_000 }) },
      { type: 'requested', request: request('e2', { expiresAtMs: NOW + 2_000 }) },
      { type: 'requested', request: request('e3', { expiresAtMs: null }) },
    ])
    const result = run([{ type: 'tick' }], NOW + 1_000, state)
    expect(result.ids).toEqual(['e2', 'e3'])
    expect(result.removed).toEqual([
      { ts: '2026-11-15T09:00:01.000Z', id: 'e1', kind: 'exec', decision: 'timeout', by: 'expiry' },
    ])
  })

  it('never adds an approval that has already expired', () => {
    const result = run([{ type: 'requested', request: request('e1', { expiresAtMs: NOW }) }])
    expect(result.ids).toEqual([])
    expect(result.added).toEqual([])
  })

  it('replaces the pending set on sync and marks vanished approvals gone', () => {
    const { state } = run([
      { type: 'requested', request: request('e1') },
      { type: 'requested', request: request('e2') },
    ])
    const result = run([{ type: 'sync', requests: [request('e2'), request('p3')] }], NOW, state)
    expect(result.ids).toEqual(['e2', 'p3'])
    expect(result.added).toEqual([request('p3')])
    expect(result.removed).toEqual([
      { ts: '2026-11-15T09:00:00.000Z', id: 'e1', kind: 'exec', decision: 'gone', by: 'gateway' },
    ])
  })

  it('audits each approval once even if the Gateway lists it again', () => {
    const result = run([
      { type: 'requested', request: request('e1') },
      { type: 'resolved', id: 'e1', decision: 'allow-once', by: 'maru' },
      { type: 'sync', requests: [request('e1')] },
      { type: 'requested', request: request('e1') },
      { type: 'sync', requests: [] },
    ])
    expect(result.ids).toEqual([])
    expect(result.removed).toHaveLength(1)
  })
})
