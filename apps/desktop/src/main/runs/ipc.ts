import type { BrowserWindow, Clipboard, IpcMain, IpcMainEvent, IpcMainInvokeEvent } from 'electron'
import { join } from 'node:path'
import {
  INPUT_MAX_BYTES,
  parseRunId,
  RUNS_CHANNEL,
  SCROLL_MAX_LINES,
  TERMINAL_SIZE,
  type AttachResult,
  type RunId,
  type StopResult,
} from '../../shared/runs'
import { createAttachments, type RunSink, type SpawnPty, type TermSize } from './attachments'
import type { RunsAudit } from './audit'
import { findRun, listRuns, type RunsConfig } from './discovery'
import { createStopper } from './stop'
import type { Tmux } from './tmux'
import { LOG_VIEW_MAX_BYTES, readTail } from './tty-log'

const COPY_MAX_CHARS = 1024 * 1024

export interface RunsIpcDeps {
  readonly ipcMain: Pick<IpcMain, 'handle' | 'on' | 'removeHandler' | 'removeListener'>
  readonly clipboard: Pick<Clipboard, 'writeText' | 'readText'>
  readonly config: RunsConfig
  readonly tmux: Tmux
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

function parseScroll(raw: unknown): number | null {
  return typeof raw === 'number' &&
    Number.isInteger(raw) &&
    raw !== 0 &&
    Math.abs(raw) <= SCROLL_MAX_LINES
    ? raw
    : null
}

/**
 * Wires the runs bridge. Only the window's own top-level frame may call it,
 * because typing into a run is running commands as the user (spec 0005).
 * Returns a dispose function that closes every live attachment.
 */
export function registerRunsIpc({
  window,
  deps,
}: {
  window: Pick<BrowserWindow, 'webContents'>
  deps: RunsIpcDeps
}): () => void {
  const { ipcMain, config, tmux } = deps
  const contents = window.webContents
  const attachments = createAttachments(deps)
  const stop = createStopper({ tmux, audit: deps.audit, graceMs: deps.stopGraceMs })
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

  handle(RUNS_CHANNEL.list, () => listRuns(config, tmux))

  handle(RUNS_CHANNEL.attach, async (rawId, rawCols, rawRows): Promise<AttachResult> => {
    const id = requireRunId(rawId)
    const size = parseSize(rawCols, rawRows)
    if (!size) throw new Error('Invalid terminal size')
    const run = await findRun(config, tmux, id)
    if (!run) return { kind: 'error', reason: 'This run no longer exists.' }
    if (run.target && run.summary.live) {
      try {
        await attachments.attach(sink, id, run.target, size)
        return { kind: 'live' }
      } catch (error) {
        console.error('runs: attach failed', error)
        return { kind: 'error', reason: 'Could not attach to the run’s tmux window.' }
      }
    }
    const text = await readTail(join(run.dir, 'tty.log'), LOG_VIEW_MAX_BYTES)
    return { kind: 'log', text: text ?? '' }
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
    const run = await findRun(config, tmux, requireRunId(rawId))
    return run ? stop(run) : { ok: false, reason: 'This run no longer exists.' }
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

  void attachments.reapStaleViewers()

  let disposed = false
  return () => {
    if (disposed) return
    disposed = true
    attachments.dispose()
    for (const channel of handled) ipcMain.removeHandler(channel)
    for (const [channel, listener] of listeners) ipcMain.removeListener(channel, listener)
    if (!contents.isDestroyed()) contents.removeListener('did-start-navigation', onNavigate)
  }
}
