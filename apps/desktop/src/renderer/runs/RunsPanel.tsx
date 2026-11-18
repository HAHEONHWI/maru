import type { SessionKey } from '../../shared/runs'
import { openSessionInPane } from '../workspace/workspaceStore'
import { NewRunDialog, NewTerminalButton } from './LaunchDialogs'
import { RunsSection } from './RunsSection'
import { TerminalsSection } from './TerminalsSection'

function openInPane(key: SessionKey): void {
  openSessionInPane(key)
}

/** Runs tab list surface. Opening a terminal or run places it in a workspace pane. */
export function RunsPanel() {
  if (!window.maru?.runs) {
    return <p className="runs-note">Runs need the desktop app.</p>
  }
  return (
    <div className="runs-panel">
      <div className="runs-toolbar">
        <NewTerminalButton />
        <NewRunDialog />
      </div>
      <TerminalsSection onOpen={openInPane} />
      <RunsSection onOpen={openInPane} />
    </div>
  )
}
