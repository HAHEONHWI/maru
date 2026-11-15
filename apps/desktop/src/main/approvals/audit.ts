import { appendFileSync } from 'node:fs'
import type { ApprovalKind } from '../../shared/approvals'

export type DecidedOutcome = {
  readonly decision: 'allow-once' | 'allow-always' | 'deny'
  readonly by: 'maru' | 'other-client'
}

export type AuditOutcome =
  | DecidedOutcome
  | { readonly decision: 'timeout'; readonly by: 'expiry' }
  | { readonly decision: 'gone'; readonly by: 'gateway' }

export type AuditRecord = {
  readonly ts: string
  readonly id: string
  readonly kind: ApprovalKind
} & AuditOutcome

export function auditLine({ ts, id, kind, decision, by }: AuditRecord): string {
  return `${JSON.stringify({ ts, id, kind, decision, by })}\n`
}

export function createFileAudit(path: string): (record: AuditRecord) => void {
  return (record) => appendFileSync(path, auditLine(record), { mode: 0o600 })
}
