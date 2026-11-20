import type { ConnectionProblem } from './problems'

export type ApprovalKind = 'exec' | 'plugin'

export interface ApprovalRequest {
  readonly id: string
  readonly kind: ApprovalKind
  /** Set on a request from a Maru Server bot; absent for the Gateway. */
  readonly source?: 'maru-server'
  readonly agentId: string | null
  readonly sessionKey: string | null
  readonly action: string
  readonly detail: string | null
  readonly target: string | null
  readonly severity: string | null
  readonly createdAtMs: number | null
  readonly expiresAtMs: number | null
}

export type ApprovalDecision = 'allow-once' | 'deny'

export type DraftDecision = 'send' | 'discard'

export type GatewayLink =
  | { readonly state: 'connecting' }
  | { readonly state: 'connected' }
  | { readonly state: 'offline'; readonly problem: ConnectionProblem }
  | { readonly state: 'pairing-required'; readonly requestId: string | null }

export type ServerApprovalsState = 'off' | 'connected' | 'offline'

export interface ApprovalsSnapshot {
  readonly link: GatewayLink
  readonly pending: readonly ApprovalRequest[]
  /** The Maru Server link for requests with `source: 'maru-server'`. */
  readonly server?: ServerApprovalsState
}

export type ResolveResult =
  | { readonly ok: true }
  | {
      readonly ok: false
      readonly reason: 'not-pending' | 'already-resolved' | 'failed'
      readonly message?: string
    }

export interface ApprovalsApi {
  snapshot(): Promise<ApprovalsSnapshot>
  onChange(listener: (snapshot: ApprovalsSnapshot) => void): () => void
  resolve(id: string, decision: ApprovalDecision | DraftDecision): Promise<ResolveResult>
}

export const APPROVALS_CHANNELS = {
  snapshot: 'approvals:snapshot',
  resolve: 'approvals:resolve',
  changed: 'approvals:changed',
} as const
