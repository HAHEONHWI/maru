import { Icon } from './icons'

/**
 * Mount point for pending approvals (spec 0003). The approvals feature lives in
 * src/renderer/approvals/ and replaces this placeholder's body when it lands.
 */
export function ApprovalsSection() {
  return (
    <section className="rail-card" aria-labelledby="rail-approvals" data-mount="approvals">
      <h3 className="rail-card-title" id="rail-approvals">
        <Icon name="shield" size={14} />
        Approvals
      </h3>
      <p className="rail-empty">No pending approvals.</p>
    </section>
  )
}
