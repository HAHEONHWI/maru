import * as Dialog from '@radix-ui/react-dialog'
import { useMemo, useState } from 'react'
import { runName, type RunId } from '../../shared/runs'
import { STATE_LABEL } from './format'
import { runTransport } from './runTransport'
import { RunStateDot } from './RunsSection'
import { BACK_TAB } from './terminal/keys'
import { TerminalScreen } from './terminal/TerminalScreen'
import type { TerminalSession } from './terminal/transport'
import { useGhosttyTerminal } from './terminal/useGhosttyTerminal'
import { useRuns } from './useRuns'

const QUICK_KEYS = [
  { label: 'Enter', name: 'Enter', data: '\r' },
  { label: 'Esc', name: 'Escape', data: '\x1b' },
  { label: '↑', name: 'Up arrow', data: '\x1b[A' },
  { label: '↓', name: 'Down arrow', data: '\x1b[B' },
  { label: 'Tab', name: 'Tab', data: '\t' },
  { label: '⇧Tab', name: 'Shift+Tab', data: BACK_TAB },
  { label: 'Ctrl-C', name: 'Ctrl+C', data: '\x03' },
] as const

function sessionLabel(session: TerminalSession): string {
  switch (session.kind) {
    case 'connecting':
      return 'Connecting…'
    case 'live':
      return { connected: 'Live', reconnecting: 'Reconnecting…', disconnected: 'Disconnected' }[
        session.status
      ]
    case 'log':
      return 'Ended · read-only log'
    case 'error':
      return session.reason
  }
}

function QuickKeys({ onKey }: { onKey: (data: string) => void }) {
  return (
    <div className="runs-quick-keys" role="group" aria-label="Quick keys">
      {QUICK_KEYS.map((key) => (
        <button
          key={key.name}
          type="button"
          className="runs-button runs-key"
          aria-label={`Send ${key.name}`}
          // Keep focus in the terminal while the pointer presses the key.
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => onKey(key.data)}
        >
          {key.label}
        </button>
      ))}
    </div>
  )
}

function StopButton({ runId, name }: { runId: RunId; name: string }) {
  const [open, setOpen] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)

  async function stop() {
    setOpen(false)
    setStopping(true)
    setFailure(null)
    const result = await window.maru.runs
      .stop(runId)
      .catch(() => ({ ok: false as const, reason: 'Could not stop the run.' }))
    setStopping(false)
    if (!result.ok) setFailure(result.reason)
  }

  return (
    <>
      <Dialog.Root open={open} onOpenChange={(next) => setOpen(next && !stopping)}>
        <Dialog.Trigger asChild>
          <button
            type="button"
            className="runs-button runs-button-danger"
            aria-disabled={stopping || undefined}
          >
            {stopping ? 'Stopping…' : 'Stop'}
          </button>
        </Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay className="runs-dialog-overlay" />
          <Dialog.Content className="runs-dialog">
            <Dialog.Title className="runs-dialog-title">Stop {name}?</Dialog.Title>
            <Dialog.Description className="runs-dialog-description">
              Maru sends Ctrl-C to the run. If it is still running 5 seconds later, Maru closes its
              tmux window. The run is marked as stopped.
            </Dialog.Description>
            <div className="runs-dialog-actions">
              <Dialog.Close asChild>
                <button type="button" className="runs-button">
                  Cancel
                </button>
              </Dialog.Close>
              <button
                type="button"
                className="runs-button runs-button-danger"
                onClick={() => void stop()}
              >
                Stop run
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      {failure && (
        <span className="runs-terminal-failure" role="alert">
          {failure}
        </span>
      )}
    </>
  )
}

/** The live terminal of one background run: watch, type to steer, stop. */
export function RunTerminal({ runId }: { runId: RunId }) {
  const transport = useMemo(() => runTransport(runId), [runId])
  const [screenReader, setScreenReader] = useState(false)
  const terminal = useGhosttyTerminal(transport, { screenReader })
  const run = useRuns().runs?.find((r) => r.id === runId)
  const name = run?.name ?? runName(runId)
  const { session } = terminal
  const interactive = session.kind === 'live' && session.status !== 'disconnected'
  const canReconnect =
    session.kind === 'error' || (session.kind === 'live' && session.status === 'disconnected')

  return (
    <section className="runs-terminal" aria-label={`Run ${name}`}>
      <header className="runs-terminal-toolbar">
        <span className="runs-terminal-title">
          {run && <RunStateDot state={run.state} />}
          <span className="runs-terminal-name">{name}</span>
          {run && <span className="runs-terminal-state">{STATE_LABEL[run.state]}</span>}
        </span>
        <span className="runs-terminal-status" role="status" data-kind={session.kind}>
          {sessionLabel(session)}
        </span>
        <span className="runs-terminal-actions">
          {canReconnect && (
            <button type="button" className="runs-button" onClick={terminal.reconnect}>
              Reconnect
            </button>
          )}
          <button
            type="button"
            className="runs-button"
            aria-pressed={screenReader}
            onClick={() => setScreenReader((on) => !on)}
          >
            Screen reader mode
          </button>
          {interactive && run?.state === 'running' && <StopButton runId={runId} name={name} />}
        </span>
      </header>
      <TerminalScreen
        mount={terminal.mount}
        screenReader={terminal.screenReader}
        announcement={terminal.announcement}
        background={terminal.background}
        label={`Terminal for run ${name}`}
      />
      {interactive && <QuickKeys onKey={terminal.send} />}
    </section>
  )
}
