import { useApprovals } from './useApprovals'

export function ApprovalsBadge() {
  const count = useApprovals()?.pending.length ?? 0
  if (count === 0) return null
  return (
    <span
      className="approvals-badge"
      aria-label={`${count} pending ${count === 1 ? 'approval' : 'approvals'}`}
    >
      {count}
    </span>
  )
}
