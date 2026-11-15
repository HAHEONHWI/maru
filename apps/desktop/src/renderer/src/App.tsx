import { useState } from 'react'
import type { RunId } from '../../shared/runs'
import { RunsSection, RunTerminal } from '../runs'
import { ApprovalsBadge, ApprovalsSection } from '../approvals'

export function App() {
  // Temporary home for the run viewer until the assistant panel's right rail mounts it.
  const [selectedRun, setSelectedRun] = useState<RunId | null>(null)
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
        <h1 className="runs-visually-hidden">Maru</h1>
        <div className="runs-workspace">
          <RunsSection selectedId={selectedRun} onOpen={setSelectedRun} />
          {selectedRun ? (
            <RunTerminal runId={selectedRun} />
          ) : (
            <p className="runs-note">Select a run to watch it live.</p>
          )}
        </div>
      </main>
      <aside className="rail" aria-label="Approvals panel">
        <ApprovalsSection />
      </aside>
    </div>
  )
}
