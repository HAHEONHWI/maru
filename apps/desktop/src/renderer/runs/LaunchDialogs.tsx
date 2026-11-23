import * as Dialog from '@radix-ui/react-dialog'
import * as RadioGroup from '@radix-ui/react-radio-group'
import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react'
import {
  parseAbsolutePath,
  parseLocationId,
  type LocationCapabilities,
  type LocationId,
  type LocationView,
  type WorkspacesSettingsView,
} from '../../shared/runs'
import { requestOpenSettings } from '../assistant/settingsNav'
import { Hint } from '../assistant/ui'
import { lastTerminalPlace, openNewTerminal, type TerminalPlace } from './newTerminal'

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
      capabilities: LocationCapabilities | null
    }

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
  title,
  open,
  onOpenChange,
  children,
}: {
  title: string
  open: boolean
  onOpenChange: (open: boolean) => void
  children: (close: () => void) => ReactNode
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="runs-dialog-overlay" />
        <Dialog.Content className="runs-dialog" aria-describedby={undefined}>
          <Dialog.Title className="runs-dialog-title">{title}</Dialog.Title>
          {children(() => onOpenChange(false))}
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
