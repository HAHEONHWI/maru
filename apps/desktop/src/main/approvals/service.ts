import type { Bridge, BridgeStatus, PendingApproval } from '@chaeyn/maru-openclaw-bridge'
import type {
  ApprovalDecision,
  ApprovalRequest,
  ApprovalsSnapshot,
  GatewayLink,
  ResolveResult,
} from '../../shared/approvals'
import type { AuditRecord } from './audit'
import { EMPTY_PENDING, earliestExpiry, reducePending, type PendingEvent } from './pending'

export type ApprovalsBridge = Pick<
  Bridge,
  'status' | 'onStatus' | 'onApproval' | 'listApprovals' | 'resolveApproval'
>

export interface ApprovalsServiceDeps {
  readonly bridge: ApprovalsBridge
  readonly audit: (record: AuditRecord) => void
  readonly notify: (request: ApprovalRequest) => void
}

export interface ApprovalsService {
  snapshot(): ApprovalsSnapshot
  onChange(listener: (snapshot: ApprovalsSnapshot) => void): () => void
  resolve(id: unknown, decision: unknown): Promise<ResolveResult>
  dispose(): void
}

const MAX_TIMER_DELAY_MS = 2 ** 31 - 1

const DECISIONS: Record<ApprovalDecision, true> = { 'allow-once': true, deny: true }

function isApprovalDecision(value: unknown): value is ApprovalDecision {
  return typeof value === 'string' && Object.hasOwn(DECISIONS, value)
}

export function linkFor(status: BridgeStatus): GatewayLink {
  switch (status.kind) {
    case 'idle':
    case 'connecting':
      return { state: 'connecting' }
    case 'connected':
      return { state: 'connected' }
    case 'reconnecting':
      return { state: 'offline', reason: 'Lost the Gateway connection. Retrying.' }
    case 'pairing-required':
      return {
        state: 'offline',
        reason: status.pairing.requestId
          ? `Pairing required. Approve request ${status.pairing.requestId} on the Gateway host.`
          : 'Pairing required. Approve this device on the Gateway host.',
      }
    case 'paused':
      return { state: 'offline', reason: status.reason }
    case 'stopped':
      return { state: 'offline', reason: 'Disconnected from the Gateway.' }
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function toRequest(approval: PendingApproval): ApprovalRequest {
  return {
    id: approval.id,
    kind: approval.kind,
    agentId: approval.agentId,
    sessionKey: approval.sessionKey,
    action: approval.title,
    detail: approval.detail,
    target: approval.target,
    severity: approval.severity,
    createdAtMs: approval.createdAtMs,
    expiresAtMs: approval.expiresAtMs,
  }
}

export function createApprovalsService({
  bridge,
  audit,
  notify,
}: ApprovalsServiceDeps): ApprovalsService {
  let state = EMPTY_PENDING
  let link = linkFor(bridge.status)
  let timer: ReturnType<typeof setTimeout> | undefined
  let latestSync = 0
  const inFlight = new Map<string, ApprovalDecision>()
  const listeners = new Set<(snapshot: ApprovalsSnapshot) => void>()

  const snapshot = (): ApprovalsSnapshot => ({
    link,
    pending: [...state.pending.values()].sort(
      (a, b) => (a.createdAtMs ?? 0) - (b.createdAtMs ?? 0),
    ),
  })

  const emit = () => {
    const current = snapshot()
    for (const listener of listeners) listener(current)
  }

  const scheduleExpiry = () => {
    clearTimeout(timer)
    const next = earliestExpiry(state)
    if (next === null) return
    const delay = Math.min(Math.max(0, next - Date.now()), MAX_TIMER_DELAY_MS)
    timer = setTimeout(() => apply({ type: 'tick' }), delay)
  }

  const apply = (event: PendingEvent) => {
    const transition = reducePending(state, event, Date.now())
    state = transition.state
    for (const record of transition.removed) audit(record)
    scheduleExpiry()
    if (transition.added.length > 0 || transition.removed.length > 0) emit()
    return transition
  }

  const sync = async () => {
    const id = ++latestSync
    try {
      const approvals = await bridge.listApprovals()
      if (id === latestSync) apply({ type: 'sync', requests: approvals.map(toRequest) })
    } catch (error) {
      if (id !== latestSync || bridge.status.kind !== 'connected') return
      link = { state: 'offline', reason: `Could not load approvals: ${messageOf(error)}` }
      emit()
    }
  }

  const offApproval = bridge.onApproval((event) => {
    if (event.type === 'requested') {
      apply({ type: 'requested', request: toRequest(event.approval) }).added.forEach(notify)
      return
    }
    const ours = inFlight.get(event.id) === event.decision
    apply({
      type: 'resolved',
      id: event.id,
      decision: event.decision,
      by: ours ? 'maru' : 'other-client',
    })
  })

  const offStatus = bridge.onStatus((status) => {
    link = linkFor(status)
    emit()
    if (status.kind === 'connected') void sync()
  })
  if (bridge.status.kind === 'connected') void sync()

  const resolve = async (id: unknown, decision: unknown): Promise<ResolveResult> => {
    if (!isApprovalDecision(decision)) {
      return { ok: false, reason: 'failed', message: 'Unsupported decision.' }
    }
    const request = typeof id === 'string' ? state.pending.get(id) : undefined
    if (!request || inFlight.has(request.id)) return { ok: false, reason: 'not-pending' }
    if (link.state !== 'connected') {
      return { ok: false, reason: 'failed', message: 'The Gateway is not connected.' }
    }
    inFlight.set(request.id, decision)
    try {
      const { applied } = await bridge.resolveApproval({
        id: request.id,
        kind: request.kind,
        decision,
      })
      if (!applied) return { ok: false, reason: 'already-resolved' }
      apply({ type: 'resolved', id: request.id, decision, by: 'maru' })
      return { ok: true }
    } catch (error) {
      void sync()
      return { ok: false, reason: 'failed', message: messageOf(error) }
    } finally {
      inFlight.delete(request.id)
    }
  }

  return {
    snapshot,
    onChange: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    resolve,
    dispose: () => {
      offApproval()
      offStatus()
      clearTimeout(timer)
      listeners.clear()
    },
  }
}
