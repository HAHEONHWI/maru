import type {
  BrowserWindow,
  Clipboard,
  IpcMain,
  IpcMainEvent,
  IpcMainInvokeEvent,
  WebContents,
} from 'electron'
import { hostname } from 'node:os'
import { broadcastToWindows } from '../broadcast'
import {
  INPUT_MAX_BYTES,
  LOCAL_LOCATION,
  PROMPT_MAX_CHARS,
  RUNS_CHANNEL,
  SCROLL_MAX_LINES,
  TERMINAL_SESSION,
  TERMINAL_SIZE,
  mainSessionForBot,
  parseAbsolutePath,
  parseGatewaySessionKey,
  parseLocationId,
  parseSessionKey,
  parseWorkspacesSettings,
  sessionKey,
  sshLocation,
  type AttachResult,
  type LaunchResult,
  type LocatedRun,
  type LocationCapabilities,
  type LocationId,
  type LocationListing,
  type NodeStatus,
  type OpenTerminalResult,
  type PlaceSettings,
  type RunControl,
  type RunEngine,
  type RunSummary,
  type RunsListing,
  type SaveSettingsResult,
  type SessionKey,
  type SessionRef,
  type StopResult,
  type TerminalSummary,
  type WorkspacesSettings,
  type WorkspacesSettingsView,
} from '../../shared/runs'
import {
  createAttachments,
  ptyEnv,
  type RunSink,
  type SpawnPty,
  type TermSize,
} from './attachments'
import type { MainLog } from '../log'
import type { RunsAudit } from './audit'
import { byStart } from './discovery'
import {
  createCompletionNotifier,
  type NotifySendInput,
  type NotifySendResult,
} from './notify-complete'
import type { RemoteShell } from '../../shared/remote-shell'
import { createPlainTerminals } from './plain-terminals'
import {
  createForegroundReader,
  createRemoteShellWatch,
  probeTmuxPane,
  type ReadForeground,
} from './remote-shell'
import type { StoredWorkspaces, WorkspacesStore } from './settings'
import { expandHome, RunsSourceError, type RunsSource } from './source'
import { createStopper } from './stop'
import { watchRunsRoot } from './watch'
import {
  ENGINES,
  launch,
  listTerminals,
  newTerminalId,
  openTerminalScript,
  openTerminalTmux,
  type TerminalsRead,
  parseOpenTerminal,
  probe,
  terminalKey,
} from './workspace'

const COPY_MAX_CHARS = 1024 * 1024
const NEW_TERMINAL_SIZE: TermSize = { cols: 80, rows: 24 }

export interface RunsIpcDeps {
  readonly ipcMain: Pick<IpcMain, 'handle' | 'on' | 'removeHandler' | 'removeListener'>
  readonly clipboard: Pick<Clipboard, 'writeText' | 'readText'>
  readonly settings: WorkspacesStore
  /** One source per location, this computer first. */
  readonly createSources: (settings: WorkspacesSettings) => RunsSource[]
  readonly spawnPty: SpawnPty
  readonly audit: RunsAudit
  /** With the login PATH already in place. */
  readonly env: NodeJS.ProcessEnv
  readonly pid: number
  readonly nodeStatus: () => Promise<NodeStatus>
  /** Settles once `env` holds the login PATH; every call waits for it. */
  readonly ready?: Promise<unknown>
  readonly stopGraceMs?: number
  /** When omitted, finished runs are not sent to a bot (tests can leave this out). */
  readonly sendCompletion?: (input: NotifySendInput) => Promise<NotifySendResult>
  /** The main log. A terminal that cannot open or attach says why here, not only in its pane. */
  readonly log?: Pick<MainLog, 'warn' | 'info'>
  readonly readForeground?: ReadForeground
  readonly hostname?: string
  readonly remoteProbeDelayMs?: number
}

const SLOW_LIST_MS = 3000
/** A terminal opened this recently and missing from a listing gets the raw tmux lines logged. */
const JUST_OPENED_MS = 60_000
const RAW_LOG_LINES = 3
const RAW_LOG_CHARS = 200

/** Which locale variables the app has; tmux prints tabs as `_` without a UTF-8 one. */
function localeOf(env: NodeJS.ProcessEnv): string {
  return ['LC_ALL', 'LC_CTYPE', 'LANG'].map((name) => `${name}=${env[name] ?? 'unset'}`).join(' ')
}

/** A few raw lines, JSON-quoted so tabs show as \t and stay apart from `_`. */
function rawLines(stdout: string): string {
  return stdout
    .split('\n')
    .filter((line) => line !== '')
    .slice(0, RAW_LOG_LINES)
    .map((line) => JSON.stringify(line.slice(0, RAW_LOG_CHARS)))
    .join(' ')
}

interface Registry {
  readonly settings: WorkspacesSettings
  readonly sources: ReadonlyMap<LocationId, RunsSource>
}

function placeOf(settings: WorkspacesSettings, location: LocationId): PlaceSettings | null {
  if (location === LOCAL_LOCATION) return settings.local
  return settings.remotes.find((remote) => sshLocation(remote.host) === location) ?? null
}

function parseEngine(raw: unknown): RunEngine | null {
  return typeof raw === 'string' && Object.hasOwn(ENGINES, raw) ? (raw as RunEngine) : null
}

function parseCells(raw: unknown): number | null {
  return typeof raw === 'number' &&
    Number.isInteger(raw) &&
    raw >= TERMINAL_SIZE.min &&
    raw <= TERMINAL_SIZE.max
    ? raw
    : null
}

function parseSize(rawCols: unknown, rawRows: unknown): TermSize | null {
  const cols = parseCells(rawCols)
  const rows = parseCells(rawRows)
  return cols !== null && rows !== null ? { cols, rows } : null
}

function parseInput(raw: unknown): string | null {
  return typeof raw === 'string' && raw !== '' && Buffer.byteLength(raw) <= INPUT_MAX_BYTES
    ? raw
    : null
}

function parseControl(raw: unknown): RunControl | null {
  return raw === 'watching' || raw === 'control' ? raw : null
}

/** A source failure is for the user; anything else is a bug and stays in the log. */
function problemOf(error: unknown, fallback: string): string {
  if (error instanceof RunsSourceError) return error.message
  console.error('runs:', error)
  return fallback
}

function parseScroll(raw: unknown): number | null {
  return typeof raw === 'number' &&
    Number.isInteger(raw) &&
    raw !== 0 &&
    Math.abs(raw) <= SCROLL_MAX_LINES
    ? raw
    : null
}

/**
 * Only a Maru window's top-level frame may call the runs bridge, because
 * typing into a run or a terminal is running commands as the user (spec 0005).
 * Popped-out pane windows remount and reattach through the same path (ADR 0010).
 */
export function registerRunsIpc({
  window,
  deps,
}: {
  window: Pick<BrowserWindow, 'webContents'>
  deps: RunsIpcDeps
}): () => void {
  const { ipcMain } = deps
  const contents = window.webContents
  const attachments = createAttachments(deps)
  const plain = createPlainTerminals({ spawnPty: deps.spawnPty, env: () => ptyEnv(deps.env) })
  const stop = createStopper({ audit: deps.audit, graceMs: deps.stopGraceMs })
  let stopWatch: (() => void) | null = null
  let stopRemotePoll: (() => void) | null = null
  const notifier = createCompletionNotifier({
    send: (input) =>
      deps.sendCompletion
        ? deps.sendCompletion(input)
        : Promise.resolve({ ok: false, error: 'Completion notify is not wired.' }),
  })
  const readForeground = deps.readForeground ?? createForegroundReader()
  const localHost = deps.hostname ?? hostname()
  const remote = createRemoteShellWatch({
    delayMs: deps.remoteProbeDelayMs,
    probe: async (key) => {
      const ref = parseSessionKey(key)
      if (!ref || ref.kind !== 'term') return null
      const source = (await registry).sources.get(ref.location)
      if (!source) return null
      const shellHost = source.location.kind === 'local' ? localHost : null
      const pid = plain.pid(key)
      if (pid === null) return probeTmuxPane(source, ref.id, readForeground, shellHost)
      if (source.location.kind !== 'local') return null
      const argv = await readForeground(source, pid)
      return argv ? { argv, path: '', title: '', shellHost } : null
    },
  })
  /** Last logged listing per location, so only a change is logged, not every poll. */
  const loggedListing = new Map<LocationId, string>()
  /** Terminals opened here, by key, with when. */
  const justOpened = new Map<SessionKey, number>()

  function logTerminalsRead(source: RunsSource, read: TerminalsRead): void {
    const location = source.location.id
    const now = Date.now()
    for (const [key, at] of justOpened) if (now - at > JUST_OPENED_MS) justOpened.delete(key)
    const found = new Set(read.terminals.map((terminal) => terminal.key))
    const missing = [...justOpened.keys()].filter(
      (key) => parseSessionKey(key)?.location === location && !found.has(key),
    )
    const summary = read.result.ok
      ? `${read.terminals.length} of ${read.lines} maru-term windows matched`
      : `list-windows failed: ${read.result.error ?? 'no detail'}`
    const signature = `${summary} missing=${missing.join(',')}`
    if (loggedListing.get(location) === signature) return
    loggedListing.set(location, signature)
    const raw =
      read.result.ok && read.lines > 0 && (missing.length > 0 || read.terminals.length < read.lines)
        ? ` raw: ${rawLines(read.result.stdout)}`
        : ''
    if (missing.length > 0 || !read.result.ok) {
      deps.log?.warn(
        'runs',
        `terminals on ${location}: ${summary}; just opened but not listed: ${missing.join(', ') || 'none'}${raw}`,
      )
    } else {
      deps.log?.info('runs', `terminals on ${location}: ${summary}${raw}`)
    }
  }

  const notifyChanged = () => {
    broadcastToWindows(RUNS_CHANNEL.changed, [], contents)
  }

  function scanCompletions(sources: Iterable<RunsSource>, settings: WorkspacesSettings) {
    if (!deps.sendCompletion) return
    void notifier.scan(sources, settings)
  }

  function build(settings: WorkspacesSettings): Registry {
    const sources = new Map(deps.createSources(settings).map((s) => [s.location.id, s] as const))
    for (const source of sources.values()) void attachments.reapStaleViewers(source.tmux)
    stopWatch?.()
    stopWatch = watchRunsRoot(expandHome(settings.local.root), () => {
      notifyChanged()
      const local = sources.get(LOCAL_LOCATION)
      if (local) scanCompletions([local], settings)
    })
    stopRemotePoll?.()
    stopRemotePoll = deps.sendCompletion
      ? notifier.startRemotePoll(async () => {
          const current = await registry
          return { sources: current.sources.values(), settings: current.settings }
        })
      : null
    // Catch up after a restart: local and remote finished runs still missing `.reported`.
    scanCompletions(sources.values(), settings)
    return { settings, sources }
  }

  let registry: Promise<Registry> = Promise.resolve(deps.ready)
    .then(() => deps.settings.load())
    .then((stored) => build(stored.settings))

  function sinkFor(sender: WebContents): RunSink {
    const sendRemote = (key: SessionKey, shell: RemoteShell | null) => {
      if (!sender.isDestroyed()) sender.send(RUNS_CHANNEL.remote, key, shell)
    }
    return {
      id: sender.id,
      data: (key, data) => {
        if (sender.isDestroyed()) return
        sender.send(RUNS_CHANNEL.data, key, data)
        if (parseSessionKey(key)?.kind === 'term') remote.poke(key, sender.id, sendRemote)
      },
      status: (key, status) => {
        if (sender.isDestroyed()) return
        sender.send(RUNS_CHANNEL.status, key, status)
        if (status === 'disconnected') remote.forget(key)
      },
    }
  }

  /** Main window plus popped-out pane windows that share this preload. */
  const trusted = (event: IpcMainEvent | IpcMainInvokeEvent) => {
    if (event.senderFrame !== event.sender.mainFrame) return false
    if (event.sender === contents) return true
    try {
      return event.sender.getType() === 'window'
    } catch {
      return false
    }
  }

  const handled: string[] = []
  const listeners: [string, (event: IpcMainEvent, ...args: unknown[]) => void][] = []

  function handle(channel: string, fn: (...args: unknown[]) => unknown): void {
    ipcMain.handle(channel, (event, ...args: unknown[]) => {
      if (!trusted(event)) throw new Error('Untrusted sender')
      return fn(...args)
    })
    handled.push(channel)
  }

  /** Like handle, but the handler also receives the invoke event (for per-window sinks). */
  function handleWithEvent(
    channel: string,
    fn: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown,
  ): void {
    ipcMain.handle(channel, (event, ...args: unknown[]) => {
      if (!trusted(event)) throw new Error('Untrusted sender')
      return fn(event, ...args)
    })
    handled.push(channel)
  }

  function on(channel: string, fn: (...args: unknown[]) => void): void {
    const listener = (event: IpcMainEvent, ...args: unknown[]) => {
      if (trusted(event)) fn(...args)
    }
    ipcMain.on(channel, listener)
    listeners.push([channel, listener])
  }

  function onWithEvent(
    channel: string,
    fn: (event: IpcMainEvent, ...args: unknown[]) => void,
  ): void {
    const listener = (event: IpcMainEvent, ...args: unknown[]) => {
      if (trusted(event)) fn(event, ...args)
    }
    ipcMain.on(channel, listener)
    listeners.push([channel, listener])
  }

  function requireKey(raw: unknown): { key: SessionKey; ref: SessionRef } {
    const ref = parseSessionKey(raw)
    if (!ref) throw new Error('Invalid session key')
    return { key: sessionKey(ref), ref }
  }

  function requireLocation(raw: unknown): LocationId {
    const location = parseLocationId(raw)
    if (!location) throw new Error('Invalid location')
    return location
  }

  async function sourceFor(location: LocationId): Promise<RunsSource> {
    const source = (await registry).sources.get(location)
    if (!source) throw new RunsSourceError('That location is no longer in Settings → Workspaces.')
    return source
  }

  function view(stored: StoredWorkspaces, sources: Iterable<RunsSource>): WorkspacesSettingsView {
    return {
      settings: stored.settings,
      locations: [...sources].map((source) => source.location),
      recentFolders: stored.recentFolders,
      fromEnv: stored.fromEnv,
    }
  }

  async function listLocation(source: RunsSource) {
    const located = (summary: RunSummary): LocatedRun => ({
      ...summary,
      location: source.location.id,
      key: sessionKey({ kind: 'run', location: source.location.id, id: summary.id }),
    })
    try {
      const [{ records, problem }, terminals] = await Promise.all([
        source.list(),
        listTerminals(source, (read) => logTerminalsRead(source, read)),
      ])
      const listing: LocationListing = terminals
        ? { ...source.location, problem }
        : { ...source.location, problem, terminalsUnread: true }
      return {
        listing,
        runs: records.map((r) => located(r.summary)),
        terminals: terminals ?? [],
      }
    } catch (error) {
      const problem = problemOf(error, 'Could not read the runs.')
      return { listing: { ...source.location, problem }, runs: [], terminals: [] }
    }
  }

  handle(RUNS_CHANNEL.list, async (): Promise<RunsListing> => {
    const startedAt = Date.now()
    const { sources } = await registry
    const parts = await Promise.all([...sources.values()].map(listLocation))
    const tookMs = Date.now() - startedAt
    // A slow listing keeps new terminals and runs off the list for as long (see sessionOpened).
    if (tookMs >= SLOW_LIST_MS) deps.log?.warn('runs', `listing took ${tookMs} ms`)
    const terminals: TerminalSummary[] = [...parts.flatMap((p) => p.terminals), ...plain.list()]
    return {
      locations: parts.map((p) => p.listing),
      runs: parts.flatMap((p) => p.runs).sort(byStart),
      terminals: terminals.filter((t) => sources.has(t.location)),
    }
  })

  async function attachTerminal(
    sink: RunSink,
    key: SessionKey,
    ref: SessionRef,
    size: TermSize,
  ): Promise<AttachResult> {
    if (plain.attach(sink, key)) return { kind: 'live', control: 'control' }
    const source = await sourceFor(ref.location)
    const target = { session: TERMINAL_SESSION, window: ref.id }
    try {
      const control = await attachments.attach(sink, key, target, size, source, 'control')
      deps.log?.info('runs', `attach ${key} live (${control})`)
      return { kind: 'live', control }
    } catch (error) {
      deps.log?.warn('runs', `attach ${key} failed`, error)
      return { kind: 'error', reason: 'This terminal has ended.' }
    }
  }

  handleWithEvent(
    RUNS_CHANNEL.attach,
    async (event, rawKey, rawCols, rawRows): Promise<AttachResult> => {
      const sink = sinkFor(event.sender)
      const { key, ref } = requireKey(rawKey)
      const size = parseSize(rawCols, rawRows)
      if (!size) throw new Error('Invalid terminal size')
      try {
        if (ref.kind === 'term') return await attachTerminal(sink, key, ref, size)
        const source = await sourceFor(ref.location)
        const run = await source.find(ref.id)
        if (!run) return { kind: 'error', reason: 'This run no longer exists.' }
        if (run.target && run.summary.live) {
          const control = await attachments.attach(sink, key, run.target, size, source)
          return { kind: 'live', control }
        }
        return { kind: 'log', text: await source.readLog(run) }
      } catch (error) {
        deps.log?.warn('runs', `attach ${key} failed`, error)
        return {
          kind: 'error',
          reason: problemOf(error, 'Could not attach to the tmux window.'),
        }
      }
    },
  )

  handle(RUNS_CHANNEL.control, async (rawKey, rawControl): Promise<RunControl> => {
    const { key } = requireKey(rawKey)
    const control = parseControl(rawControl)
    if (!control) throw new Error('Invalid control')
    if (plain.has(key)) return 'control'
    return attachments.setControl(key, control)
  })

  handle(RUNS_CHANNEL.settings, async (): Promise<WorkspacesSettingsView> => {
    const stored = await deps.settings.load()
    return view(stored, (await registry).sources.values())
  })

  handle(RUNS_CHANNEL.saveSettings, async (raw): Promise<SaveSettingsResult> => {
    const settings = parseWorkspacesSettings(raw)
    if (typeof settings === 'string') return { ok: false, reason: settings }
    const before = (await registry).settings
    const stored = await deps.settings.save(settings)
    const next = build(settings)
    const changed = (location: LocationId) =>
      JSON.stringify(placeOf(before, location)) !== JSON.stringify(placeOf(settings, location))
    attachments.disposeWhere((key) => {
      const ref = parseSessionKey(key)
      return ref !== null && changed(ref.location)
    }, 'disconnected')
    plain.closeWhere((terminal) => !next.sources.has(terminal.location))
    registry = Promise.resolve(next)
    notifyChanged()
    scanCompletions(next.sources.values(), settings)
    return { ok: true, view: view(stored, next.sources.values()) }
  })

  handle(RUNS_CHANNEL.capabilities, async (rawLocation): Promise<LocationCapabilities> => {
    const location = requireLocation(rawLocation)
    try {
      return await probe(await sourceFor(location))
    } catch (error) {
      const problem = problemOf(error, 'Could not check that location.')
      return { location, tmux: false, engines: { 'claude-code': false, cursor: false }, problem }
    }
  })

  handle(RUNS_CHANNEL.openTerminal, async (raw): Promise<OpenTerminalResult> => {
    const input = (raw ?? {}) as Record<string, unknown>
    const location = requireLocation(input.location)
    const folder = parseAbsolutePath(input.folder)
    if (!folder) return { ok: false, reason: 'Enter a folder that starts with / or ~.' }
    try {
      const source = await sourceFor(location)
      const id = newTerminalId()
      const result = await source.exec('sh -s', openTerminalScript(id, folder))
      if (!result.ok) {
        deps.log?.warn('runs', `open terminal on ${location} failed: ${result.problem}`)
        return { ok: false, reason: result.problem }
      }
      const opened = parseOpenTerminal(result.stdout)
      let terminal: TerminalSummary
      if (opened.ok) {
        const name = opened.cwd.split('/').pop() || opened.cwd
        const key = terminalKey(source, id)
        terminal = { key, location, name, cwd: opened.cwd, persistent: true }
        justOpened.set(key, Date.now())
        const version = await source.tmux(['-V'])
        const app = version.ok ? version.stdout.trim() : `failed: ${version.error ?? 'no detail'}`
        deps.log?.info(
          'runs',
          `open terminal ${key}: shell tmux ${openTerminalTmux(result.stdout) ?? 'unknown'}; app tmux -V ${app}; ${localeOf(deps.env)}`,
        )
      } else if (opened.missing === 'tmux') {
        terminal = plain.open(source, folder, NEW_TERMINAL_SIZE)
        deps.log?.info('runs', `open terminal ${terminal.key}: no tmux on ${location}, plain shell`)
      } else {
        const reason =
          opened.missing === 'folder'
            ? `That folder does not exist on ${source.location.label}.`
            : `tmux on ${source.location.label} could not open a terminal.`
        deps.log?.warn('runs', `open terminal on ${location} failed: ${reason}`)
        return { ok: false, reason }
      }
      void deps.settings
        .remember(location, folder)
        .catch((error: unknown) => console.error('runs:', error))
      void deps.audit({
        action: 'open-terminal',
        key: terminal.key,
        detail: { persistent: terminal.persistent },
      })
      return { ok: true, terminal }
    } catch (error) {
      deps.log?.warn('runs', `open terminal on ${location} failed`, error)
      return { ok: false, reason: problemOf(error, 'Could not open a terminal.') }
    }
  })

  handle(RUNS_CHANNEL.closeTerminal, async (rawKey): Promise<StopResult> => {
    const { key, ref } = requireKey(rawKey)
    if (ref.kind !== 'term') throw new Error('Not a terminal')
    void deps.audit({ action: 'close-terminal', key, detail: {} })
    if (plain.close(key)) return { ok: true }
    // Closing must never be blocked by a shell that is already gone (#304):
    // an exited plain shell, a tmux window that closed with its shell, or a
    // location removed from Settings all leave nothing to end.
    attachments.disposeWhere((k) => k === key, 'disconnected')
    const source = (await registry).sources.get(ref.location)
    if (!source) return { ok: true }
    // A failed kill-window means the window (or the whole tmux server) is gone.
    await source.tmux(['kill-window', '-t', `=${TERMINAL_SESSION}:=${ref.id}`])
    return { ok: true }
  })

  handle(RUNS_CHANNEL.launch, async (raw): Promise<LaunchResult> => {
    const input = (raw ?? {}) as Record<string, unknown>
    const location = requireLocation(input.location)
    const engine = parseEngine(input.engine)
    if (!engine) throw new Error('Invalid engine')
    const folder = parseAbsolutePath(input.folder)
    if (!folder) return { ok: false, reason: 'Enter a folder that starts with / or ~.' }
    const prompt = typeof input.prompt === 'string' ? input.prompt.trim() : ''
    if (prompt === '') return { ok: false, reason: 'Write what the run should do.' }
    if (prompt.length > PROMPT_MAX_CHARS) return { ok: false, reason: 'The prompt is too long.' }
    if (
      input.ownerSession !== undefined &&
      input.ownerSession !== null &&
      !parseGatewaySessionKey(input.ownerSession)
    ) {
      return { ok: false, reason: 'That bot session key is not valid.' }
    }
    try {
      const { settings } = await registry
      const source = await sourceFor(location)
      const place = placeOf(settings, location)
      if (!place) return { ok: false, reason: 'That location is no longer configured.' }
      const ownerSession =
        input.ownerSession === null
          ? null
          : (parseGatewaySessionKey(input.ownerSession) ??
            (settings.defaultNotifyBotId ? mainSessionForBot(settings.defaultNotifyBotId) : null))
      const notify = typeof input.notify === 'boolean' ? input.notify : settings.notifyRunComplete
      const outcome = await launch(source, place, { engine, folder, prompt, ownerSession, notify })
      if (!outcome.ok) return outcome
      const key = sessionKey({ kind: 'run', location, id: outcome.id })
      void deps.settings
        .remember(location, folder)
        .catch((error: unknown) => console.error('runs:', error))
      void deps.audit({ action: 'launch', key, detail: { engine } })
      return { ok: true, key }
    } catch (error) {
      return { ok: false, reason: problemOf(error, 'Could not start the run.') }
    }
  })

  handle(RUNS_CHANNEL.nodeStatus, () => deps.nodeStatus())

  onWithEvent(RUNS_CHANNEL.detach, (event, rawKey) => {
    const ref = parseSessionKey(rawKey)
    if (!ref) return
    const key = sessionKey(ref)
    const sinkId = event.sender.id
    if (plain.has(key)) plain.detach(sinkId, key)
    else attachments.detach(sinkId, key)
    remote.unlisten(sinkId, key)
  })

  on(RUNS_CHANNEL.input, (rawKey, rawData) => {
    const ref = parseSessionKey(rawKey)
    const data = parseInput(rawData)
    if (!ref || data === null) return
    const key = sessionKey(ref)
    if (plain.has(key)) plain.input(key, data)
    else attachments.input(key, data)
  })

  on(RUNS_CHANNEL.resize, (rawKey, rawCols, rawRows) => {
    const ref = parseSessionKey(rawKey)
    const size = parseSize(rawCols, rawRows)
    if (!ref || !size) return
    const key = sessionKey(ref)
    if (plain.has(key)) plain.resize(key, size)
    else attachments.resize(key, size)
  })

  on(RUNS_CHANNEL.scroll, (rawKey, rawLines) => {
    const ref = parseSessionKey(rawKey)
    const lines = parseScroll(rawLines)
    if (ref && lines !== null) void attachments.scroll(sessionKey(ref), lines)
  })

  handle(RUNS_CHANNEL.stop, async (rawKey): Promise<StopResult> => {
    const { ref } = requireKey(rawKey)
    if (ref.kind !== 'run') throw new Error('Not a run')
    try {
      const source = await sourceFor(ref.location)
      const run = await source.find(ref.id)
      return run ? await stop(source, run) : { ok: false, reason: 'This run no longer exists.' }
    } catch (error) {
      return { ok: false, reason: problemOf(error, 'Could not stop the run.') }
    }
  })

  handle(RUNS_CHANNEL.copy, (raw) => {
    if (typeof raw !== 'string' || raw.length > COPY_MAX_CHARS) throw new Error('Invalid copy')
    deps.clipboard.writeText(raw)
  })

  handle(RUNS_CHANNEL.readClipboard, () => deps.clipboard.readText())

  // A reload drops the page without unmounting it, so its subscriptions go too.
  const onNavigate = (details: { isMainFrame: boolean; isSameDocument: boolean }) => {
    if (details.isMainFrame && !details.isSameDocument) {
      attachments.detachAll(contents.id)
      plain.detachAll(contents.id)
      remote.unlisten(contents.id)
    }
  }
  contents.on('did-start-navigation', onNavigate)

  let disposed = false
  return () => {
    if (disposed) return
    disposed = true
    stopWatch?.()
    stopWatch = null
    stopRemotePoll?.()
    stopRemotePoll = null
    notifier.dispose()
    remote.dispose()
    attachments.dispose()
    plain.dispose()
    for (const channel of handled) ipcMain.removeHandler(channel)
    for (const [channel, listener] of listeners) ipcMain.removeListener(channel, listener)
    if (!contents.isDestroyed()) contents.removeListener('did-start-navigation', onNavigate)
  }
}
