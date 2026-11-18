import * as Dialog from '@radix-ui/react-dialog'
import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { PaneActivity } from '../../shared/pane-activity'
import type { RunControl, SessionKey, SessionKind, StopResult } from '../../shared/runs'
import { WatchingPill } from '../workspace/WatchingPill'
import { onRunControlRequest, takePendingRunControl } from './controlRequests'
import { sessionTransport } from './runTransport'
import { FindBar } from './terminal/FindBar'
import { BACK_TAB } from './terminal/keys'
import { TerminalScreen } from './terminal/TerminalScreen'
import type { TerminalSession } from './terminal/transport'
import { useGhosttyTerminal } from './terminal/useGhosttyTerminal'

const QUICK_KEYS = [
  { label: 'Enter', name: 'Enter', data: '\r' },
  { label: 'Esc', name: 'Escape', data: '\x1b' },
  { label: '↑', name: 'Up arrow', data: '\x1b[A' },
  { label: '↓', name: 'Down arrow', data: '\x1b[B' },
  { label: 'Tab', name: 'Tab', data: '\t' },
  { label: '⇧Tab', name: 'Shift+Tab', data: BACK_TAB },
  { label: 'Ctrl-C', name: 'Ctrl+C', data: '\x03' },
] as const

const LIVE_LABEL: Record<SessionKind, Record<RunControl, string>> = {
  run: { watching: 'Live · watching', control: 'Live · you have control' },
  term: { watching: 'Live · read-only', control: 'Live' },
}

function sessionLabel(session: TerminalSession, kind: SessionKind, control: RunControl): string {
  switch (session.kind) {
    case 'connecting':
      return 'Connecting…'
    case 'live':
      if (session.status === 'connected') return LIVE_LABEL[kind][control]
      return session.status === 'reconnecting' ? 'Reconnecting…' : 'Disconnected'
    case 'log':
      return 'Ended · read-only log'
    case 'error':
      return session.reason
  }
}

const COARSE_POINTER = '(pointer: coarse)'

function subscribeCoarsePointer(onChange: () => void): () => void {
  const query = window.matchMedia?.(COARSE_POINTER)
  query?.addEventListener('change', onChange)
  return () => query?.removeEventListener('change', onChange)
}

/** Touch screens get the quick key bar; a desktop with a keyboard does not (#246). */
function useCoarsePointer(): boolean {
  return useSyncExternalStore(
    subscribeCoarsePointer,
    () => window.matchMedia?.(COARSE_POINTER).matches ?? false,
    () => false,
  )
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

/** A danger button behind a confirm dialog, such as Stop for a run or Close for a terminal. */
export function ConfirmAction({
  label,
  busyLabel,
  title,
  description,
  confirmLabel,
  failureReason,
  run,
}: {
  label: string
  busyLabel: string
  title: string
  description: string
  confirmLabel: string
  failureReason: string
  run: () => Promise<StopResult>
}) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)

  async function confirm() {
    setOpen(false)
    setBusy(true)
    setFailure(null)
    const result = await run().catch(() => ({ ok: false as const, reason: failureReason }))
    setBusy(false)
    if (!result.ok) setFailure(result.reason)
  }

  return (
    <>
      <Dialog.Root open={open} onOpenChange={(next) => setOpen(next && !busy)}>
        <Dialog.Trigger asChild>
          <button
            type="button"
            className="runs-button runs-button-danger"
            aria-disabled={busy || undefined}
          >
            {busy ? busyLabel : label}
          </button>
        </Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay className="runs-dialog-overlay" />
          <Dialog.Content className="runs-dialog">
            <Dialog.Title className="runs-dialog-title">{title}</Dialog.Title>
            <Dialog.Description className="runs-dialog-description">
              {description}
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
                onClick={() => void confirm()}
              >
                {confirmLabel}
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

export interface SessionControls {
  /** Attached and not disconnected, so keys can reach it. */
  readonly interactive: boolean
  readonly control: RunControl
  readonly setControl: (control: RunControl) => void
}

/**
 * One terminal-backed session: a run or a shell. The attach result decides
 * the control, so a run opens watching and a shell opens in control.
 */
/** What a pane header needs to drive the terminal: one header row, no toolbar inside (#246). */
export type SessionPaneApi = {
  readonly findOpen: boolean
  openFind(): void
  closeFind(): void
  readonly screenReader: boolean
  setScreenReader(on: boolean): void
  readonly status: string
  readonly canReconnect: boolean
  reconnect(): void
  readonly interactive: boolean
}

export function SessionTerminal({
  sessionKey,
  kind,
  label,
  screenLabel,
  title,
  actions,
  watchingNote,
  variant = 'rail',
  activity = 'foreground',
  onPaneApi,
}: {
  sessionKey: SessionKey
  kind: SessionKind
  label: string
  screenLabel: string
  title: ReactNode
  /** Toolbar actions for the rail variant; a pane puts its actions in the pane header. */
  actions?: (controls: SessionControls) => ReactNode
  watchingNote?: string
  /** `pane` hides the M1 toolbar (chrome lives in the pane header) and uses the watching pill. */
  variant?: 'rail' | 'pane'
  /** Throttle or suspend rendering when the pane is background/hidden (#123). */
  activity?: PaneActivity
  /** Lets a pane header drive Find, screen reader mode, and Reconnect without owning terminal state. */
  onPaneApi?: (api: SessionPaneApi | null) => void
}) {
  const [control, setControl] = useState<RunControl>('watching')
  const transport = useMemo(() => {
    const bridge = sessionTransport(sessionKey)
    return {
      ...bridge,
      attach: async (cols: number, rows: number) => {
        const result = await bridge.attach(cols, rows)
        setControl(result.kind === 'live' ? result.control : 'watching')
        // Take control from a Worker opens this pane and asks for the keyboard at once.
        const wanted = takePendingRunControl(sessionKey)
        if (result.kind === 'live' && wanted && wanted !== result.control) {
          void window.maru.runs
            .setControl(sessionKey, wanted)
            .then(setControl)
            .catch(() => undefined)
        }
        return result
      },
    }
  }, [sessionKey])

  useEffect(
    () =>
      onRunControlRequest(sessionKey, (next) => {
        void window.maru.runs
          .setControl(sessionKey, next)
          .then(setControl)
          .catch(() => undefined)
      }),
    [sessionKey],
  )
  const [screenReader, setScreenReader] = useState(false)
  const terminal = useGhosttyTerminal(transport, { screenReader, activity })
  const { session } = terminal
  const interactive = session.kind === 'live' && session.status !== 'disconnected'
  const inControl = interactive && control === 'control'
  const canReconnect =
    session.kind === 'error' || (session.kind === 'live' && session.status === 'disconnected')
  const pane = variant === 'pane'
  const touch = useCoarsePointer()
  const status = sessionLabel(session, kind, control)

  useEffect(() => {
    if (!onPaneApi) return
    onPaneApi({
      findOpen: terminal.find.open,
      openFind: terminal.find.openFind,
      closeFind: terminal.find.closeFind,
      screenReader,
      setScreenReader,
      status,
      canReconnect,
      reconnect: terminal.reconnect,
      interactive,
    })
  }, [
    onPaneApi,
    terminal.find.open,
    terminal.find.openFind,
    terminal.find.closeFind,
    screenReader,
    status,
    canReconnect,
    terminal.reconnect,
    interactive,
  ])

  useEffect(() => {
    if (!onPaneApi) return
    return () => onPaneApi(null)
  }, [onPaneApi])

  return (
    <section className="runs-terminal" data-variant={variant} aria-label={label}>
      {!pane && (
        <header className="runs-terminal-toolbar">
          <span className="runs-terminal-title">{title}</span>
          <span
            className="runs-terminal-status"
            role="status"
            data-kind={session.kind}
            data-control={interactive && kind === 'run' ? control : undefined}
          >
            {status}
          </span>
          <span className="runs-terminal-actions">
            {actions?.({ interactive, control, setControl })}
            {canReconnect && (
              <button type="button" className="runs-button" onClick={terminal.reconnect}>
                Reconnect
              </button>
            )}
            <button
              type="button"
              className="runs-button"
              aria-pressed={terminal.find.open}
              onClick={() =>
                terminal.find.open ? terminal.find.closeFind() : terminal.find.openFind()
              }
            >
              Find
            </button>
            <button
              type="button"
              className="runs-button"
              aria-pressed={screenReader}
              onClick={() => setScreenReader((on) => !on)}
            >
              Screen reader mode
            </button>
          </span>
        </header>
      )}
      {terminal.find.open && (
        <FindBar
          query={terminal.find.query}
          status={terminal.find.status}
          onQueryChange={terminal.find.setQuery}
          onNext={terminal.find.findNext}
          onPrevious={terminal.find.findPrevious}
          onClose={terminal.find.closeFind}
        />
      )}
      <TerminalScreen
        mount={terminal.mount}
        screenReader={terminal.screenReader}
        announcement={terminal.announcement}
        background={terminal.background}
        linkMenu={terminal.linkMenu}
        label={screenLabel}
      />
      {inControl && touch && <QuickKeys onKey={terminal.send} />}
      {pane && kind === 'run' && interactive && (
        <WatchingPill
          control={control}
          request={(next) => window.maru.runs.setControl(sessionKey, next)}
          onChange={setControl}
        />
      )}
      {!pane && interactive && !inControl && watchingNote && (
        <p className="runs-note runs-watching-note">{watchingNote}</p>
      )}
    </section>
  )
}
