import type { SessionKey } from '../../shared/runs'
import { openSessionInPane } from '../workspace/workspaceStore'
import { RunsList } from './RunsSection'

const ACTIVITY_RUNS = 6

/** The Activity tab's background runs: running first. Opening one places it in a pane. */
export function RunsActivity({ onOpenRun }: { onOpenRun: (key: SessionKey) => void }) {
  if (!window.maru?.runs) {
    return <p className="runs-note">Background runs need the desktop app.</p>
  }
  return (
    <div className="runs-section runs-activity">
      <RunsList
        limit={ACTIVITY_RUNS}
        onOpen={(key) => {
          openSessionInPane(key)
          onOpenRun(key)
        }}
      />
    </div>
  )
}
