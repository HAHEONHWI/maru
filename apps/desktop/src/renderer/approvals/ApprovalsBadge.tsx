import { useT } from '../i18n'
import { useApprovals } from './useApprovals'

export function ApprovalsBadge() {
  const t = useT()
  const count = useApprovals()?.pending.length ?? 0
  if (count === 0) return null
  return (
    <span className="approvals-badge" aria-label={t('approvals.pendingCount', { count })}>
      {count}
    </span>
  )
}
