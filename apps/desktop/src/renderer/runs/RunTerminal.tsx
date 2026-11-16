import { useState } from 'react'
import { runName, type RunControl, type SessionKey, type SessionRef } from '../../shared/runs'
import { locationLabel, STATE_LABEL } from './format'
import { EngineBadge, LocationBadge, RunStateDot } from './RunsSection'
import { ConfirmAction, SessionTerminal } from './SessionTerminal'
import { useRuns } from './useRuns'

/**
 * Watching is the default: the main process attaches a read-only tmux client
 * and drops input. Taking control re-attaches it read-write.
 */
function ControlToggle({
  sessionKey,
  control,
  onChange,
}: {
  sessionKey: SessionKey
  control: RunControl
  onChange: (control: RunControl) => void
}) {
  const [pending, setPending] = useState(false)
  async function toggle() {
    if (pending) return
    setPending(true)
    const next = control === 'control' ? 'watching' : 'control'
    onChange(await window.maru.runs.setControl(sessionKey, next).catch(() => control))
    setPending(false)
  }
  return (
    <button
      type="button"
      className="runs-button runs-control"
      aria-pressed={control === 'control'}
      aria-disabled={pending || undefined}
      onClick={() => void toggle()}
    >
      Take control
    </button>
  )
}

export function RunTerminal({
  sessionKey,
  sessionRef,
}: {
  sessionKey: SessionKey
  sessionRef: SessionRef
}) {
  const { listing } = useRuns()
  const run = listing?.runs.find((candidate) => candidate.key === sessionKey)
  const name = run?.name ?? runName(sessionRef.id)

  return (
    <SessionTerminal
      sessionKey={sessionKey}
      kind="run"
      label={`Run ${name}`}
      screenLabel={`Terminal for run ${name}`}
      watchingNote="Watching. Keys and paste do not reach the run until you take control."
      title={
        <>
          {run && <RunStateDot state={run.state} />}
          <span className="runs-terminal-name">{name}</span>
          {run && <span className="runs-terminal-state">{STATE_LABEL[run.state]}</span>}
          {run && <EngineBadge engine={run.engine} />}
          <LocationBadge label={locationLabel(listing?.locations, sessionRef.location)} />
        </>
      }
      actions={({ interactive, control, setControl }) => (
        <>
          {interactive && (
            <ControlToggle sessionKey={sessionKey} control={control} onChange={setControl} />
          )}
          {interactive && run?.state === 'running' && (
            <ConfirmAction
              label="Stop"
              busyLabel="Stopping…"
              title={`Stop ${name}?`}
              description="Maru sends Ctrl-C to the run. If it is still running 5 seconds later, Maru closes its tmux window. The run is marked as stopped."
              confirmLabel="Stop run"
              failureReason="Could not stop the run."
              run={() => window.maru.runs.stop(sessionKey)}
            />
          )}
        </>
      )}
    />
  )
}
