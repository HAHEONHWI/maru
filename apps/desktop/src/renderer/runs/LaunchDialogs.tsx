import * as Dialog from '@radix-ui/react-dialog'
import * as RadioGroup from '@radix-ui/react-radio-group'
import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react'
import {
  parseAbsolutePath,
  parseLocationId,
  PROMPT_MAX_CHARS,
  type LocationCapabilities,
  type LocationId,
  type LocationView,
  type RunEngine,
  type WorkspacesSettingsView,
} from '../../shared/runs'
import { requestOpenSettings } from '../assistant/settingsNav'
import { Hint } from '../assistant/ui'
import { ENGINE_LABEL } from './format'
import { openSessionInPane } from '../workspace/workspaceStore'
import { subscribeRunLaunch } from './launchRequests'
import { lastTerminalPlace, openNewTerminal, type TerminalPlace } from './newTerminal'
import { sessionOpened } from './useRuns'

const ENGINES = Object.keys(ENGINE_LABEL) as RunEngine[]
const FOLDER_HINT = 'Enter a folder that starts with / or ~.'

type Submit = { kind: 'idle' } | { kind: 'busy' } | { kind: 'failed'; reason: string }

type Destination =
  | { kind: 'loading' }
  | { kind: 'failed' }
  | {
      kind: 'ready'
      locations: readonly LocationView[]
      location: LocationId
      label: string
      recents: readonly string[]
      /** Null while the location is being asked. */
      capabilities: LocationCapabilities | null
      notifyRunComplete: boolean
    }

/** The chosen location, starting at `initial` or the default from Settings, and what it can run. */
function useDestination(initial?: LocationId): [Destination, (location: LocationId) => void] {
  const [view, setView] = useState<WorkspacesSettingsView | 'failed' | null>(null)
  const [chosen, setChosen] = useState<LocationId | null>(initial ?? null)
  const [capabilities, setCapabilities] = useState<LocationCapabilities | null>(null)

  useEffect(() => {
    let live = true
    window.maru.runs.settings().then(
      (next) => live && setView(next),
      () => live && setView('failed'),
    )
    return () => {
      live = false
    }
  }, [])

  const known =
    view && view !== 'failed' && chosen
      ? view.locations.some((candidate) => candidate.id === chosen)
      : false
  const location =
    view && view !== 'failed' ? (known && chosen ? chosen : view.settings.defaultLocation) : null

  useEffect(() => {
    if (!location) return
    let live = true
    window.maru.runs.capabilities(location).then(
      (next) => live && setCapabilities(next),
      () =>
        live &&
        setCapabilities({
          location,
          tmux: false,
          engines: { 'claude-code': false, cursor: false },
          problem: 'Maru could not check what it can run.',
        }),
    )
    return () => {
      live = false
    }
  }, [location])

  if (view === 'failed') return [{ kind: 'failed' }, setChosen]
  if (!view || !location) return [{ kind: 'loading' }, setChosen]
  return [
    {
      kind: 'ready',
      locations: view.locations,
      location,
      label: view.locations.find((candidate) => candidate.id === location)?.label ?? location,
      recents: view.recentFolders[location] ?? [],
      capabilities: capabilities?.location === location ? capabilities : null,
      notifyRunComplete: view.settings.notifyRunComplete,
    },
    setChosen,
  ]
}

function LocationPicker({
  locations,
  value,
  onChange,
}: {
  locations: readonly LocationView[]
  value: LocationId
  onChange: (location: LocationId) => void
}) {
  const labelId = useId()
  return (
    <div className="runs-field">
      <span id={labelId} className="runs-field-label">
        Location
      </span>
      <RadioGroup.Root
        className="segmented runs-segmented"
        aria-labelledby={labelId}
        orientation="horizontal"
        value={value}
        onValueChange={(raw) => {
          const location = parseLocationId(raw)
          if (location) onChange(location)
        }}
      >
        {locations.map((location) => (
          <Hint key={location.id} label={location.label}>
            <RadioGroup.Item value={location.id} className="segment">
              {location.label}
            </RadioGroup.Item>
          </Hint>
        ))}
      </RadioGroup.Root>
    </div>
  )
}

function FolderField({
  value,
  recents,
  onChange,
}: {
  value: string
  recents: readonly string[]
  onChange: (folder: string) => void
}) {
  const id = useId()
  return (
    <div className="runs-field">
      <label htmlFor={id} className="runs-field-label">
        Folder
      </label>
      <input
        id={id}
        className="runs-settings-field runs-field-input"
        spellCheck={false}
        autoComplete="off"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      {recents.length > 0 && (
        <div className="runs-chips" role="group" aria-label="Recent folders">
          {recents.map((folder) => (
            <button
              key={folder}
              type="button"
              className="runs-chip"
              aria-pressed={folder === value}
              onClick={() => onChange(folder)}
            >
              {folder}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function SetupCheckLink({ onOpen }: { onOpen?: () => void }) {
  return (
    <button
      type="button"
      className="runs-inline-link"
      onClick={() => {
        onOpen?.()
        requestOpenSettings('setup')
      }}
    >
      Open Setup check
    </button>
  )
}

function LaunchDialog({
  label,
  title,
  wide,
  open: controlledOpen,
  onOpenChange,
  children,
}: {
  /** Trigger button text; omit for a dialog opened by its owner. */
  label?: string
  title: string
  wide?: boolean
  open?: boolean
  onOpenChange?: (open: boolean) => void
  children: (close: () => void) => ReactNode
}) {
  const [localOpen, setLocalOpen] = useState(false)
  const open = controlledOpen ?? localOpen
  const setOpen = onOpenChange ?? setLocalOpen

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      {label ? (
        <Dialog.Trigger asChild>
          <button type="button" className="runs-button">
            {label}
          </button>
        </Dialog.Trigger>
      ) : null}
      <Dialog.Portal>
        <Dialog.Overlay className="runs-dialog-overlay" />
        <Dialog.Content
          className="runs-dialog"
          data-size={wide ? 'wide' : undefined}
          aria-describedby={undefined}
        >
          <Dialog.Title className="runs-dialog-title">{title}</Dialog.Title>
          {children(() => setOpen(false))}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function DialogActions({
  submitLabel,
  disabled,
  submit,
}: {
  submitLabel: string
  disabled: boolean
  submit: Submit
}) {
  return (
    <>
      {submit.kind === 'failed' && (
        <p className="runs-terminal-failure" role="alert">
          {submit.reason}
        </p>
      )}
      <div className="runs-dialog-actions">
        <Dialog.Close asChild>
          <button type="button" className="runs-button">
            Cancel
          </button>
        </Dialog.Close>
        <button
          type="submit"
          className="runs-button runs-button-primary"
          disabled={disabled || submit.kind === 'busy'}
        >
          {submitLabel}
        </button>
      </div>
    </>
  )
}

function DestinationPending({ destination }: { destination: Destination }) {
  return (
    <p className="runs-note" role="status">
      {destination.kind === 'failed' ? 'Could not read the workspaces.' : 'Loading…'}
    </p>
  )
}

function TerminalPlaceForm({
  initial,
  close,
  onSubmit,
}: {
  initial: TerminalPlace
  close: () => void
  onSubmit: (place: TerminalPlace) => Promise<{ ok: true } | { ok: false; reason: string }>
}) {
  const [destination, setLocation] = useDestination(initial.location)
  const [folder, setFolder] = useState(initial.folder)
  const [submit, setSubmit] = useState<Submit>({ kind: 'idle' })
  if (destination.kind !== 'ready') return <DestinationPending destination={destination} />
  const { location, label, capabilities } = destination

  async function open(event: FormEvent) {
    event.preventDefault()
    const path = parseAbsolutePath(folder)
    if (!path) return setSubmit({ kind: 'failed', reason: FOLDER_HINT })
    setSubmit({ kind: 'busy' })
    const result = await onSubmit({ location, folder: path })
    if (!result.ok) return setSubmit({ kind: 'failed', reason: result.reason })
    close()
  }

  return (
    <form className="runs-dialog-form" onSubmit={(event) => void open(event)}>
      <LocationPicker locations={destination.locations} value={location} onChange={setLocation} />
      <FolderField value={folder} recents={destination.recents} onChange={setFolder} />
      <p className="runs-note" role="status">
        {capabilities?.problem ? (
          `${label}: ${capabilities.problem}`
        ) : capabilities && !capabilities.tmux ? (
          <>
            tmux is not installed on {label}. This terminal ends when Maru quits.{' '}
            <SetupCheckLink onOpen={close} />
          </>
        ) : null}
      </p>
      <DialogActions submitLabel="Open" disabled={false} submit={submit} />
    </form>
  )
}

/** Why Start is off for this location, or null when a run can start there. */
function runBlocker(capabilities: LocationCapabilities | null, label: string): string | null {
  if (!capabilities) return `Checking ${label}…`
  if (capabilities.problem) return `${label}: ${capabilities.problem}`
  if (!capabilities.tmux) return `tmux is not installed on ${label}. Runs need tmux.`
  if (!ENGINES.some((engine) => capabilities.engines[engine])) {
    return `Neither Claude Code nor Cursor is installed on ${label}.`
  }
  return null
}

function needsSetupLink(capabilities: LocationCapabilities | null): boolean {
  if (!capabilities || capabilities.problem) return false
  if (!capabilities.tmux) return true
  return !ENGINES.some((engine) => capabilities.engines[engine])
}

function NewRunForm({ close, intoPaneId }: { close: () => void; intoPaneId?: string }) {
  const [destination, setLocation] = useDestination()
  const [prompt, setPrompt] = useState('')
  const [chosenEngine, setChosenEngine] = useState<RunEngine | null>(null)
  const [folder, setFolder] = useState('~')
  const [notify, setNotify] = useState<boolean | null>(null)
  const [submit, setSubmit] = useState<Submit>({ kind: 'idle' })
  const ids = { prompt: useId(), engine: useId(), missing: useId(), notify: useId() }
  if (destination.kind !== 'ready') return <DestinationPending destination={destination} />
  const { location, label, capabilities } = destination
  const installed = ENGINES.filter((engine) => capabilities?.engines[engine])
  const engine =
    chosenEngine && installed.includes(chosenEngine) ? chosenEngine : (installed[0] ?? null)
  const blocker = runBlocker(capabilities, label)
  const missing = blocker ? [] : ENGINES.filter((candidate) => !installed.includes(candidate))
  const notifyChecked = notify ?? destination.notifyRunComplete

  async function start(event: FormEvent) {
    event.preventDefault()
    if (!engine) return
    const path = parseAbsolutePath(folder)
    if (!path) return setSubmit({ kind: 'failed', reason: FOLDER_HINT })
    setSubmit({ kind: 'busy' })
    const result = await window.maru.runs
      .launch({ location, engine, folder: path, prompt, notify: notifyChecked })
      .catch(() => ({ ok: false as const, reason: 'Could not start the run.' }))
    if (!result.ok) return setSubmit({ kind: 'failed', reason: result.reason })
    close()
    sessionOpened(result.key)
    openSessionInPane(result.key, { intoPaneId })
  }

  return (
    <form className="runs-dialog-form" onSubmit={(event) => void start(event)}>
      <div className="runs-field">
        <label htmlFor={ids.prompt} className="runs-field-label">
          Prompt
        </label>
        <textarea
          id={ids.prompt}
          className="runs-settings-field runs-field-input runs-prompt"
          maxLength={PROMPT_MAX_CHARS}
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
        />
      </div>
      <LocationPicker locations={destination.locations} value={location} onChange={setLocation} />
      <div className="runs-field">
        <span id={ids.engine} className="runs-field-label">
          Engine
        </span>
        <RadioGroup.Root
          className="segmented runs-segmented"
          aria-labelledby={ids.engine}
          orientation="horizontal"
          value={engine ?? ''}
          onValueChange={(value) => {
            const next = ENGINES.find((candidate) => candidate === value)
            if (next) setChosenEngine(next)
          }}
        >
          {ENGINES.map((candidate) => (
            <RadioGroup.Item
              key={candidate}
              value={candidate}
              className="segment"
              disabled={!installed.includes(candidate)}
              aria-describedby={missing.includes(candidate) ? ids.missing : undefined}
            >
              {ENGINE_LABEL[candidate]}
            </RadioGroup.Item>
          ))}
        </RadioGroup.Root>
        {missing.length > 0 && (
          <p id={ids.missing} className="runs-field-hint">
            {missing.map((candidate) => ENGINE_LABEL[candidate]).join(' and ')} is not installed on{' '}
            {label}.
          </p>
        )}
      </div>
      <FolderField value={folder} recents={destination.recents} onChange={setFolder} />
      <div className="runs-field">
        <label className="runs-field-label" htmlFor={ids.notify}>
          <input
            id={ids.notify}
            type="checkbox"
            checked={notifyChecked}
            onChange={(event) => setNotify(event.target.checked)}
          />{' '}
          Notify the default bot when this run finishes
        </label>
      </div>
      {blocker && (
        <p className="runs-note" role="status">
          {blocker}
          {needsSetupLink(capabilities) ? (
            <>
              {' '}
              <SetupCheckLink onOpen={close} />
            </>
          ) : null}
        </p>
      )}
      <DialogActions
        submitLabel="Start"
        disabled={blocker !== null || !engine || prompt.trim() === ''}
        submit={submit}
      />
    </form>
  )
}

/** Opens a shell right away at the last used place; no dialog (#246). */
export function NewTerminalButton() {
  const [failure, setFailure] = useState<string | null>(null)
  return (
    <>
      <button
        type="button"
        className="runs-button"
        onClick={() => {
          setFailure(null)
          void openNewTerminal().then((result) => {
            if (!result.ok) setFailure(result.reason)
          })
        }}
      >
        New terminal
      </button>
      {failure && (
        <span className="runs-terminal-failure" role="alert">
          {failure}
        </span>
      )}
    </>
  )
}

/** Location and folder for a terminal, opened from the terminal pane's menu. */
export function TerminalPlaceDialog({
  open,
  onOpenChange,
  onSubmit,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSubmit: (place: TerminalPlace) => Promise<{ ok: true } | { ok: false; reason: string }>
}) {
  return (
    <LaunchDialog title="Terminal location" open={open} onOpenChange={onOpenChange}>
      {(close) => (
        <TerminalPlaceForm initial={lastTerminalPlace()} close={close} onSubmit={onSubmit} />
      )}
    </LaunchDialog>
  )
}

export function NewRunDialog() {
  return (
    <LaunchDialog label="New run" title="New run" wide>
      {(close) => <NewRunForm close={close} />}
    </LaunchDialog>
  )
}

/**
 * The New run dialog for the palette and the New pane picker. Mounted by the
 * workspace so a run can start without opening the right rail.
 */
export function RunLaunchHost() {
  const [request, setRequest] = useState<{ intoPaneId?: string } | null>(null)
  useEffect(() => subscribeRunLaunch((next) => setRequest(next)), [])
  return (
    <LaunchDialog
      title="New run"
      wide
      open={request !== null}
      onOpenChange={(open) => {
        if (!open) setRequest(null)
      }}
    >
      {(close) => <NewRunForm close={close} intoPaneId={request?.intoPaneId} />}
    </LaunchDialog>
  )
}
