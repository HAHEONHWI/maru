declare const runIdBrand: unique symbol

export type RunId = string & { readonly [runIdBrand]: true }

/**
 * A run key is its directory name and its tmux window name. Spec 0005 keys
 * carry a `YYYYMMDD-HHMM-` prefix; hand-started runs use a bare slug. Keys go
 * into tmux targets and remote shell scripts, so the alphabet stays narrow.
 */
const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const DATED = /^\d{8}-\d{4}-(.+)$/

export function parseRunId(raw: unknown): RunId | null {
  return typeof raw === 'string' && RUN_ID.test(raw) ? (raw as RunId) : null
}

export function runName(id: RunId): string {
  return DATED.exec(id)?.[1] ?? id
}

export type RunEngine = 'claude-code' | 'cursor'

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
  /** From `meta.txt`, when the run recorded one. */
  readonly engine: RunEngine | null
}

export type RunsSourceKind = 'local' | 'ssh'

export interface RunsListing {
  readonly source: { readonly kind: RunsSourceKind; readonly label: string }
  readonly runs: readonly RunSummary[]
  /** Why the source could not be read, in words for the user. */
  readonly problem: string | null
}

/**
 * Watching is a read-only tmux client. Taking control re-attaches it
 * read-write, so typing into a run is always a deliberate step.
 */
export type RunControl = 'watching' | 'control'

export type AttachResult =
  | { readonly kind: 'live'; readonly control: RunControl }
  /** Raw tty.log tail with ANSI codes, for a run whose window is gone. */
  | { readonly kind: 'log'; readonly text: string }
  | { readonly kind: 'error'; readonly reason: string }

export type ConnectionStatus = 'connected' | 'reconnecting' | 'disconnected'

export interface RunsSettings {
  readonly kind: RunsSourceKind
  /** An ssh host or `~/.ssh/config` alias. Used when `kind` is `ssh`. */
  readonly host: string
  readonly session: string
  /** On the machine that runs tmux. A leading `~/` is that machine's home. */
  readonly root: string
}

export const RUNS_DEFAULTS: Record<RunsSourceKind, Pick<RunsSettings, 'session' | 'root'>> = {
  local: { session: 'maru-runs', root: '~/.maru/runs' },
  ssh: { session: 'maru', root: '~/dev/maru-runs' },
}

const SSH_HOST = /^(?:[A-Za-z0-9._-]+@)?[A-Za-z0-9._-]{1,253}$/
const SESSION = /^[A-Za-z0-9._-]{1,128}$/
const ROOT_MAX = 1024

/** Rejects anything ssh could read as an option or a shell could expand. */
export function parseRunsSettings(raw: unknown): RunsSettings | string {
  if (typeof raw !== 'object' || raw === null) return 'Settings are missing.'
  const { kind, host, session, root } = raw as Record<string, unknown>
  if (kind !== 'local' && kind !== 'ssh') return 'Choose where runs live.'
  const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')
  const settings = { kind, host: text(host), session: text(session), root: text(root) } as const
  if (kind === 'ssh' && (!SSH_HOST.test(settings.host) || settings.host.startsWith('-'))) {
    return 'Enter an ssh host or alias, such as home-server or me@home-server.'
  }
  if (!SESSION.test(settings.session) || settings.session.startsWith('-')) {
    return 'The tmux session name can use letters, digits, dot, dash, and underscore.'
  }
  if (
    settings.root === '' ||
    settings.root.length > ROOT_MAX ||
    /[\0\n\r]/.test(settings.root) ||
    !(settings.root.startsWith('/') || settings.root.startsWith('~/'))
  ) {
    return 'The runs folder must be an absolute path or start with ~/.'
  }
  return settings
}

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
  control: 'runs:control',
  settings: 'runs:settings',
  saveSettings: 'runs:save-settings',
  copy: 'runs:copy',
  readClipboard: 'runs:read-clipboard',
  data: 'runs:data',
  status: 'runs:status',
  /** Local fs.watch (and rare backup polls) tell the renderer to refresh. */
  changed: 'runs:changed',
} as const

export interface RunsSettingsView {
  readonly settings: RunsSettings
  /** Environment variables that set the defaults, for the settings hint. */
  readonly fromEnv: readonly string[]
}

export type SaveSettingsResult =
  | { readonly ok: true; readonly view: RunsSettingsView }
  | { readonly ok: false; readonly reason: string }

export interface RunsApi {
  list(): Promise<RunsListing>
  attach(id: RunId, cols: number, rows: number): Promise<AttachResult>
  detach(id: RunId): void
  input(id: RunId, data: string): void
  resize(id: RunId, cols: number, rows: number): void
  /** Negative scrolls back into history, positive scrolls forward. */
  scroll(id: RunId, lines: number): void
  stop(id: RunId): Promise<StopResult>
  /** Resolves to the control the attachment ended up with. */
  setControl(id: RunId, control: RunControl): Promise<RunControl>
  settings(): Promise<RunsSettingsView>
  saveSettings(settings: RunsSettings): Promise<SaveSettingsResult>
  copy(text: string): Promise<void>
  readClipboard(): Promise<string>
  onData(id: RunId, callback: (data: string) => void): () => void
  onStatus(id: RunId, callback: (status: ConnectionStatus) => void): () => void
  onChanged(callback: () => void): () => void
}
