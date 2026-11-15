import type { GatewayLink } from '../../shared/approvals'
import { ApprovalCard } from './ApprovalCard'
import { useApprovals, useNow } from './useApprovals'

function linkText(link: GatewayLink | undefined): string | null {
  if (!link || link.state === 'connecting') return 'Connecting to the Gateway…'
  if (link.state === 'offline') return `Gateway offline. ${link.reason}`
  return null
}

export function ApprovalsSection() {
  const snapshot = useApprovals()
  const now = useNow(1000)
  const pending = snapshot?.pending ?? []
  const status = linkText(snapshot?.link)

  return (
    <section id="approvals" className="approvals" aria-label="Approvals">
      <h2>Approvals</h2>
      {status && (
        <p className="approvals-status" role="status">
          {status}
        </p>
      )}
      {pending.length === 0 ? (
        <p className="approvals-empty">Nothing is waiting for your approval.</p>
      ) : (
        <ul className="approvals-list">
          {pending.map((request) => (
            <ApprovalCard
              key={request.id}
              request={request}
              now={now}
              canResolve={snapshot?.link.state === 'connected'}
            />
          ))}
        </ul>
      )}
    </section>
  )
}
