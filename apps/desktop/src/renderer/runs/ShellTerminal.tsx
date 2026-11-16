import type { SessionKey, SessionRef } from '../../shared/runs'
import { locationLabel } from './format'
import { LocationBadge } from './RunsSection'
import { ConfirmAction, SessionTerminal } from './SessionTerminal'
import { refreshRuns, setOpenSession, useRuns } from './useRuns'

/** The user's own shell, so it opens in control and has no Take control toggle. */
export function ShellTerminal({
  sessionKey,
  sessionRef,
}: {
  sessionKey: SessionKey
  sessionRef: SessionRef
}) {
  const { listing } = useRuns()
  const terminal = listing?.terminals.find((candidate) => candidate.key === sessionKey)
  const name = terminal?.name ?? sessionRef.id

  async function close() {
    const result = await window.maru.runs.closeTerminal(sessionKey)
    if (result.ok) {
      setOpenSession(null)
      refreshRuns()
    }
    return result
  }

  return (
    <SessionTerminal
      sessionKey={sessionKey}
      kind="term"
      label={`Terminal ${name}`}
      screenLabel={`Shell in terminal ${name}`}
      title={
        <>
          <span className="runs-terminal-name">{name}</span>
          <LocationBadge label={locationLabel(listing?.locations, sessionRef.location)} />
          {terminal?.cwd && <span className="runs-terminal-cwd">{terminal.cwd}</span>}
        </>
      }
      actions={() => (
        <ConfirmAction
          label="Close"
          busyLabel="Closing…"
          title={`Close ${name}?`}
          description="Maru ends the shell and anything still running in it."
          confirmLabel="Close terminal"
          failureReason="Could not close the terminal."
          run={close}
        />
      )}
    />
  )
}
