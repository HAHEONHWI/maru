import type { ApprovalsApi } from '../../shared/approvals'

let override: ApprovalsApi | null = null

export function setFakeApprovals(api: ApprovalsApi): void {
  override = api
}

export function approvalsSource(): ApprovalsApi | undefined {
  return override ?? (window as { maru?: { approvals?: ApprovalsApi } }).maru?.approvals
}
