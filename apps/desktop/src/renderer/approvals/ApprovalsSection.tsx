import type { ServerApprovalsState } from '../../shared/approvals'
import { ApprovalCard } from './ApprovalCard'
import { useApprovals, useNow } from './useApprovals'

function statusText(state: ServerApprovalsState | undefined): string | null {
  return state === 'offline' ? 'Maru Server is offline. Reconnecting…' : null
}

export function ApprovalsSection() {
  const snapshot = useApprovals()
  const now = useNow(1000)
  const pending = snapshot?.pending ?? []
  const status = statusText(snapshot?.state)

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
              canResolve={snapshot?.state === 'connected'}
            />
          ))}
        </ul>
      )}
    </section>
  )
}
