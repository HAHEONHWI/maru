import * as Dialog from '@radix-ui/react-dialog'
import { useMemo, useState } from 'react'
import { runName, type RunControl, type RunId } from '../../shared/runs'
import { STATE_LABEL } from './format'
import { runTransport } from './runTransport'
import { EngineBadge, RunStateDot } from './RunsSection'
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

function sessionLabel(session: TerminalSession, control: RunControl): string {
  switch (session.kind) {
    case 'connecting':
      return 'Connecting…'
    case 'live':
      if (session.status === 'connected') {
        return control === 'control' ? 'Live · you have control' : 'Live · watching'
      }
      return session.status === 'reconnecting' ? 'Reconnecting…' : 'Disconnected'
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

/**
 * Watching is the default: the main process attaches a read-only tmux client
 * and drops input. Taking control re-attaches it read-write.
 */
function ControlToggle({
  runId,
  control,
  onChange,
}: {
  runId: RunId
  control: RunControl
  onChange: (control: RunControl) => void
}) {
  const [pending, setPending] = useState(false)
  async function toggle() {
    if (pending) return
    setPending(true)
    const next = control === 'control' ? 'watching' : 'control'
    onChange(await window.maru.runs.setControl(runId, next).catch(() => control))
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

export function RunTerminal({ runId }: { runId: RunId }) {
  const [control, setControl] = useState<RunControl>('watching')
  const transport = useMemo(() => {
    const bridge = runTransport(runId)
    return {
      ...bridge,
      attach: async (cols: number, rows: number) => {
        const result = await bridge.attach(cols, rows)
        setControl(result.kind === 'live' ? result.control : 'watching')
        return result
      },
    }
  }, [runId])
  const [screenReader, setScreenReader] = useState(false)
  const terminal = useGhosttyTerminal(transport, { screenReader })
  const run = useRuns().runs?.find((r) => r.id === runId)
  const name = run?.name ?? runName(runId)
  const { session } = terminal
  const interactive = session.kind === 'live' && session.status !== 'disconnected'
  const inControl = interactive && control === 'control'
  const canReconnect =
    session.kind === 'error' || (session.kind === 'live' && session.status === 'disconnected')

  return (
    <section className="runs-terminal" aria-label={`Run ${name}`}>
      <header className="runs-terminal-toolbar">
        <span className="runs-terminal-title">
          {run && <RunStateDot state={run.state} />}
          <span className="runs-terminal-name">{name}</span>
          {run && <span className="runs-terminal-state">{STATE_LABEL[run.state]}</span>}
          {run && <EngineBadge engine={run.engine} />}
        </span>
        <span
          className="runs-terminal-status"
          role="status"
          data-kind={session.kind}
          data-control={interactive ? control : undefined}
        >
          {sessionLabel(session, control)}
        </span>
        <span className="runs-terminal-actions">
          {interactive && <ControlToggle runId={runId} control={control} onChange={setControl} />}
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
      {inControl && <QuickKeys onKey={terminal.send} />}
      {interactive && !inControl && (
        <p className="runs-note runs-watching-note">
          Watching. Keys and paste do not reach the run until you take control.
        </p>
      )}
    </section>
  )
}
