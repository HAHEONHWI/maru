import * as Dialog from '@radix-ui/react-dialog'
import * as RadioGroup from '@radix-ui/react-radio-group'
import type { Move, MoveSignIn } from '@chaeyn/maru-protocol'
import { useEffect, useId, useRef, useState } from 'react'
import {
  MARU_SERVER_PORT,
  maruServerReachError,
  maruServerReachLabel,
  type MaruServerReach,
} from '../../shared/connection'
import type {
  MainDeviceCheck,
  MainDeviceTally,
  ServerDevice,
  ServerDevicesApi,
} from '../../shared/server-devices'
import { draftOf, reachOf, REACH_KINDS, type ReachDraft } from './reachDraft'
import { usePortalContainer } from './context'
import { Icon } from './icons'

/** The four steps of spec 0038, Settings → Devices: Check, Move, Reconnect, Confirm. */
type Step =
  | { kind: 'check' }
  | { kind: 'confirm'; check: MainDeviceCheck }
  | { kind: 'move'; id: string; before: MainDeviceTally | null }
  | { kind: 'reconnect'; id: string; before: MainDeviceTally | null; error: string | null }
  | { kind: 'done'; before: MainDeviceTally | null }

type RowState = 'waiting' | 'running' | 'done' | 'failed'

const PHASE_ROWS: readonly { phase: Move['phase']; label: string }[] = [
  { phase: 'locked', label: 'Lock' },
  { phase: 'carried', label: 'Carry' },
  { phase: 'handed-over', label: 'Hand over' },
]

function defaultDraft(device: ServerDevice): ReachDraft {
  return draftOf({ kind: 'ssh', host: device.sshAlias ?? '', port: MARU_SERVER_PORT })
}

export function ReachFields({
  draft,
  disabled,
  onChange,
}: {
  draft: ReachDraft
  disabled: boolean
  onChange(draft: ReachDraft): void
}) {
  const ids = { url: useId(), host: useId(), port: useId() }
  const edit = (change: Partial<ReachDraft>) => onChange({ ...draft, ...change })
  return (
    <>
      <RadioGroup.Root
        className="segmented"
        aria-label="How Maru reaches the new main device"
        orientation="horizontal"
        value={draft.kind}
        onValueChange={(value) => {
          if (value === 'address' || value === 'ssh') edit({ kind: value })
        }}
      >
        {[...REACH_KINDS].reverse().map((kind) => (
          <RadioGroup.Item key={kind.id} value={kind.id} className="segment" disabled={disabled}>
            {kind.label}
          </RadioGroup.Item>
        ))}
      </RadioGroup.Root>
      {draft.kind === 'ssh' ? (
        <div className="main-move-fields">
          <label className="place-field" htmlFor={ids.host}>
            ssh host
            <input
              id={ids.host}
              className="text-input"
              spellCheck={false}
              autoComplete="off"
              disabled={disabled}
              value={draft.host}
              onChange={(event) => edit({ host: event.target.value })}
            />
          </label>
          <label className="place-field" htmlFor={ids.port}>
            Port
            <input
              id={ids.port}
              className="text-input connection-port-input"
              inputMode="numeric"
              disabled={disabled}
              value={draft.port}
              onChange={(event) => edit({ port: event.target.value })}
            />
          </label>
        </div>
      ) : (
        <label className="place-field" htmlFor={ids.url}>
          Address
          <input
            id={ids.url}
            className="text-input"
            spellCheck={false}
            autoComplete="off"
            placeholder="wss://maru.example.com"
            disabled={disabled}
            value={draft.url}
            onChange={(event) => edit({ url: event.target.value })}
          />
        </label>
      )}
    </>
  )
}

function side(entry: MoveSignIn['source']): string {
  if (entry === null) return 'Not installed'
  const state =
    entry.signedIn === null ? 'not reported' : entry.signedIn ? 'signed in' : 'signed out'
  return `${entry.version}, ${state}`
}

function SignInTable({ rows, target }: { rows: readonly MoveSignIn[]; target: string }) {
  if (rows.length === 0) return null
  return (
    <table className="main-move-signins">
      <caption>Agent CLI sign-ins</caption>
      <thead>
        <tr>
          <th scope="col">Agent CLI</th>
          <th scope="col">Main device now</th>
          <th scope="col">{target}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.name} data-sign-in-after={row.signInAfter || undefined}>
            <th scope="row">{row.name}</th>
            <td>{side(row.source)}</td>
            <td>
              {side(row.target)}
              {row.signInAfter && (
                <span className="main-move-flag">Sign in on {target} after the move</span>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function CheckResult({ check, target }: { check: MainDeviceCheck; target: string }) {
  return (
    <div className="main-move-check">
      {check.blockers.length > 0 && (
        <ul className="main-move-blockers" role="alert" aria-label="Blockers">
          {check.blockers.map((blocker) => (
            <li key={`${blocker.on}:${blocker.text}`}>{blocker.text}</li>
          ))}
        </ul>
      )}
      {check.notes.map((note) => (
        <p key={note} className="place-note" role="note">
          {note}
        </p>
      ))}
      {!check.secrets.carry && check.secrets.lost.length > 0 && (
        <p className="place-note" role="note">
          {target} cannot keep secrets sealed while no one is signed in, so these need their key or
          sign-in again after the move: {check.secrets.lost.join(', ')}.
        </p>
      )}
      <SignInTable rows={check.signIns} target={target} />
    </div>
  )
}

/** Asks once and names everything that will not carry over. */
function Confirmation({ check, target }: { check: MainDeviceCheck; target: string }) {
  const lost = check.secrets.carry ? [] : check.secrets.lost
  const signIns = check.signIns.filter((row) => row.signInAfter)
  return (
    <div className="main-move-confirm">
      <p className="runs-dialog-description">
        Move the main device to {target}? While it moves, Maru Server takes no changes and runs no
        routines. This app reconnects when it is done.
      </p>
      {lost.length > 0 && (
        <>
          <p className="runs-dialog-description">These do not carry over and need it again:</p>
          <ul className="place-plan" aria-label="Does not carry over">
            {lost.map((name) => (
              <li key={name}>{name}</li>
            ))}
          </ul>
        </>
      )}
      {signIns.length > 0 && (
        <>
          <p className="runs-dialog-description">Sign in on {target} after the move:</p>
          <ul className="place-plan" aria-label={`Sign in on ${target}`}>
            {signIns.map((row) => (
              <li key={row.name}>{row.name}</li>
            ))}
          </ul>
        </>
      )}
      {check.notes.length > 0 && (
        <ul className="place-plan" aria-label="Notes">
          {check.notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}
    </div>
  )
}

function Rows({ rows }: { rows: readonly { label: string; state: RowState; line: string }[] }) {
  return (
    <ol className="place-stages">
      {rows.map((row) => (
        <li key={row.label} className="place-stage" data-state={row.state}>
          <span className="place-stage-mark" aria-hidden="true">
            {row.state === 'done' ? (
              <Icon name="check" size={12} />
            ) : row.state === 'failed' ? (
              '!'
            ) : null}
          </span>
          <span className="place-stage-label">
            {row.label}
            <span className="sr-only">, {row.state}</span>
          </span>
          {row.line ? (
            <span className="place-stage-line" role={row.state === 'failed' ? 'alert' : undefined}>
              {row.line}
            </span>
          ) : null}
        </li>
      ))}
    </ol>
  )
}

/** One row per phase of the move, from the `move` events, plus the reconnect of this app. */
function progressRows(
  move: Move | null,
  reached: number,
  step: Step,
  reach: MaruServerReach,
  target: string,
) {
  const cancelled = move?.phase === 'cancelled'
  const rows = PHASE_ROWS.map((entry, index) => {
    let state: RowState = 'waiting'
    if (index <= reached) state = 'done'
    else if (index === reached + 1) state = cancelled ? 'failed' : 'running'
    const line =
      state === 'failed'
        ? (move?.reason ?? 'The move was cancelled. Nothing changed.')
        : state === 'done' && entry.phase === 'handed-over'
          ? `${target} is the main device.`
          : ''
    return { label: entry.label, state, line }
  })
  const reconnect: RowState =
    step.kind === 'done'
      ? 'done'
      : step.kind === 'reconnect'
        ? step.error
          ? 'failed'
          : 'running'
        : 'waiting'
  return [
    ...rows,
    {
      label: 'Reconnect',
      state: reconnect,
      line:
        step.kind === 'reconnect' && step.error
          ? step.error
          : `This app switches to ${maruServerReachLabel(reach)} and keeps its device key.`,
    },
  ]
}

function Tally({ before, after }: { before: MainDeviceTally | null; after: MainDeviceTally }) {
  const rows = [
    ['Bots', before?.bots.length, after.bots.length],
    ['Conversations', before?.conversations, after.conversations],
    ['Routines', before?.routines, after.routines],
    ['Skills', before?.skills, after.skills],
  ] as const
  return (
    <table className="main-move-signins main-move-tally">
      <caption>What moved</caption>
      <thead>
        <tr>
          <th scope="col" />
          <th scope="col">Before</th>
          <th scope="col">Now</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([label, was, now]) => (
          <tr key={label} data-mismatch={was !== undefined && was !== now ? true : undefined}>
            <th scope="row">{label}</th>
            <td>{was ?? '–'}</td>
            <td>{now}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function TestMessage({ api, tally }: { api: ServerDevicesApi; tally: MainDeviceTally }) {
  const [bot, setBot] = useState(tally.bots[0]?.id ?? '')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)
  const id = useId()
  if (tally.bots.length === 0) return null
  const send = async () => {
    setBusy(true)
    setResult(null)
    const sent = await api.test(bot)
    setBusy(false)
    setResult(sent.ok ? { ok: true, text: sent.reply } : { ok: false, text: sent.error })
  }
  return (
    <div className="main-move-test">
      <div className="inline-controls">
        <label className="sr-only" htmlFor={id}>
          Bot
        </label>
        <select
          id={id}
          className="text-input"
          value={bot}
          disabled={busy}
          onChange={(event) => setBot(event.target.value)}
        >
          {tally.bots.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {entry.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="runs-button"
          disabled={busy || bot === ''}
          onClick={() => void send()}
        >
          {busy ? 'Waiting for the reply…' : 'Send a test message'}
        </button>
      </div>
      {result && (
        <p
          className="main-move-reply"
          data-ok={result.ok}
          role={result.ok ? 'status' : 'alert'}
          aria-label={result.ok ? 'Reply' : undefined}
        >
          {result.text}
        </p>
      )}
    </div>
  )
}

export function MainDeviceMove({
  device,
  api,
  move,
  moved,
  onGoBack,
  onClose,
}: {
  device: ServerDevice
  api: ServerDevicesApi
  /** The move the server reports, from `primary.status` and the `move` events. */
  move: Move | null
  /** The old main device answered `moved`: the hand-over is done even if its event was lost. */
  moved: boolean
  onGoBack(): void
  onClose(): void
}) {
  const container = usePortalContainer()
  const titleId = useId()
  const [step, setStep] = useState<Step>({ kind: 'check' })
  const [draft, setDraft] = useState(() => defaultDraft(device))
  const [check, setCheck] = useState<MainDeviceCheck | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [after, setAfter] = useState<MainDeviceTally | null>(null)
  // The furthest phase seen: a cancelled move keeps the rows it reached.
  const [reached, setReached] = useState(-1)
  const reach = reachOf(draft)
  const reachError = maruServerReachError(reach)
  const ours = step.kind === 'move' || step.kind === 'reconnect' ? step.id : null
  const current = move && move.id === ours ? move : null
  const phaseIndex = current ? PHASE_ROWS.findIndex((entry) => entry.phase === current.phase) : -1
  const seen = moved && ours ? PHASE_ROWS.length - 1 : phaseIndex
  if (seen > reached) setReached(seen)
  const handedOver = Math.max(seen, reached) === PHASE_ROWS.length - 1

  const reconnect = async (id: string, before: MainDeviceTally | null, to: MaruServerReach) => {
    setStep({ kind: 'reconnect', id, before, error: null })
    const result = await api.reconnect({ move: id, reach: to })
    if (!result.ok) {
      setStep({ kind: 'reconnect', id, before, error: result.error })
      return
    }
    setStep({ kind: 'done', before })
    const tally = await api.tally()
    if (tally.ok) setAfter(tally.tally)
  }

  const switched = useRef<string | null>(null)
  useEffect(() => {
    if (step.kind !== 'move' || !handedOver || switched.current === step.id) return
    switched.current = step.id
    void reconnect(step.id, step.before, reach)
  })

  const runCheck = async () => {
    setBusy(true)
    setError(null)
    setCheck(null)
    const result = await api.check({ target: device.id, reach })
    setBusy(false)
    if (result.ok) setCheck(result.check)
    else setError(result.error)
  }

  const start = async (confirmed: MainDeviceCheck) => {
    setBusy(true)
    setError(null)
    const before = await api.tally()
    const started = await api.move({
      target: device.id,
      reach,
      withoutSecrets: !confirmed.secrets.carry,
    })
    setBusy(false)
    if (!started.ok) {
      setStep({ kind: 'check' })
      setError(started.error)
      return
    }
    setReached(-1)
    setStep({ kind: 'move', id: started.move.id, before: before.ok ? before.tally : null })
  }

  const blocked = check === null || check.blockers.length > 0
  const cancelled = current?.phase === 'cancelled'
  const running = step.kind === 'move' && !cancelled

  return (
    <Dialog.Root open onOpenChange={(open) => !open && !running && onClose()}>
      <Dialog.Portal container={container}>
        <Dialog.Overlay className="runs-dialog-overlay" />
        <Dialog.Content
          className="runs-dialog place-dialog main-move-dialog"
          aria-labelledby={titleId}
          aria-describedby={undefined}
          data-step={step.kind}
        >
          <Dialog.Title className="runs-dialog-title" id={titleId}>
            Make {device.name} the main device
          </Dialog.Title>
          {step.kind === 'check' && (
            <>
              <p className="runs-dialog-description">How will Maru reach {device.name}?</p>
              <ReachFields
                draft={draft}
                disabled={busy}
                onChange={(next) => {
                  setDraft(next)
                  setCheck(null)
                  setError(null)
                }}
              />
              {check && <CheckResult check={check} target={device.name} />}
            </>
          )}
          {step.kind === 'confirm' && <Confirmation check={step.check} target={device.name} />}
          {(step.kind === 'move' || step.kind === 'reconnect' || step.kind === 'done') && (
            <Rows rows={progressRows(current, Math.max(seen, reached), step, reach, device.name)} />
          )}
          {step.kind === 'reconnect' && step.error && (
            <>
              <p className="runs-dialog-description">
                {device.name} is the main device now. Choose how this app reaches it.
              </p>
              <ReachFields draft={draft} disabled={false} onChange={setDraft} />
            </>
          )}
          {step.kind === 'done' && (
            <>
              <p className="runs-dialog-description" role="status">
                Connected to {device.name}.
              </p>
              {after && <Tally before={step.before} after={after} />}
              {after && <TestMessage api={api} tally={after} />}
            </>
          )}
          {error && (
            <p className="place-stage-line main-move-error" role="alert">
              {error}
            </p>
          )}
          <div className="runs-dialog-actions">
            {step.kind === 'check' && (
              <>
                <button type="button" className="runs-button" onClick={onClose}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="runs-button"
                  disabled={busy || reachError !== null}
                  onClick={() => void runCheck()}
                >
                  {busy ? 'Checking…' : check ? 'Check again' : 'Check'}
                </button>
                <button
                  type="button"
                  className="runs-button runs-button-primary"
                  disabled={busy || blocked}
                  onClick={() => check && setStep({ kind: 'confirm', check })}
                >
                  Move
                </button>
              </>
            )}
            {step.kind === 'confirm' && (
              <>
                <button
                  type="button"
                  className="runs-button"
                  disabled={busy}
                  onClick={() => setStep({ kind: 'check' })}
                >
                  Back
                </button>
                <button
                  type="button"
                  className="runs-button runs-button-primary"
                  data-variant="danger"
                  disabled={busy}
                  onClick={() => void start(step.check)}
                >
                  {busy ? 'Starting…' : 'Move'}
                </button>
              </>
            )}
            {step.kind === 'move' && cancelled && (
              <button type="button" className="runs-button" onClick={onClose}>
                Close
              </button>
            )}
            {step.kind === 'reconnect' && step.error && (
              <>
                <button type="button" className="runs-button" onClick={onClose}>
                  Close
                </button>
                <button
                  type="button"
                  className="runs-button runs-button-primary"
                  disabled={reachError !== null}
                  onClick={() => void reconnect(step.id, step.before, reach)}
                >
                  Try again
                </button>
              </>
            )}
            {step.kind === 'done' && (
              <>
                <button type="button" className="runs-button" onClick={onGoBack}>
                  Go back…
                </button>
                <button type="button" className="runs-button runs-button-primary" onClick={onClose}>
                  Done
                </button>
              </>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
