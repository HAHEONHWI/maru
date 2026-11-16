import type { BrowserWindow, Clipboard, IpcMain, IpcMainEvent, IpcMainInvokeEvent } from 'electron'
import {
  INPUT_MAX_BYTES,
  parseRunId,
  parseRunsSettings,
  RUNS_CHANNEL,
  SCROLL_MAX_LINES,
  TERMINAL_SIZE,
  type AttachResult,
  type RunControl,
  type RunId,
  type RunsListing,
  type RunsSettings,
  type SaveSettingsResult,
  type StopResult,
} from '../../shared/runs'
import { createAttachments, type RunSink, type SpawnPty, type TermSize } from './attachments'
import type { RunsAudit } from './audit'
import type { RunsSettingsStore } from './settings'
import { expandHome, RunsSourceError, type RunsSource } from './source'
import { createStopper } from './stop'
import { watchRunsRoot } from './watch'

const COPY_MAX_CHARS = 1024 * 1024

export interface RunsIpcDeps {
  readonly ipcMain: Pick<IpcMain, 'handle' | 'on' | 'removeHandler' | 'removeListener'>
  readonly clipboard: Pick<Clipboard, 'writeText' | 'readText'>
  readonly settings: RunsSettingsStore
  readonly createSource: (settings: RunsSettings) => RunsSource
  readonly spawnPty: SpawnPty
  readonly audit: RunsAudit
  readonly env: NodeJS.ProcessEnv
  readonly pid: number
  readonly stopGraceMs?: number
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
 * Only the window's own top-level frame may call the runs bridge, because
 * typing into a run is running commands as the user (spec 0005).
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
  const stop = createStopper({ audit: deps.audit, graceMs: deps.stopGraceMs })
  let stopWatch: (() => void) | null = null
  const notifyChanged = () => {
    if (!contents.isDestroyed()) contents.send(RUNS_CHANNEL.changed)
  }
  const useSource = (source: RunsSource, settings: RunsSettings) => {
    void attachments.reapStaleViewers(source.tmux)
    stopWatch?.()
    stopWatch = null
    if (settings.kind === 'local') {
      stopWatch = watchRunsRoot(expandHome(settings.root), notifyChanged)
    }
    return source
  }
  let current: Promise<RunsSource> = deps.settings.load().then((view) => {
    const source = deps.createSource(view.settings)
    return useSource(source, view.settings)
  })
  const sink: RunSink = {
    id: contents.id,
    data: (runId, data) => {
      if (!contents.isDestroyed()) contents.send(RUNS_CHANNEL.data, runId, data)
    },
    status: (runId, status) => {
      if (!contents.isDestroyed()) contents.send(RUNS_CHANNEL.status, runId, status)
    },
  }

  const trusted = (event: IpcMainEvent | IpcMainInvokeEvent) =>
    event.sender === contents && event.senderFrame === contents.mainFrame

  const handled: string[] = []
  const listeners: [string, (event: IpcMainEvent, ...args: unknown[]) => void][] = []

  function handle(channel: string, fn: (...args: unknown[]) => unknown): void {
    ipcMain.handle(channel, (event, ...args: unknown[]) => {
      if (!trusted(event)) throw new Error('Untrusted sender')
      return fn(...args)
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

  function requireRunId(raw: unknown): RunId {
    const id = parseRunId(raw)
    if (!id) throw new Error('Invalid run id')
    return id
  }

  handle(RUNS_CHANNEL.list, async (): Promise<RunsListing> => {
    const source = await current
    const label = { kind: source.kind, label: source.label }
    try {
      const { records, problem } = await source.list()
      return { source: label, runs: records.map((record) => record.summary), problem }
    } catch (error) {
      return { source: label, runs: [], problem: problemOf(error, 'Could not read the runs.') }
    }
  })

  handle(RUNS_CHANNEL.attach, async (rawId, rawCols, rawRows): Promise<AttachResult> => {
    const id = requireRunId(rawId)
    const size = parseSize(rawCols, rawRows)
    if (!size) throw new Error('Invalid terminal size')
    const source = await current
    try {
      const run = await source.find(id)
      if (!run) return { kind: 'error', reason: 'This run no longer exists.' }
      if (run.target && run.summary.live) {
        const control = await attachments.attach(sink, id, run.target, size, source)
        return { kind: 'live', control }
      }
      return { kind: 'log', text: await source.readLog(run) }
    } catch (error) {
      return {
        kind: 'error',
        reason: problemOf(error, 'Could not attach to the run’s tmux window.'),
      }
    }
  })

  handle(RUNS_CHANNEL.control, async (rawId, rawControl): Promise<RunControl> => {
    const id = requireRunId(rawId)
    const control = parseControl(rawControl)
    if (!control) throw new Error('Invalid control')
    return attachments.setControl(id, control)
  })

  handle(RUNS_CHANNEL.settings, () => deps.settings.load())

  handle(RUNS_CHANNEL.saveSettings, async (raw): Promise<SaveSettingsResult> => {
    const settings = parseRunsSettings(raw)
    if (typeof settings === 'string') return { ok: false, reason: settings }
    const view = await deps.settings.save(settings)
    attachments.dispose('disconnected')
    current = Promise.resolve(useSource(deps.createSource(settings), settings))
    notifyChanged()
    return { ok: true, view }
  })

  on(RUNS_CHANNEL.detach, (rawId) => {
    const id = parseRunId(rawId)
    if (id) attachments.detach(sink.id, id)
  })

  on(RUNS_CHANNEL.input, (rawId, rawData) => {
    const id = parseRunId(rawId)
    const data = parseInput(rawData)
    if (id && data !== null) attachments.input(id, data)
  })

  on(RUNS_CHANNEL.resize, (rawId, rawCols, rawRows) => {
    const id = parseRunId(rawId)
    const size = parseSize(rawCols, rawRows)
    if (id && size) attachments.resize(id, size)
  })

  on(RUNS_CHANNEL.scroll, (rawId, rawLines) => {
    const id = parseRunId(rawId)
    const lines = parseScroll(rawLines)
    if (id && lines !== null) void attachments.scroll(id, lines)
  })

  handle(RUNS_CHANNEL.stop, async (rawId): Promise<StopResult> => {
    const id = requireRunId(rawId)
    const source = await current
    try {
      const run = await source.find(id)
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
    if (details.isMainFrame && !details.isSameDocument) attachments.detachAll(sink.id)
  }
  contents.on('did-start-navigation', onNavigate)

  let disposed = false
  return () => {
    if (disposed) return
    disposed = true
    stopWatch?.()
    stopWatch = null
    attachments.dispose()
    for (const channel of handled) ipcMain.removeHandler(channel)
    for (const [channel, listener] of listeners) ipcMain.removeListener(channel, listener)
    if (!contents.isDestroyed()) contents.removeListener('did-start-navigation', onNavigate)
  }
}
