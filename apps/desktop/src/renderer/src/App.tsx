import { ApprovalsBadge, ApprovalsSection } from '../approvals'

export function App() {
  const { versions } = window.maru
  return (
    <div className="shell">
      <aside className="sidebar" aria-label="Sidebar">
        <span className="brand">Maru</span>
        <nav className="nav">
          <a href="#approvals">
            Approvals <ApprovalsBadge />
          </a>
        </nav>
      </aside>
      <main className="main">
        <h1>Maru</h1>
        <p>Workspace coming soon.</p>
        <p className="meta">
          Electron {versions.electron} · Chrome {versions.chrome} · Node {versions.node}
        </p>
      </main>
      <aside className="rail" aria-label="Approvals panel">
        <ApprovalsSection />
      </aside>
    </div>
  )
}
