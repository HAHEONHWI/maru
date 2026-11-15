declare const runIdBrand: unique symbol

/** A run directory name, `YYYYMMDD-HHMM-<slug>` (spec 0005). */
export type RunId = string & { readonly [runIdBrand]: true }

const RUN_ID = /^\d{8}-\d{4}-[a-z0-9][a-z0-9-]{0,62}$/

export function parseRunId(raw: unknown): RunId | null {
  return typeof raw === 'string' && RUN_ID.test(raw) ? (raw as RunId) : null
}

/** The slug part of a run id, shown as the run's name. */
export function runName(id: RunId): string {
  return id.slice('YYYYMMDD-HHMM-'.length)
}

export type RunState = 'running' | 'succeeded' | 'failed' | 'stopped' | 'interrupted'

export interface RunSummary {
  readonly id: RunId
  readonly name: string
  readonly state: RunState
  readonly startedAt: number
  readonly endedAt: number | null
  /** mtime of tty.log */
  readonly lastActivityAt: number | null
  /** Last non-empty line of tty.log, ANSI stripped. */
  readonly lastLine: string | null
  readonly resultFirstLine: string | null
  readonly reported: boolean
  /** The run's tmux window exists, so it can be attached live. */
  readonly live: boolean
}

export type AttachResult =
  | { readonly kind: 'live' }
  /** Raw tty.log tail with ANSI codes, for a run whose window is gone. */
  | { readonly kind: 'log'; readonly text: string }
  | { readonly kind: 'error'; readonly reason: string }

export type ConnectionStatus = 'connected' | 'reconnecting' | 'disconnected'

export type StopResult = { readonly ok: true } | { readonly ok: false; readonly reason: string }

export const TERMINAL_SIZE = { min: 2, max: 500 } as const
export const INPUT_MAX_BYTES = 64 * 1024
export const SCROLL_MAX_LINES = 1000

export const RUNS_CHANNEL = {
  list: 'runs:list',
  attach: 'runs:attach',
  detach: 'runs:detach',
  input: 'runs:input',
  resize: 'runs:resize',
  scroll: 'runs:scroll',
  stop: 'runs:stop',
  copy: 'runs:copy',
  readClipboard: 'runs:read-clipboard',
  data: 'runs:data',
  status: 'runs:status',
} as const

export interface RunsApi {
  list(): Promise<RunSummary[]>
  attach(id: RunId, cols: number, rows: number): Promise<AttachResult>
  detach(id: RunId): void
  input(id: RunId, data: string): void
  resize(id: RunId, cols: number, rows: number): void
  /** Negative scrolls back into history, positive scrolls forward. */
  scroll(id: RunId, lines: number): void
  stop(id: RunId): Promise<StopResult>
  copy(text: string): Promise<void>
  readClipboard(): Promise<string>
  onData(id: RunId, callback: (data: string) => void): () => void
  onStatus(id: RunId, callback: (status: ConnectionStatus) => void): () => void
}
