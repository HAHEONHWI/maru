export type ApprovalKind = 'exec' | 'plugin'

export interface ApprovalRequest {
  readonly id: string
  readonly kind: ApprovalKind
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

export type ServerApprovalsState = 'off' | 'connected' | 'offline'

export interface ApprovalsSnapshot {
  readonly state: ServerApprovalsState
  readonly pending: readonly ApprovalRequest[]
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
