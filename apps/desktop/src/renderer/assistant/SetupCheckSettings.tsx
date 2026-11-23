import * as Dialog from '@radix-ui/react-dialog'
import { useCallback, useEffect, useId, useState } from 'react'
import { LOCAL_LOCATION } from '../../shared/runs'
import type {
  ServerInstallOutcome,
  SetupLocationView,
  SetupServerApi,
  SetupSnapshot,
  SetupToolRowView,
} from '../../shared/setup'
import { usePortalContainer } from './context'
import { createFakeServerInstall, fakeServerInstallMode } from './fakeServerInstall'
import { getStartedApi, reopenGetStarted } from './getStartedPrefs'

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

const SERVER_INSTALL_COMMAND = 'sh install.sh --server --service'
const LOG_LINES = 8

function resolveServerApi(): SetupServerApi | null {
  const query = new URLSearchParams(window.location.search)
  if (query.get('fake') === '1') return createFakeServerInstall(fakeServerInstallMode(query))
  return window.maru?.setup ?? null
}

type ServerRun =
  | { kind: 'idle' }
  | { kind: 'running'; pairOnly: boolean }
  | { kind: 'done'; outcome: ServerInstallOutcome }

function outcomeText(outcome: ServerInstallOutcome): string {
  switch (outcome.kind) {
    case 'paired':
      return outcome.installed
        ? 'Installed and paired. Bots on this server appear in the sidebar.'
        : 'Paired with Maru Server on this computer.'
    case 'already-paired':
      return `Maru Server is installed. This computer stays paired with ${outcome.url}.`
    case 'installed-remote':
      return `Installed on ${outcome.label}. It listens on loopback there, so give it an address this computer can reach, run maru device pair on ${outcome.label}, and pair in Settings → Connection.`
    case 'cancelled':
      return 'Install cancelled. A previous install stays as it was.'
    case 'failed':
      return outcome.reason
  }
}

function ServerRow({
  api,
  location,
  pairedServer,
}: {
  api: SetupServerApi
  location: SetupLocationView
  pairedServer: string | null
}) {
  const [run, setRun] = useState<ServerRun>({ kind: 'idle' })
  const [log, setLog] = useState<readonly string[]>([])
  const [confirmOpen, setConfirmOpen] = useState(false)
  const container = usePortalContainer()
  const titleId = useId()
  const local = location.location === LOCAL_LOCATION
  const doneOutcome = run.kind === 'done' ? run.outcome : null
  const installed =
    location.server.installed ||
    (doneOutcome !== null && doneOutcome.kind !== 'failed' && doneOutcome.kind !== 'cancelled')
  const paired =
    pairedServer ??
    (doneOutcome?.kind === 'paired' || doneOutcome?.kind === 'already-paired'
      ? doneOutcome.url
      : null)
  const running = run.kind === 'running'

  async function start(pairOnly: boolean) {
    setConfirmOpen(false)
    setLog([])
    setRun({ kind: 'running', pairOnly })
    const stop = api.onServerInstallProgress((line) =>
      setLog((lines) => [...lines, line].slice(-LOG_LINES)),
    )
    try {
      const outcome = await api.installServer(location.location)
      setRun({ kind: 'done', outcome })
    } catch {
      setRun({
        kind: 'done',
        outcome: { kind: 'failed', reason: 'Could not run the Maru Server installer.' },
      })
    } finally {
      stop()
    }
  }

  const description = local
    ? 'Runs your bots on this computer. Install builds it from the release source with the installer that ships with Maru, starts the user service, and pairs this computer. It needs Node 24 and npm.'
    : `Runs your bots on ${location.label}. Install runs the installer that ships with Maru there over ssh and starts the user service. It needs Node 24 and npm on ${location.label}.`

  return (
    <div className="setup-tool-row" data-present={installed || undefined}>
      <div className="setup-tool-text">
        <div className="setup-tool-title">
          <span className="settings-row-label">Maru Server</span>
          <span className="setup-tool-badge" data-state={installed ? 'ok' : undefined}>
            {installed ? 'Installed' : 'Not installed'}
          </span>
          {location.server.version ? (
            <span className="setup-tool-badge">{location.server.version}</span>
          ) : null}
        </div>
        <p className="settings-row-description">{description}</p>
        {local && paired && run.kind === 'idle' ? (
          <p className="runs-note">This computer is paired with {paired}.</p>
        ) : null}
        {running ? (
          <p className="runs-note" role="status">
            {run.pairOnly ? 'Pairing…' : 'Installing Maru Server. This can take a few minutes.'}
          </p>
        ) : null}
        {log.length > 0 ? (
          <pre className="setup-tool-command setup-server-log" aria-label="Installer output">
            {log.join('\n')}
          </pre>
        ) : null}
        {doneOutcome ? (
          doneOutcome.kind === 'failed' ? (
            <p className="runs-error" role="alert">
              {outcomeText(doneOutcome)}
            </p>
          ) : (
            <p className="runs-note" role="status">
              {outcomeText(doneOutcome)}
            </p>
          )
        ) : null}
      </div>
      <div className="setup-tool-actions">
        {running ? (
          <button
            type="button"
            className="runs-button"
            onClick={() => void api.cancelServerInstall()}
          >
            Cancel
          </button>
        ) : null}
        {!running && !installed ? (
          <>
            <button
              type="button"
              className="runs-button runs-button-primary"
              onClick={() => setConfirmOpen(true)}
            >
              Install Maru Server
            </button>
            <Dialog.Root open={confirmOpen} onOpenChange={setConfirmOpen}>
              <Dialog.Portal container={container}>
                <Dialog.Overlay className="runs-dialog-overlay" />
                <Dialog.Content className="runs-dialog" aria-labelledby={titleId}>
                  <Dialog.Title className="runs-dialog-title" id={titleId}>
                    Install Maru Server on {location.label}?
                  </Dialog.Title>
                  <Dialog.Description className="runs-dialog-description">
                    Maru will run its installer on {location.label}:
                  </Dialog.Description>
                  <pre className="setup-tool-command">{SERVER_INSTALL_COMMAND}</pre>
                  <p className="runs-dialog-description">
                    {local
                      ? 'It installs into your home folder without sudo, starts the user service, and then pairs this computer.'
                      : 'It installs into your home folder there without sudo and starts the user service.'}
                  </p>
                  <div className="runs-dialog-actions">
                    <Dialog.Close asChild>
                      <button type="button" className="runs-button">
                        Cancel
                      </button>
                    </Dialog.Close>
                    <button
                      type="button"
                      className="runs-button runs-button-primary"
                      onClick={() => void start(false)}
                    >
                      Install
                    </button>
                  </div>
                </Dialog.Content>
              </Dialog.Portal>
            </Dialog.Root>
          </>
        ) : null}
        {!running && installed && local && !paired ? (
          <button
            type="button"
            className="runs-button runs-button-primary"
            onClick={() => void start(true)}
          >
            Pair this computer
          </button>
        ) : null}
      </div>
    </div>
  )
}

function LocationCard({
  location,
  homebrewInstallCommand,
  pairedServer,
  serverApi,
  onChanged,
}: {
  location: SetupLocationView
  homebrewInstallCommand: string
  pairedServer: string | null
  serverApi: SetupServerApi | null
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
            {serverApi ? (
              <ServerRow api={serverApi} location={location} pairedServer={pairedServer} />
            ) : null}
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
  const [serverApi] = useState(resolveServerApi)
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
        Maru Server and the required and optional tools for this computer and each runs location.
        Install runs the exact command after you confirm it.
      </p>
      {snapshot.locations.map((location) => (
        <LocationCard
          key={location.location}
          location={location}
          homebrewInstallCommand={snapshot.homebrewInstallCommand}
          pairedServer={snapshot.pairedServer}
          serverApi={serverApi}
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
        {getStartedApi() ? (
          <button type="button" className="runs-button" onClick={() => void reopenGetStarted()}>
            Show Get started
          </button>
        ) : null}
        <button type="button" className="runs-button" onClick={() => void load()}>
          Recheck
        </button>
      </div>
    </div>
  )
}
