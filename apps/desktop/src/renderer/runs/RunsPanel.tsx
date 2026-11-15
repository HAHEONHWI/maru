import { useState } from 'react'
import type { RunId } from '../../shared/runs'
import { RunsSection } from './RunsSection'
import { RunTerminal } from './RunTerminal'

/** The runs list, then one run's live terminal, sized for the assistant panel's right rail. */
export function RunsPanel() {
  const [openRun, setOpenRun] = useState<RunId | null>(null)
  if (!window.maru?.runs) {
    return <p className="runs-note">Background runs need the desktop app.</p>
  }
  if (!openRun) {
    return (
      <div className="runs-panel">
        <RunsSection onOpen={setOpenRun} />
      </div>
    )
  }
  return (
    <div className="runs-panel">
      <button type="button" className="runs-button runs-back" onClick={() => setOpenRun(null)}>
        ← All runs
      </button>
      <RunTerminal key={openRun} runId={openRun} />
    </div>
  )
}
