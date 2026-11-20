import * as Dialog from '@radix-ui/react-dialog'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  LOCAL_LOCATION,
  parseSessionKey,
  runName,
  sessionKey as makeSessionKey,
  type SessionKey,
  type SessionRef,
} from '../../shared/runs'
import { useResolvedAppearance } from '../assistant/agentAppearance'
import { Conversation } from '../assistant/Conversation'
import { useAssistant, useAssistantState, useNow } from '../assistant/context'
import { formatBytes, formatAge } from '../assistant/format'
import { Icon } from '../assistant/icons'
import { selectCurrentAgent, selectTranscript } from '../assistant/store'
import { IconButton } from '../assistant/ui'
import { locationLabel, STATE_LABEL } from '../runs/format'
import { remoteCwd, remoteLabel, useRemoteShell } from '../runs/remoteShell'
import { LocationBadge } from '../runs/RunsSection'
import { TerminalPlaceDialog } from '../runs/LaunchDialogs'
import { openNewTerminal } from '../runs/newTerminal'
import { ConfirmAction, SessionTerminal, type SessionPaneApi } from '../runs/SessionTerminal'
import { refreshRuns, sessionOpened, useRuns } from '../runs/useRuns'
import { BrowserPaneBody } from './BrowserPaneBody'
import { NewPanePicker } from './NewPanePicker'
import { PaneHeader, type PaneMoveAction } from './PaneHeader'
import { paneAccessibleName } from './paneLabel'
import { useClosePane, usePaneWindowMode } from './paneWindowContext'
import { findTabGroup, type PaneNode } from './splitTree'
import { usePaneActivity } from './usePaneActivity'
import { paneShortcutLabels } from './workspaceKeys'
import { restoreSessionStatus } from './restoreSessionStatus'
import {
  consumeCloseRequest,
  detachTab,
  mergePaneIntoTabs,
  replacePaneSession,
  requestDockBack,
  requestPopOut,
  subscribeCloseRequest,
  toggleMaximize,
  useWorkspaceState,
} from './workspaceStore'

export { PaneWindowProvider } from './paneWindowContext'

type LibraryFilter = 'all' | 'media' | 'files'

function isMedia(mimeType: string): boolean {
  return /^(image|video|audio)\//.test(mimeType)
}

function ChatLibraryMenu() {
  const state = useAssistantState()
  const now = useNow(true, 60_000)
  const [open, setOpen] = useState(false)
  const [filter, setFilter] = useState<LibraryFilter>('all')
  const transcript = selectTranscript(state)
  const attachments = (transcript?.status === 'ready' ? transcript.messages : []).flatMap(
    (message) =>
      message.attachments.map((attachment, index) => ({
        key: `${message.id}-${index}`,
        attachment,
        timestamp: message.timestamp,
      })),
  )
  const shown = attachments.filter(
    ({ attachment }) => filter === 'all' || (filter === 'media') === isMedia(attachment.mimeType),
  )

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild>
        <IconButton
          className="pane-header-button"
          label="Library"
          icon="file"
          iconSize={14}
          size="sm"
        />
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="runs-dialog-overlay" />
        <Dialog.Content className="pane-library-dialog" aria-describedby={undefined}>
          <Dialog.Title className="pane-library-title">Library</Dialog.Title>
          <div className="filter-chips" role="group" aria-label="Filter files">
            {(
              [
                ['all', 'All'],
                ['media', 'Media'],
                ['files', 'Files'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className="filter-chip"
                aria-pressed={filter === id}
                onClick={() => setFilter(id)}
              >
                {label}
              </button>
            ))}
          </div>
          {shown.length === 0 ? (
            <p className="rail-empty">Files shared in this chat show up here.</p>
          ) : (
            <ul className="library-list">
              {shown.map(({ key, attachment, timestamp }) => (
                <li key={key} className="library-row">
                  <span className="library-icon">
                    <Icon name={isMedia(attachment.mimeType) ? 'image' : 'file'} size={16} />
                  </span>
                  <span className="library-row-text">
                    <span className="library-row-title">{attachment.name}</span>
                    <span className="library-row-detail">
                      {formatBytes(attachment.size)} · {formatAge(timestamp, now)}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
          <div className="pane-library-actions">
            <Dialog.Close asChild>
              <button type="button" className="runs-button">
                Close
              </button>
            </Dialog.Close>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

export function CloseTerminalDialog({
  open,
  name,
  onOpenChange,
  onConfirm,
  onCloseAnyway,
}: {
  open: boolean
  name: string
  onOpenChange: (open: boolean) => void
  onConfirm: () => Promise<void>
  /** Closes only the pane, leaving the shell, when Maru could not end it. */
  onCloseAnyway: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const closeButtonRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (open && failure) closeButtonRef.current?.focus()
  }, [open, failure])

  async function confirm() {
    setBusy(true)
    setFailure(null)
    try {
      await onConfirm()
      onOpenChange(false)
    } catch {
      setFailure('Could not close the terminal.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={(next) => onOpenChange(next && !busy)}>
      <Dialog.Portal>
        <Dialog.Overlay className="runs-dialog-overlay" />
        <Dialog.Content
          className="runs-dialog"
          onOpenAutoFocus={(event) => {
            event.preventDefault()
            closeButtonRef.current?.focus()
          }}
        >
          <Dialog.Title className="runs-dialog-title">Close {name}?</Dialog.Title>
          <Dialog.Description className="runs-dialog-description">
            Maru ends the shell and anything still running in it.
          </Dialog.Description>
          {failure && (
            <p className="runs-terminal-failure" role="alert">
              {failure}
            </p>
          )}
          <div className="runs-dialog-actions">
            <Dialog.Close asChild>
              <button type="button" className="runs-button" disabled={busy}>
                Cancel
              </button>
            </Dialog.Close>
            {failure ? (
              <button
                ref={closeButtonRef}
                type="button"
                className="runs-button runs-button-danger"
                onClick={() => {
                  onOpenChange(false)
                  onCloseAnyway()
                }}
              >
                Close anyway
              </button>
            ) : (
              <button
                ref={closeButtonRef}
                type="button"
                className="runs-button runs-button-danger"
                disabled={busy}
                onClick={() => void confirm()}
              >
                {busy ? 'Closing…' : 'Close terminal'}
              </button>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function usePaneMoveActions(
  pane: PaneNode,
  title: string,
  poppedOut: boolean,
  windowId: string | null,
): readonly PaneMoveAction[] {
  const { tree } = useWorkspaceState()
  if (pane.kind === 'new') return []
  if (poppedOut) {
    return windowId
      ? [{ id: 'tabs', label: 'Move to tabs', onSelect: () => requestDockBack(windowId, 'tabs') }]
      : []
  }
  if (findTabGroup(tree, pane.id)) {
    return [
      { id: 'pane', label: 'Move to new pane', onSelect: () => detachTab(pane.id) },
      {
        id: 'window',
        label: 'Move to window',
        onSelect: () => detachTab(pane.id, { kind: 'window', title }),
      },
    ]
  }
  return [{ id: 'tabs', label: 'Move to tabs', onSelect: () => mergePaneIntoTabs(pane.id) }]
}

function PaneShell({
  pane,
  focused,
  maximized,
  concealed,
  title,
  accessibleName,
  secondary,
  leadingActions,
  onClose,
  children,
}: {
  pane: PaneNode
  focused: boolean
  maximized: boolean
  concealed?: boolean
  title: string
  accessibleName: string
  secondary?: ReactNode
  leadingActions?: ReactNode
  onClose: () => void
  children: ReactNode
}) {
  const { platform } = useAssistant()
  const shortcuts = paneShortcutLabels(platform)
  const { poppedOut, windowId } = usePaneWindowMode()
  const moveActions = usePaneMoveActions(pane, title, poppedOut, windowId)

  useEffect(() => {
    return subscribeCloseRequest(() => {
      if (consumeCloseRequest(pane.id)) onClose()
    })
  }, [pane.id, onClose])

  return (
    <section
      className="workspace-pane"
      tabIndex={-1}
      data-kind={pane.kind}
      data-focused={focused || undefined}
      data-popped-out={poppedOut || undefined}
      data-concealed={concealed || undefined}
      aria-label={accessibleName}
      aria-hidden={concealed || undefined}
    >
      <PaneHeader
        kind={pane.kind}
        title={title}
        secondary={secondary}
        focused={focused}
        leadingActions={leadingActions}
        maximized={maximized}
        maximizeShortcut={shortcuts.maximize}
        closeShortcut={shortcuts.close}
        popOutShortcut={shortcuts.popOut}
        poppedOut={poppedOut}
        moveActions={moveActions}
        onPopOut={poppedOut ? undefined : () => requestPopOut(pane.id, title)}
        onDockBack={poppedOut && windowId ? () => requestDockBack(windowId) : undefined}
        onMaximize={() => toggleMaximize(pane.id)}
        onClose={onClose}
      />
      <div className="workspace-pane-body">{children}</div>
    </section>
  )
}

function ChatPaneBody({
  pane,
  focused,
  maximized,
  concealed,
  onOpenConnection,
}: {
  pane: PaneNode
  focused: boolean
  maximized: boolean
  concealed?: boolean
  onOpenConnection(): void
}) {
  const state = useAssistantState()
  const agent = selectCurrentAgent(state)
  const appearance = useResolvedAppearance(agent?.id ?? '', agent?.name ?? '')
  const rawSessionTitle =
    state.view?.session?.kind === 'existing'
      ? state.index.sessions.find((session) => session.key === state.view?.session?.key)?.title
      : null
  const sessionTitle =
    rawSessionTitle && rawSessionTitle.toLowerCase() !== 'main' ? rawSessionTitle : null
  const title = appearance.displayName || sessionTitle || 'Chat'
  const secondary = sessionTitle && sessionTitle !== title ? sessionTitle : undefined
  const closePane = useClosePane(pane.id)

  return (
    <PaneShell
      pane={pane}
      focused={focused}
      maximized={maximized}
      concealed={concealed}
      title={title}
      accessibleName={paneAccessibleName('chat', title)}
      secondary={secondary}
      leadingActions={<ChatLibraryMenu />}
      onClose={closePane}
    >
      <Conversation onOpenConnection={onOpenConnection} visible={!concealed} />
    </PaneShell>
  )
}

/** The pane's overflow menu: settings that do not earn a header button. */
function SessionPaneMenu({
  api,
  onChangePlace,
}: {
  api: SessionPaneApi | null
  onChangePlace?: () => void
}) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <IconButton
          className="pane-header-button"
          label="More terminal options"
          icon="more"
          iconSize={14}
          size="sm"
        />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="menu" side="bottom" align="end" sideOffset={6}>
          {onChangePlace ? (
            <DropdownMenu.Item className="menu-item" onSelect={onChangePlace}>
              Change location or folder…
            </DropdownMenu.Item>
          ) : null}
          <DropdownMenu.CheckboxItem
            className="menu-item"
            checked={api?.screenReader ?? false}
            disabled={!api}
            onCheckedChange={(on) => api?.setScreenReader(on)}
          >
            Screen reader mode
          </DropdownMenu.CheckboxItem>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

function SessionPaneBody({
  pane,
  focused,
  maximized,
  concealed,
  sessionKey,
  sessionRef,
}: {
  pane: PaneNode
  focused: boolean
  maximized: boolean
  concealed?: boolean
  sessionKey: SessionKey
  sessionRef: SessionRef
}) {
  const { listing } = useRuns()
  const [paneApi, setPaneApi] = useState<SessionPaneApi | null>(null)
  const [placeOpen, setPlaceOpen] = useState(false)
  const [confirmClose, setConfirmClose] = useState(false)
  const [restarting, setRestarting] = useState(false)
  const [restartFailure, setRestartFailure] = useState<string | null>(null)
  const [paneEl, setPaneEl] = useState<HTMLElement | null>(null)
  const onPaneApi = useCallback((api: SessionPaneApi | null) => setPaneApi(api), [])
  const closePane = useClosePane(pane.id)
  const activity = usePaneActivity({
    focused,
    concealed: Boolean(concealed),
    element: paneEl,
  })

  const isTerm = sessionRef.kind === 'term'
  const run = listing?.runs.find((candidate) => candidate.key === sessionKey)
  const terminal = listing?.terminals.find((candidate) => candidate.key === sessionKey)
  const name = isTerm ? (terminal?.name ?? sessionRef.id) : (run?.name ?? runName(sessionRef.id))
  const location = locationLabel(listing?.locations, sessionRef.location)
  const remote = useRemoteShell(sessionKey, isTerm)
  const cwd = remoteCwd(terminal?.cwd, remote)
  const title = name
  // The listing drops a terminal once its shell exits; Restart shell still
  // reopens in the folder it last showed.
  const [lastCwd, setLastCwd] = useState('~')
  if (terminal?.cwd && terminal.cwd !== lastCwd) setLastCwd(terminal.cwd)
  const disconnected = Boolean(paneApi && !paneApi.interactive && paneApi.canReconnect)
  // The shell is gone when a local view drops (nothing but the shell ending
  // closes it) or the listing no longer has the terminal (#304).
  const shellEnded =
    isTerm &&
    disconnected &&
    (sessionRef.location === LOCAL_LOCATION || (listing !== null && !terminal))
  useEffect(() => {
    if (isTerm && disconnected) refreshRuns()
  }, [isTerm, disconnected])
  const secondary = (
    <>
      <LocationBadge label={remoteLabel(location, remote)} />
      {paneApi ? (
        <span className="pane-header-state" role="status">
          {shellEnded ? 'Shell ended' : paneApi.status}
        </span>
      ) : null}
      {!isTerm && run && <span className="pane-header-state">{STATE_LABEL[run.state]}</span>}
      {isTerm && cwd ? <span className="pane-header-cwd">{cwd}</span> : null}
    </>
  )

  async function endShellAndClose() {
    const result = await window.maru.runs.closeTerminal(sessionKey)
    if (!result.ok) throw new Error(result.reason)
    refreshRuns()
    closePane()
  }

  function closeEndedShell() {
    // Nothing is running, so there is nothing to confirm. Ending the session is
    // best effort: a dead PTY or window never keeps the pane open (#304).
    void window.maru.runs
      .closeTerminal(sessionKey)
      .catch(() => undefined)
      .finally(refreshRuns)
    closePane()
  }

  async function restartShell() {
    setRestarting(true)
    setRestartFailure(null)
    const result = await window.maru.runs
      .openTerminal({ location: sessionRef.location, folder: lastCwd })
      .catch(() => ({ ok: false as const, reason: 'Could not open the terminal.' }))
    setRestarting(false)
    if (!result.ok) {
      setRestartFailure(result.reason)
      return
    }
    void window.maru.runs.closeTerminal(sessionKey).catch(() => undefined)
    sessionOpened(result.terminal.key)
    replacePaneSession(pane.id, result.terminal.key)
  }

  function onClose() {
    if (shellEnded) {
      closeEndedShell()
      return
    }
    if (isTerm) {
      setConfirmClose(true)
      return
    }
    // Run panes only detach; the background run keeps going.
    closePane()
  }

  return (
    <div ref={setPaneEl} className="workspace-pane-host" data-activity={activity}>
      <PaneShell
        pane={pane}
        focused={focused}
        maximized={maximized}
        concealed={concealed}
        title={title}
        accessibleName={paneAccessibleName(isTerm ? 'terminal' : 'run', title, location)}
        secondary={secondary}
        leadingActions={
          <>
            {shellEnded ? (
              <button
                type="button"
                className="runs-button"
                disabled={restarting}
                onClick={() => void restartShell()}
              >
                {restarting ? 'Restarting…' : 'Restart shell'}
              </button>
            ) : paneApi?.canReconnect ? (
              <button type="button" className="runs-button" onClick={paneApi.reconnect}>
                Reconnect
              </button>
            ) : null}
            {!isTerm && paneApi?.interactive && run?.state === 'running' ? (
              <ConfirmAction
                label="Stop"
                busyLabel="Stopping…"
                title={`Stop ${name}?`}
                description="Maru sends Ctrl-C to the run. If it is still running 5 seconds later, Maru closes its tmux window. The run is marked as stopped."
                confirmLabel="Stop run"
                failureReason="Could not stop the run."
                run={() => window.maru.runs.stop(sessionKey)}
              />
            ) : null}
            <IconButton
              className="pane-header-button"
              label="Find"
              icon="search"
              iconSize={14}
              size="sm"
              aria-pressed={paneApi?.findOpen || undefined}
              onClick={() => {
                if (!paneApi) return
                if (paneApi.findOpen) paneApi.closeFind()
                else paneApi.openFind()
              }}
            />
            <SessionPaneMenu
              api={paneApi}
              onChangePlace={isTerm ? () => setPlaceOpen(true) : undefined}
            />
          </>
        }
        onClose={onClose}
      >
        {isTerm ? (
          <SessionTerminal
            sessionKey={sessionKey}
            kind="term"
            activity={activity}
            label={`Terminal ${name}`}
            screenLabel={`Shell in terminal ${name}`}
            onPaneApi={onPaneApi}
          />
        ) : (
          <SessionTerminal
            sessionKey={sessionKey}
            kind="run"
            activity={activity}
            label={`Run ${name}`}
            screenLabel={`Terminal for run ${name}`}
            onPaneApi={onPaneApi}
          />
        )}
        {restartFailure && (
          <p className="runs-terminal-failure" role="alert">
            {restartFailure}
          </p>
        )}
        {isTerm && (
          <TerminalPlaceDialog
            open={placeOpen}
            onOpenChange={setPlaceOpen}
            onSubmit={async (place) => {
              const result = await openNewTerminal({ place })
              if (!result.ok) return result
              replacePaneSession(pane.id, result.key)
              return { ok: true }
            }}
          />
        )}
        {isTerm && (
          <CloseTerminalDialog
            open={confirmClose}
            name={name}
            onOpenChange={setConfirmClose}
            onConfirm={endShellAndClose}
            onCloseAnyway={closePane}
          />
        )}
      </PaneShell>
    </div>
  )
}

function NewPaneBody({
  pane,
  focused,
  maximized,
  concealed,
}: {
  pane: PaneNode
  focused: boolean
  maximized: boolean
  concealed?: boolean
}) {
  const closePane = useClosePane(pane.id)
  return (
    <PaneShell
      pane={pane}
      focused={focused}
      maximized={maximized}
      concealed={concealed}
      title="New pane"
      accessibleName={paneAccessibleName('new', 'New pane')}
      onClose={closePane}
    >
      <NewPanePicker paneId={pane.id} />
    </PaneShell>
  )
}

function ReconnectingSessionPane({
  pane,
  focused,
  maximized,
  concealed,
  sessionRef,
  label,
  problem,
}: {
  pane: PaneNode
  focused: boolean
  maximized: boolean
  concealed?: boolean
  sessionRef: SessionRef
  label: string
  problem: string
}) {
  const isTerm = sessionRef.kind === 'term'
  const title = isTerm ? sessionRef.id : runName(sessionRef.id)
  const closePane = useClosePane(pane.id)
  return (
    <PaneShell
      pane={pane}
      focused={focused}
      maximized={maximized}
      concealed={concealed}
      title={title}
      accessibleName={paneAccessibleName(isTerm ? 'terminal' : 'run', title, label)}
      secondary={<LocationBadge label={label} />}
      onClose={closePane}
    >
      <div className="pane-empty pane-reconnecting" role="status">
        <p className="rail-empty">Reconnecting to {label}</p>
        <p className="pane-restore-detail">{problem}</p>
      </div>
    </PaneShell>
  )
}

/** Pane slot kept after restore when the terminal/run is gone (spec 0013, #117). */
function UnavailableSessionPane({
  pane,
  focused,
  maximized,
  concealed,
  sessionRef,
  folder,
}: {
  pane: PaneNode
  focused: boolean
  maximized: boolean
  concealed?: boolean
  sessionRef: SessionRef
  folder: string
}) {
  const { listing } = useRuns()
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const isTerm = sessionRef.kind === 'term'
  const title = isTerm ? sessionRef.id : runName(sessionRef.id)
  const location = locationLabel(listing?.locations, sessionRef.location)
  const closePane = useClosePane(pane.id)
  const message = isTerm
    ? 'This terminal ended when Maru quit.'
    : 'This run is no longer available.'

  async function openNewTerminal() {
    setBusy(true)
    setFailure(null)
    const result = await window.maru.runs
      .openTerminal({ location: sessionRef.location, folder })
      .catch(() => ({ ok: false as const, reason: 'Could not open the terminal.' }))
    setBusy(false)
    if (!result.ok) {
      setFailure(result.reason)
      return
    }
    sessionOpened(result.terminal.key)
    replacePaneSession(pane.id, result.terminal.key)
  }

  return (
    <PaneShell
      pane={pane}
      focused={focused}
      maximized={maximized}
      concealed={concealed}
      title={title}
      accessibleName={paneAccessibleName(isTerm ? 'terminal' : 'run', title, location)}
      secondary={<LocationBadge label={location} />}
      onClose={closePane}
    >
      <div className="pane-empty pane-unavailable" role="status">
        <p className="rail-empty">{message}</p>
        {isTerm && (
          <div className="pane-unavailable-actions">
            <button
              type="button"
              className="runs-button runs-button-primary"
              disabled={busy}
              onClick={() => void openNewTerminal()}
            >
              {busy ? 'Opening…' : 'New terminal'}
            </button>
          </div>
        )}
        {failure && (
          <p className="runs-terminal-failure" role="alert">
            {failure}
          </p>
        )}
      </div>
    </PaneShell>
  )
}

/**
 * After layout restore (or any remount), reattach live sessions through the
 * normal attach path; ended shells and unreachable locations get pane states.
 */
function RestoredSessionPane({
  pane,
  focused,
  maximized,
  concealed,
  sessionKey,
  sessionRef,
}: {
  pane: PaneNode
  focused: boolean
  maximized: boolean
  concealed?: boolean
  sessionKey: SessionKey
  sessionRef: SessionRef
}) {
  const { listing, opening } = useRuns()
  const [folder, setFolder] = useState('~')
  // A session this window just opened is missing from a listing read before it existed (a poll
  // still out, or a slow location): attach, do not call it ended.
  const status = restoreSessionStatus(listing, sessionKey, sessionRef, opening.has(sessionKey))
  const cwd =
    sessionRef.kind === 'term'
      ? (listing?.terminals.find((candidate) => candidate.key === sessionKey)?.cwd ?? null)
      : null
  if (cwd && cwd !== folder) {
    setFolder(cwd)
  }

  if (status.kind === 'reconnecting') {
    return (
      <ReconnectingSessionPane
        pane={pane}
        focused={focused}
        maximized={maximized}
        concealed={concealed}
        sessionRef={sessionRef}
        label={status.label}
        problem={status.problem}
      />
    )
  }

  if (status.kind === 'ended' || status.kind === 'unavailable') {
    return (
      <UnavailableSessionPane
        pane={pane}
        focused={focused}
        maximized={maximized}
        concealed={concealed}
        sessionRef={sessionRef}
        folder={folder}
      />
    )
  }

  // waiting: attach right away so local panes do not wait on a slow listing.
  // ready: SessionTerminal reattaches (runs watching) and audits like open.
  return (
    <SessionPaneBody
      pane={pane}
      focused={focused}
      maximized={maximized}
      concealed={concealed}
      sessionKey={sessionKey}
      sessionRef={sessionRef}
    />
  )
}

/** One pane's chrome + content. Kept mounted by key={pane.id} in the workspace host. */
export function PaneBody({
  pane,
  focused,
  maximized,
  concealed = false,
  pointerPassthrough = false,
  onOpenConnection,
}: {
  pane: PaneNode
  focused: boolean
  maximized: boolean
  /** True when another pane is maximized over this one (#123). */
  concealed?: boolean
  pointerPassthrough?: boolean
  onOpenConnection(): void
}) {
  if (pane.kind === 'chat') {
    return (
      <ChatPaneBody
        pane={pane}
        focused={focused}
        maximized={maximized}
        concealed={concealed}
        onOpenConnection={onOpenConnection}
      />
    )
  }

  if (pane.kind === 'browser') {
    return (
      <BrowserPaneBody
        pane={pane}
        focused={focused}
        maximized={maximized}
        concealed={concealed}
        pointerPassthrough={pointerPassthrough}
      />
    )
  }

  if ((pane.kind === 'terminal' || pane.kind === 'run') && pane.ref) {
    const sessionRef = parseSessionKey(pane.ref)
    if (sessionRef) {
      return (
        <RestoredSessionPane
          pane={pane}
          focused={focused}
          maximized={maximized}
          concealed={concealed}
          sessionKey={makeSessionKey(sessionRef)}
          sessionRef={sessionRef}
        />
      )
    }
  }

  return <NewPaneBody pane={pane} focused={focused} maximized={maximized} concealed={concealed} />
}
