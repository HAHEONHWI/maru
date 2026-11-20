import type { GatewayLink } from '../../shared/approvals'
import { PROBLEMS } from '../../shared/problems'
import { ApprovalCard } from './ApprovalCard'
import { useApprovals, useNow } from './useApprovals'

function linkText(link: GatewayLink | undefined): string | null {
  if (!link || link.state === 'connecting') return 'Connecting to the Gateway…'
  switch (link.state) {
    case 'connected':
      return null
    case 'pairing-required':
      return link.requestId
        ? `Waiting for approval on your Gateway. Approve request ${link.requestId} on the Gateway host.`
        : 'Waiting for approval on your Gateway. Approve this device on the Gateway host.'
    case 'offline': {
      const { title, action } = PROBLEMS[link.problem.code]
      return `Gateway offline. ${title} ${action}`
    }
  }
}

export function ApprovalsSection({ gateway = true }: { gateway?: boolean }) {
  const snapshot = useApprovals()
  const now = useNow(1000)
  const pending = snapshot?.pending ?? []
  const status = gateway ? linkText(snapshot?.link) : null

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
