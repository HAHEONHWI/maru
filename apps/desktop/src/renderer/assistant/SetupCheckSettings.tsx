import * as Dialog from '@radix-ui/react-dialog'
import { useCallback, useEffect, useId, useState } from 'react'
import type { SetupLocationView, SetupSnapshot, SetupToolRowView } from '../../shared/setup'
import { usePortalContainer } from './context'

type Status =
  | { kind: 'loading' }
  | { kind: 'ready'; snapshot: SetupSnapshot }
  | { kind: 'failed'; reason: string }

function ToolRow({
  location,
  row,
  homebrewInstallCommand,
  onChanged,
}: {
  location: SetupLocationView
  row: SetupToolRowView
  homebrewInstallCommand: string
  onChanged(): void
}) {
  const [busy, setBusy] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const container = usePortalContainer()
  const titleId = useId()

  const copyTarget = row.needsHomebrew ? homebrewInstallCommand : row.command

  async function copy() {
    if (!copyTarget || !window.maru?.setup) return
    setMessage(null)
    try {
      await window.maru.setup.copy(copyTarget)
      setMessage('Copied.')
    } catch {
      setMessage('Could not copy.')
    }
  }

  async function install() {
    if (!row.command || !window.maru?.setup) return
    setConfirmOpen(false)
    setBusy(true)
    setMessage(null)
    try {
      const result = await window.maru.setup.install({
        location: location.location,
        command: row.command,
      })
      if (!result.ok) setMessage(result.reason)
      else {
        setMessage('Installed.')
        onChanged()
      }
    } catch {
      setMessage('Could not run the install command.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="setup-tool-row" data-present={row.present || undefined}>
      <div className="setup-tool-text">
        <div className="setup-tool-title">
          <span className="settings-row-label">{row.label}</span>
          <span className="setup-tool-badge" data-level={row.level}>
            {row.level === 'required' ? 'Required' : 'Optional'}
          </span>
          <span className="setup-tool-badge" data-state={row.present ? 'ok' : 'missing'}>
            {row.present ? 'Present' : 'Missing'}
          </span>
        </div>
        <p className="settings-row-description">{row.why}</p>
        {row.needsHomebrew ? (
          <p className="runs-note" role="status">
            Homebrew is not installed. Copy the Homebrew install command, then install {row.label}.
          </p>
        ) : null}
        {copyTarget ? <pre className="setup-tool-command">{copyTarget}</pre> : null}
        {message ? (
          <p className="runs-note" role="status">
            {message}
          </p>
        ) : null}
      </div>
      <div className="setup-tool-actions">
        {copyTarget ? (
          <button type="button" className="runs-button" onClick={() => void copy()} disabled={busy}>
            Copy command
          </button>
        ) : null}
        {row.command && !row.present ? (
          <>
            <button
              type="button"
              className="runs-button runs-button-primary"
              onClick={() => setConfirmOpen(true)}
              disabled={busy}
            >
              {busy ? 'Installing…' : 'Install'}
            </button>
            <Dialog.Root open={confirmOpen} onOpenChange={setConfirmOpen}>
              <Dialog.Portal container={container}>
                <Dialog.Overlay className="runs-dialog-overlay" />
                <Dialog.Content className="runs-dialog" aria-labelledby={titleId}>
                  <Dialog.Title className="runs-dialog-title" id={titleId}>
                    Run install on {location.label}?
                  </Dialog.Title>
                  <Dialog.Description className="runs-dialog-description">
                    Maru will run this exact command on {location.label}:
                  </Dialog.Description>
                  <pre className="setup-tool-command">{row.command}</pre>
                  <div className="runs-dialog-actions">
                    <Dialog.Close asChild>
                      <button type="button" className="runs-button">
                        Cancel
                      </button>
                    </Dialog.Close>
                    <button
                      type="button"
                      className="runs-button runs-button-primary"
                      onClick={() => void install()}
                    >
                      Install
                    </button>
                  </div>
                </Dialog.Content>
              </Dialog.Portal>
            </Dialog.Root>
          </>
        ) : null}
      </div>
    </div>
  )
}

function LocationCard({
  location,
  homebrewInstallCommand,
  onChanged,
}: {
  location: SetupLocationView
  homebrewInstallCommand: string
  onChanged(): void
}) {
  return (
    <section aria-label={location.label}>
      <h4 className="settings-group-title setup-location-title">{location.label}</h4>
      <div className="settings-card">
        {location.probe.problem ? (
          <p className="runs-error setup-tool-problem" role="alert">
            {location.probe.problem}
          </p>
        ) : (
          <div className="setup-tool-list">
            {location.rows.map((row) => (
              <ToolRow
                key={row.id}
                location={location}
                row={row}
                homebrewInstallCommand={homebrewInstallCommand}
                onChanged={onChanged}
              />
            ))}
          </div>
        )}
      </div>
    </section>
  )
}

export function SetupCheckSettings() {
  const [status, setStatus] = useState<Status>(() =>
    window.maru?.setup
      ? { kind: 'loading' }
      : { kind: 'failed', reason: 'Setup check needs the desktop app.' },
  )

  const load = useCallback(async () => {
    if (!window.maru?.setup) {
      setStatus({ kind: 'failed', reason: 'Setup check needs the desktop app.' })
      return
    }
    setStatus({ kind: 'loading' })
    try {
      const snapshot = await window.maru.setup.snapshot()
      setStatus({ kind: 'ready', snapshot })
    } catch {
      setStatus({ kind: 'failed', reason: 'Could not read host tools.' })
    }
  }, [])

  useEffect(() => {
    if (!window.maru?.setup) return
    let live = true
    void window.maru.setup.snapshot().then(
      (snapshot) => {
        if (live) setStatus({ kind: 'ready', snapshot })
      },
      () => {
        if (live) setStatus({ kind: 'failed', reason: 'Could not read host tools.' })
      },
    )
    return () => {
      live = false
    }
  }, [])

  async function dismiss() {
    if (!window.maru?.setup) return
    await window.maru.setup.dismiss()
    await load()
  }

  if (status.kind === 'loading') return <p className="settings-value">Checking host tools…</p>
  if (status.kind === 'failed') {
    return (
      <p className="runs-error" role="alert">
        {status.reason}
      </p>
    )
  }

  const { snapshot } = status
  const missingRequired = snapshot.locations.some((location) =>
    location.rows.some((row) => row.level === 'required' && !row.present),
  )

  return (
    <div className="setup-check">
      <p className="settings-lede">
        Required and optional tools for this computer and each runs location. Install runs the exact
        command after you confirm it.
      </p>
      {snapshot.locations.map((location) => (
        <LocationCard
          key={location.location}
          location={location}
          homebrewInstallCommand={snapshot.homebrewInstallCommand}
          onChanged={() => void load()}
        />
      ))}
      {missingRequired && snapshot.openOnLaunch ? (
        <div className="setup-check-footer">
          <button type="button" className="runs-button" onClick={() => void dismiss()}>
            Don&apos;t show on launch
          </button>
        </div>
      ) : null}
      <div className="setup-check-footer">
        <button type="button" className="runs-button" onClick={() => void load()}>
          Recheck
        </button>
      </div>
    </div>
  )
}
