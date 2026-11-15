import type { ApprovalRequest } from '../../shared/approvals'
import type { AuditOutcome, AuditRecord, DecidedOutcome } from './audit'

export interface PendingState {
  readonly pending: ReadonlyMap<string, ApprovalRequest>
  readonly settled: ReadonlySet<string>
}

export const EMPTY_PENDING: PendingState = { pending: new Map(), settled: new Set() }

export type PendingEvent =
  | { readonly type: 'requested'; readonly request: ApprovalRequest }
  | ({ readonly type: 'resolved'; readonly id: string } & DecidedOutcome)
  | { readonly type: 'tick' }
  | { readonly type: 'sync'; readonly requests: readonly ApprovalRequest[] }

export interface PendingTransition {
  readonly state: PendingState
  readonly added: readonly ApprovalRequest[]
  readonly removed: readonly AuditRecord[]
}

export function reducePending(
  state: PendingState,
  event: PendingEvent,
  now: number,
): PendingTransition {
  const pending = new Map(state.pending)
  const settled = new Set(state.settled)
  const removed: AuditRecord[] = []

  const add = (request: ApprovalRequest) => {
    if (!pending.has(request.id) && !settled.has(request.id)) pending.set(request.id, request)
  }
  const settle = (id: string, outcome: AuditOutcome) => {
    const request = pending.get(id)
    if (!request) return
    pending.delete(id)
    settled.add(id)
    removed.push({ ts: new Date(now).toISOString(), id, kind: request.kind, ...outcome })
  }

  switch (event.type) {
    case 'requested':
      add(event.request)
      break
    case 'resolved':
      settle(event.id, { decision: event.decision, by: event.by })
      break
    case 'sync': {
      const listed = new Set(event.requests.map((request) => request.id))
      for (const id of state.pending.keys()) {
        if (!listed.has(id)) settle(id, { decision: 'gone', by: 'gateway' })
      }
      event.requests.forEach(add)
      break
    }
    case 'tick':
      break
  }

  for (const request of [...pending.values()]) {
    if (request.expiresAtMs !== null && request.expiresAtMs <= now) {
      settle(request.id, { decision: 'timeout', by: 'expiry' })
    }
  }

  const added = [...pending.values()].filter((request) => !state.pending.has(request.id))
  return { state: { pending, settled }, added, removed }
}

export function earliestExpiry(state: PendingState): number | null {
  let earliest: number | null = null
  for (const { expiresAtMs } of state.pending.values()) {
    if (expiresAtMs !== null && (earliest === null || expiresAtMs < earliest))
      earliest = expiresAtMs
  }
  return earliest
}
