import type { SessionKey } from '../../shared/runs'
import { openSessionInPane } from '../workspace/workspaceStore'
import { NewRunDialog, NewTerminalDialog } from './LaunchDialogs'
import { RunsSection } from './RunsSection'
import { TerminalsSection } from './TerminalsSection'

function openInPane(key: SessionKey): void {
  openSessionInPane(key)
}

/** Runs tab list surface. Opening a terminal or run places it in a workspace pane. */
export function RunsPanel() {
  if (!window.maru?.runs) {
    return <p className="runs-note">Background runs need the desktop app.</p>
  }
  return (
    <div className="runs-panel">
      <div className="runs-toolbar">
        <NewTerminalDialog />
        <NewRunDialog />
      </div>
      <TerminalsSection onOpen={openInPane} />
      <RunsSection onOpen={openInPane} />
    </div>
  )
}
