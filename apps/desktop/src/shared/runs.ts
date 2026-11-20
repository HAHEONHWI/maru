import type { RemoteShell } from './remote-shell'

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
  /** Gateway session that should hear when this run ends, from `meta.txt`. */
  readonly ownerSession: string | null
  /** From `meta.txt` `notify=`; false skips the completion event for this run. */
  readonly notifyComplete: boolean
}

export type LocationKind = 'local' | 'ssh'

declare const locationIdBrand: unique symbol

/** `local` for the machine Maru runs on, `ssh:<host>` for a remote host. */
export type LocationId = string & { readonly [locationIdBrand]: true }

export const LOCAL_LOCATION = 'local' as LocationId

const SSH_HOST = /^(?:[A-Za-z0-9._-]+@)?[A-Za-z0-9._-]{1,253}$/

export function isSshHost(host: string): boolean {
  return SSH_HOST.test(host) && !host.startsWith('-')
}

export function sshLocation(host: string): LocationId {
  return `ssh:${host}` as LocationId
}

export function parseLocationId(raw: unknown): LocationId | null {
  if (raw === LOCAL_LOCATION) return LOCAL_LOCATION
  if (typeof raw !== 'string' || !raw.startsWith('ssh:')) return null
  return isSshHost(raw.slice(4)) ? (raw as LocationId) : null
}

export interface LocationView {
  readonly id: LocationId
  readonly kind: LocationKind
  /** "This Mac", "This computer", or the ssh host. */
  readonly label: string
}

export type SessionKind = 'run' | 'term'

declare const sessionKeyBrand: unique symbol

/**
 * Names one terminal-backed thing across every location:
 * `run/<location>/<run id>` or `term/<location>/<terminal id>`. Two machines
 * can hold runs with the same name, so the location is part of the key.
 */
export type SessionKey = string & { readonly [sessionKeyBrand]: true }

export interface SessionRef {
  readonly kind: SessionKind
  readonly location: LocationId
  readonly id: RunId
}

export function sessionKey(ref: SessionRef): SessionKey {
  return `${ref.kind}/${ref.location}/${ref.id}` as SessionKey
}

export function parseSessionKey(raw: unknown): SessionRef | null {
  if (typeof raw !== 'string') return null
  const parts = raw.split('/')
  if (parts.length !== 3) return null
  const [kind, rawLocation, rawId] = parts
  if (kind !== 'run' && kind !== 'term') return null
  const location = parseLocationId(rawLocation)
  const id = parseRunId(rawId)
  return location && id ? { kind, location, id } : null
}

export interface LocatedRun extends RunSummary {
  readonly key: SessionKey
  readonly location: LocationId
}

export interface TerminalSummary {
  readonly key: SessionKey
  readonly location: LocationId
  readonly name: string
  /** The shell's current folder, when tmux reports it. */
  readonly cwd: string | null
  /** Kept by tmux, so it survives an app restart. A plain pty ends with the app. */
  readonly persistent: boolean
}

export interface LocationListing extends LocationView {
  /** Why this location could not be read, in words for the user. */
  readonly problem: string | null
  readonly terminalsUnread?: boolean
}

export interface RunsListing {
  readonly locations: readonly LocationListing[]
  /** Every location's runs, newest first. */
  readonly runs: readonly LocatedRun[]
  readonly terminals: readonly TerminalSummary[]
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

/** Where runs and terminals live on one machine. */
export interface PlaceSettings {
  readonly session: string
  /** On that machine. A leading `~/` is that machine's home. */
  readonly root: string
}

export interface RemoteSettings extends PlaceSettings {
  /** An ssh host or `~/.ssh/config` alias. */
  readonly host: string
}

export interface WorkspacesSettings {
  /** This Mac is always a location. */
  readonly local: PlaceSettings
  readonly remotes: readonly RemoteSettings[]
  /** Preselected in New terminal and New run. */
  readonly defaultLocation: LocationId
  /**
   * When true (the default), Maru sends one completion event through the
   * Gateway to the run's owning bot session when the run ends.
   */
  readonly notifyRunComplete: boolean
  /**
   * Agent id whose main session (`agent:<id>:main`) owns hand-started runs.
   * Null means Maru records no owner until the user picks a bot in Settings.
   */
  readonly defaultNotifyBotId: string | null
}

/** Defaults for run-complete notify; older `workspaces.json` files omit them. */
export const NOTIFY_DEFAULTS = {
  notifyRunComplete: true,
  defaultNotifyBotId: null as string | null,
} as const

/** OpenClaw agent ids are short and filesystem-safe. */
const BOT_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/

export function parseBotId(raw: unknown): string | null {
  const id = typeof raw === 'string' ? raw.trim() : ''
  return BOT_ID.test(id) ? id : null
}

/**
 * Gateway chat session key. OpenClaw uses `agent:<id>:<name>` and may add
 * more colon segments (for example cron jobs).
 */
export function parseGatewaySessionKey(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const key = raw.trim()
  if (!key.startsWith('agent:') || key.length < 8 || key.length > 256) return null
  if (/[\0\n\r\s]/.test(key)) return null
  return key
}

/** Main session for a bot; used when a hand-started run has no explicit owner. */
export function mainSessionForBot(botId: string): string {
  return `agent:${botId}:main`
}

export const PLACE_DEFAULTS: Record<LocationKind, PlaceSettings> = {
  local: { session: 'maru-runs', root: '~/.maru/runs' },
  ssh: { session: 'maru', root: '~/dev/maru-runs' },
}

/** Each location keeps its terminals as windows of this tmux session. */
export const TERMINAL_SESSION = 'maru-term'
export const REMOTES_MAX = 8
export const RECENT_FOLDERS_MAX = 8

/** tmux turns `.` and `:` in a session name into `_`, so neither is allowed. */
const SESSION = /^[A-Za-z0-9_-]{1,128}$/
const PATH_MAX = 1024

export function parseAbsolutePath(raw: unknown): string | null {
  const path = typeof raw === 'string' ? raw.trim() : ''
  return path !== '' &&
    path.length <= PATH_MAX &&
    !/[\0\n\r]/.test(path) &&
    (path === '~' || path.startsWith('/') || path.startsWith('~/'))
    ? path
    : null
}

function parsePlace(raw: unknown, where: string): PlaceSettings | string {
  if (typeof raw !== 'object' || raw === null) return `Settings for ${where} are missing.`
  const { session, root } = raw as Record<string, unknown>
  const name = typeof session === 'string' ? session.trim() : ''
  if (!SESSION.test(name) || name.startsWith('-')) {
    return `The tmux session for ${where} can use letters, digits, dash, and underscore.`
  }
  const folder = parseAbsolutePath(root)
  if (!folder || folder === '~') {
    return `The runs folder for ${where} must be an absolute path or start with ~/.`
  }
  return { session: name, root: folder }
}

/** Rejects anything ssh could read as an option or a shell could expand. */
export function parseWorkspacesSettings(raw: unknown): WorkspacesSettings | string {
  if (typeof raw !== 'object' || raw === null) return 'Settings are missing.'
  const value = raw as Record<string, unknown>
  const local = parsePlace(value.local, 'this computer')
  if (typeof local === 'string') return local
  if (!Array.isArray(value.remotes)) return 'Remote hosts are missing.'
  if (value.remotes.length > REMOTES_MAX) return `Maru keeps at most ${REMOTES_MAX} remote hosts.`
  const remotes: RemoteSettings[] = []
  for (const entry of value.remotes as unknown[]) {
    const rawHost = (entry as Record<string, unknown> | null)?.host
    const host = typeof rawHost === 'string' ? rawHost.trim() : ''
    if (!isSshHost(host)) {
      return 'Enter an ssh host or alias, such as home-server or me@home-server.'
    }
    if (remotes.some((remote) => remote.host === host)) return `${host} is listed twice.`
    const place = parsePlace(entry, host)
    if (typeof place === 'string') return place
    remotes.push({ host, ...place })
  }
  const wanted = parseLocationId(value.defaultLocation)
  const known = wanted === LOCAL_LOCATION || remotes.some((r) => sshLocation(r.host) === wanted)
  if (
    value.notifyRunComplete !== undefined &&
    value.notifyRunComplete !== null &&
    typeof value.notifyRunComplete !== 'boolean'
  ) {
    return 'Notify when a run finishes must be on or off.'
  }
  const notifyRunComplete =
    typeof value.notifyRunComplete === 'boolean'
      ? value.notifyRunComplete
      : NOTIFY_DEFAULTS.notifyRunComplete
  const rawBot = value.defaultNotifyBotId
  if (rawBot !== undefined && rawBot !== null && rawBot !== '' && !parseBotId(rawBot)) {
    return 'The default bot id can use letters, digits, dash, and underscore.'
  }
  return {
    local,
    remotes,
    defaultLocation: known && wanted ? wanted : LOCAL_LOCATION,
    notifyRunComplete,
    defaultNotifyBotId: parseBotId(rawBot) ?? NOTIFY_DEFAULTS.defaultNotifyBotId,
  }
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
  remote: 'runs:remote',
  capabilities: 'runs:capabilities',
  openTerminal: 'runs:open-terminal',
  closeTerminal: 'runs:close-terminal',
  launch: 'runs:launch',
  nodeStatus: 'runs:node-status',
  candidates: 'runs:candidates',
  testHost: 'runs:test-host',
  /** Local fs.watch (and rare backup polls) tell the renderer to refresh. */
  changed: 'runs:changed',
} as const

export interface WorkspacesSettingsView {
  readonly settings: WorkspacesSettings
  readonly locations: readonly LocationView[]
  /** Newest first, per location. */
  readonly recentFolders: Readonly<Record<string, readonly string[]>>
  /** Environment variables that set the defaults, for the settings hint. */
  readonly fromEnv: readonly string[]
}

export type SaveSettingsResult =
  | { readonly ok: true; readonly view: WorkspacesSettingsView }
  | { readonly ok: false; readonly reason: string }

/** What a location can run, from `command -v` in the user's login shell there. */
export interface LocationCapabilities {
  readonly location: LocationId
  readonly tmux: boolean
  readonly engines: Readonly<Record<RunEngine, boolean>>
  /** The location could not be asked, such as an ssh failure. */
  readonly problem: string | null
}

export interface OpenTerminalInput {
  readonly location: LocationId
  /** Absolute or `~/…` on that location. */
  readonly folder: string
}

export type OpenTerminalResult =
  | { readonly ok: true; readonly terminal: TerminalSummary }
  | { readonly ok: false; readonly reason: string }

export interface LaunchInput {
  readonly location: LocationId
  readonly engine: RunEngine
  readonly folder: string
  readonly prompt: string
  /**
   * Gateway session that owns this run. Omit to use Settings → default bot.
   * Pass null to record no owner (no completion event).
   */
  readonly ownerSession?: string | null
  /** When false, skip the completion event for this run. Defaults to Settings. */
  readonly notify?: boolean
}

export type LaunchResult =
  { readonly ok: true; readonly key: SessionKey } | { readonly ok: false; readonly reason: string }

export const PROMPT_MAX_CHARS = 32 * 1024

/**
 * Whether this computer is paired to the Gateway as an OpenClaw node, so
 * agents can act on it. Read from `node.list`, which needs `operator.read`.
 */
export type NodeStatus =
  | { readonly kind: 'unavailable'; readonly reason: string }
  | { readonly kind: 'not-paired'; readonly hostname: string }
  | {
      readonly kind: 'paired'
      readonly name: string
      readonly connected: boolean
      /** The node's command surface still waits for approval on the Gateway. */
      readonly pendingApproval: boolean
    }

/** Why Maru recommends a machine as an ssh location. */
export type CandidateSource = 'gateway' | 'node'

/**
 * A machine Maru found that is not a Workspaces location yet. Adding it lets
 * terminals, Worker terminals and file panes reach it over the user's own ssh.
 */
export interface WorkspaceCandidate {
  readonly source: CandidateSource
  /** What the user sees, such as the node's name. */
  readonly label: string
  /** One line on where Maru found it. */
  readonly detail: string
  /** Prefilled settings: a host ssh can resolve, the session and the runs folder. */
  readonly suggested: RemoteSettings
}

/** Why an ssh login failed, so the UI can say how to fix it. */
export type SshProblem =
  | 'no-ssh'
  | 'unknown-host'
  | 'host-key-unknown'
  | 'host-key-changed'
  | 'no-key'
  | 'unreachable'
  | 'timeout'
  | 'other'

/** How to fix each ssh failure, in the user's own terminal. Maru never asks for secrets. */
export function sshFixHint(problem: SshProblem, host: string): string {
  switch (problem) {
    case 'no-key':
      return 'Load a key into your ssh agent (ssh-add) or set IdentityFile for this host in ~/.ssh/config. Maru never asks for or stores a password.'
    case 'host-key-unknown':
      return `Run ssh ${host} once in a terminal and accept its host key, then test again.`
    case 'host-key-changed':
      return 'Make sure the machine is the one you expect, then update ~/.ssh/known_hosts.'
    case 'unknown-host':
      return 'Use a name this computer can resolve, or a Host alias from ~/.ssh/config.'
    case 'unreachable':
    case 'timeout':
      return 'Check that the machine is on, sshd runs there, and this computer can reach it (VPN, firewall).'
    case 'no-ssh':
      return 'Install the OpenSSH client on this computer.'
    case 'other':
      return `Try ssh ${host} in a terminal to see what it needs.`
  }
}

export type HostTestResult =
  | {
      readonly ok: true
      /** tmux is on the login PATH there; without it only plain terminals work. */
      readonly tmux: boolean
    }
  | { readonly ok: false; readonly problem: SshProblem; readonly reason: string }

export interface RunsApi {
  list(): Promise<RunsListing>
  attach(key: SessionKey, cols: number, rows: number): Promise<AttachResult>
  detach(key: SessionKey): void
  input(key: SessionKey, data: string): void
  resize(key: SessionKey, cols: number, rows: number): void
  /** Negative scrolls back into history, positive scrolls forward. */
  scroll(key: SessionKey, lines: number): void
  stop(key: SessionKey): Promise<StopResult>
  /** Resolves to the control the attachment ended up with. */
  setControl(key: SessionKey, control: RunControl): Promise<RunControl>
  settings(): Promise<WorkspacesSettingsView>
  saveSettings(settings: WorkspacesSettings): Promise<SaveSettingsResult>
  capabilities(location: LocationId): Promise<LocationCapabilities>
  openTerminal(input: OpenTerminalInput): Promise<OpenTerminalResult>
  /** Ends the terminal's shell. */
  closeTerminal(key: SessionKey): Promise<StopResult>
  launch(input: LaunchInput): Promise<LaunchResult>
  nodeStatus(): Promise<NodeStatus>
  /** Machines worth adding as ssh locations that are not locations yet (spec 0025). */
  candidates(): Promise<readonly WorkspaceCandidate[]>
  /** One non-interactive ssh login, so a host is checked before it is added. */
  testHost(host: string): Promise<HostTestResult>
  copy(text: string): Promise<void>
  readClipboard(): Promise<string>
  onData(key: SessionKey, callback: (data: string) => void): () => void
  onStatus(key: SessionKey, callback: (status: ConnectionStatus) => void): () => void
  onRemote(key: SessionKey, callback: (remote: RemoteShell | null) => void): () => void
  onChanged(callback: () => void): () => void
}
