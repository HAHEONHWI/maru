import * as Dialog from '@radix-ui/react-dialog'
import { useEffect, useId, useState } from 'react'
import {
  placeError,
  type PlaceStage,
  type ServerPlace,
  type SetupPlaceApi,
} from '../../shared/setup'
import { usePortalContainer } from './context'
import { Icon } from './icons'
import {
  applyPlaceEvent,
  failedStage,
  finishPlaceRun,
  STAGE_LABELS,
  startPlaceRun,
  type PlaceRun,
} from './placeRun'

export type PlaceChoice = ServerPlace['kind']

const TITLES: Record<PlaceChoice, string> = {
  local: 'This computer',
  ssh: 'Another computer over ssh',
  address: 'A computer that already runs Maru',
}

function plan(place: ServerPlace): string[] {
  switch (place.kind) {
    case 'local':
      return [
        'Check for Node 24 or newer, npm, tmux 3.2 or newer, and 1 GB free.',
        'Install Maru Server in your home folder, without sudo, and start its user service.',
        'Pair this app with it.',
      ]
    case 'ssh': {
      const host = place.host || 'the host'
      return [
        `Check ${host} over ssh: Linux or macOS, Node 24 or newer, npm, tmux 3.2 or newer, 1 GB free.`,
        `Install Maru Server on ${host} in your home folder and start its user service. A server that is already there is kept.`,
        'Get a pairing code over ssh and pair this app through an ssh port forward.',
      ]
    }
    case 'address':
      return ['Check the address.', 'Pair this app with the code.']
  }
}

function StageMark({ state }: { state: PlaceRun['rows'][number]['state'] }) {
  if (state === 'done') return <Icon name="check" size={12} />
  if (state === 'failed') return <span aria-hidden="true">!</span>
  return null
}

function Stages({ run }: { run: PlaceRun }) {
  return (
    <ol className="place-stages">
      {run.rows.map((row) => (
        <li key={row.stage} className="place-stage" data-state={row.state}>
          <span className="place-stage-mark" aria-hidden="true">
            <StageMark state={row.state} />
          </span>
          <span className="place-stage-label">
            {STAGE_LABELS[row.stage]}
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

function PlaceFields({
  hosts,
  place,
  onChange,
}: {
  hosts: readonly string[]
  place: ServerPlace
  onChange(place: ServerPlace): void
}) {
  const listId = useId()
  if (place.kind === 'ssh') {
    return (
      <label className="place-field">
        <span>ssh host</span>
        <input
          className="text-input"
          aria-label="ssh host"
          list={listId}
          spellCheck={false}
          autoComplete="off"
          placeholder="An alias from your ssh config"
          value={place.host}
          onChange={(event) => onChange({ kind: 'ssh', host: event.target.value })}
        />
        <datalist id={listId}>
          {hosts.map((host) => (
            <option key={host} value={host} />
          ))}
        </datalist>
      </label>
    )
  }
  if (place.kind === 'address') {
    return (
      <>
        <label className="place-field">
          <span>Address</span>
          <input
            className="text-input"
            aria-label="Maru Server address"
            spellCheck={false}
            autoComplete="off"
            placeholder="wss://maru.example.com"
            value={place.url}
            onChange={(event) => onChange({ ...place, url: event.target.value })}
          />
        </label>
        <label className="place-field">
          <span>Pairing code</span>
          <input
            className="text-input"
            aria-label="Pairing code"
            spellCheck={false}
            autoComplete="off"
            value={place.code}
            onChange={(event) => onChange({ ...place, code: event.target.value })}
          />
          <small>Run maru device pair there. The code works once, for ten minutes.</small>
        </label>
      </>
    )
  }
  return null
}

function initialPlace(choice: PlaceChoice): ServerPlace {
  if (choice === 'ssh') return { kind: 'ssh', host: '' }
  if (choice === 'address') return { kind: 'address', url: '', code: '' }
  return { kind: 'local' }
}

function trimmed(place: ServerPlace): ServerPlace {
  if (place.kind === 'ssh') return { kind: 'ssh', host: place.host.trim() }
  if (place.kind === 'address') {
    return { kind: 'address', url: place.url.trim(), code: place.code.trim() }
  }
  return place
}

type Props = {
  choice: PlaceChoice
  api: SetupPlaceApi
  /** Closes the dialog and shows the cards again. */
  onClose(): void
}

/** The dialog behind a card of "Choose where Maru lives": what will happen, then one row per stage. */
export function PlaceDialog({ choice, api, onClose }: Props) {
  const container = usePortalContainer()
  const titleId = useId()
  const [place, setPlace] = useState<ServerPlace>(() => initialPlace(choice))
  const [hosts, setHosts] = useState<readonly string[]>([])
  const [run, setRun] = useState<PlaceRun | null>(null)
  const running = run?.result === 'running'

  useEffect(() => {
    if (choice !== 'ssh') return
    let live = true
    void api.placeHosts().then(
      (found) => live && setHosts(found),
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [api, choice])

  useEffect(
    () =>
      api.onPlaceEvent((event) =>
        setRun((current) =>
          current?.result === 'running' ? applyPlaceEvent(current, event) : current,
        ),
      ),
    [api],
  )

  const go = async (from: PlaceStage) => {
    const target = trimmed(place)
    setPlace(target)
    setRun((last) => startPlaceRun(target, from, last))
    const outcome = await api.placeServer(target, from).catch((error: unknown) => ({
      kind: 'failed' as const,
      stage: from,
      reason: error instanceof Error ? error.message : String(error),
    }))
    setRun((current) => (current ? finishPlaceRun(current, outcome) : current))
  }

  const close = () => {
    if (running) void api.cancelPlace()
    onClose()
  }

  const invalid = placeError(trimmed(place))
  const retryFrom = run ? failedStage(run) : null

  return (
    <Dialog.Root open onOpenChange={(open) => !open && close()}>
      <Dialog.Portal container={container}>
        <Dialog.Overlay className="runs-dialog-overlay" />
        <Dialog.Content
          className="runs-dialog place-dialog"
          aria-labelledby={titleId}
          aria-describedby={undefined}
          data-choice={choice}
        >
          <Dialog.Title className="runs-dialog-title" id={titleId}>
            {TITLES[choice]}
          </Dialog.Title>
          {run === null ? (
            <>
              <PlaceFields hosts={hosts} place={place} onChange={setPlace} />
              <p className="runs-dialog-description">This app will:</p>
              <ol className="place-plan">
                {plan(trimmed(place)).map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
            </>
          ) : (
            <Stages run={run} />
          )}
          {run?.notes.map((note) => (
            <p key={note} className="place-note" role="note">
              {note}
            </p>
          ))}
          {run?.result === 'connected' ? (
            <p className="runs-dialog-description" role="status">
              Connected. Your bots will live here.
            </p>
          ) : null}
          <div className="runs-dialog-actions">
            {run === null ? (
              <>
                <button type="button" className="runs-button" onClick={close}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="runs-button runs-button-primary"
                  disabled={invalid !== null}
                  onClick={() => void go('check')}
                >
                  {choice === 'address' ? 'Pair' : 'Install and connect'}
                </button>
              </>
            ) : running ? (
              <button type="button" className="runs-button" onClick={() => void api.cancelPlace()}>
                Cancel
              </button>
            ) : run.result === 'connected' ? (
              <button type="button" className="runs-button runs-button-primary" onClick={onClose}>
                Done
              </button>
            ) : (
              <>
                <button type="button" className="runs-button" onClick={onClose}>
                  Choose another place
                </button>
                <button
                  type="button"
                  className="runs-button runs-button-primary"
                  onClick={() => void go(retryFrom ?? 'check')}
                >
                  Try again
                </button>
              </>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
