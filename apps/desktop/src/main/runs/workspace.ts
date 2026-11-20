import { randomBytes } from 'node:crypto'
import { posix } from 'node:path'
import {
  TERMINAL_SESSION,
  parseRunId,
  sessionKey,
  type LaunchInput,
  type LocationCapabilities,
  type PlaceSettings,
  type RunEngine,
  type RunId,
  type SessionKey,
  type TerminalSummary,
} from '../../shared/runs'
import { remotePath } from './remote-discovery'
import { shellQuote } from './shell'
import type { RunsSource } from './source'
import type { TmuxResult } from './tmux'

/** The command each engine runs, first found wins. */
export const ENGINES: Record<
  RunEngine,
  { readonly bins: readonly string[]; readonly label: string }
> = {
  'claude-code': { bins: ['claude'], label: 'Claude Code' },
  cursor: { bins: ['cursor-agent'], label: 'Cursor CLI' },
}

const ENGINE_IDS = Object.keys(ENGINES) as RunEngine[]

/**
 * Scripts run under `sh -s` without a login shell, so they add the folders
 * installers use. An ssh command gets the remote's non-login PATH.
 */
const PATH_PRELUDE = `set -u
PATH="$PATH:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin"; export PATH
`

function findBin(variable: string, bins: readonly string[]): string {
  const tries = bins.map((bin) => `command -v ${shellQuote(bin)} 2>/dev/null`)
  return `${variable}=$(${tries.join(' || ')})`
}

export function probeScript(): string {
  const engines = ENGINE_IDS.map(
    (id) => `${findBin('bin', ENGINES[id].bins)}; [ -n "$bin" ] && echo 'engine ${id}'`,
  )
  return `${PATH_PRELUDE}command -v tmux >/dev/null 2>&1 && echo tmux
${engines.join('\n')}
exit 0
`
}

export function parseProbe(
  stdout: string,
  location: LocationCapabilities['location'],
): LocationCapabilities {
  const lines = new Set(stdout.split('\n').map((line) => line.trim()))
  const engines = Object.fromEntries(
    ENGINE_IDS.map((id) => [id, lines.has(`engine ${id}`)]),
  ) as Record<RunEngine, boolean>
  return { location, tmux: lines.has('tmux'), engines, problem: null }
}

export async function probe(source: RunsSource): Promise<LocationCapabilities> {
  const result = await source.exec('sh -s', probeScript())
  const location = source.location.id
  if (result.ok) return parseProbe(result.stdout, location)
  const engines = Object.fromEntries(ENGINE_IDS.map((id) => [id, false])) as Record<
    RunEngine,
    boolean
  >
  return { location, tmux: false, engines, problem: result.problem }
}

/** `~` and `~/…` become the shell's home; anything else is quoted. */
function shellPath(path: string): string {
  return path === '~' ? '"$HOME"' : remotePath(path)
}

const SLUG_WORDS = 5
const SLUG_MAX = 40

export function slugOf(prompt: string): string {
  const words = prompt
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter((word) => word !== '')
    .slice(0, SLUG_WORDS)
  const slug = words.join('-').slice(0, SLUG_MAX).replace(/-+$/, '')
  return slug || 'run'
}

/** Spec 0005 key: `<YYYYMMDD-HHMM>-<slug>` in this computer's local time. */
export function runKey(prompt: string, now: Date): RunId {
  const pad = (n: number) => String(n).padStart(2, '0')
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`
  return parseRunId(`${stamp}-${slugOf(prompt)}`) as RunId
}

/** A heredoc delimiter that no line of `text` equals. */
function delimiterFor(text: string, random: () => string): string {
  const lines = new Set(text.split('\n'))
  for (;;) {
    const candidate = `MARU_PROMPT_${random()}`
    if (!lines.has(candidate)) return candidate
  }
}

/**
 * Runs inside the tmux window: the agent, then the wrapper's end files.
 * `--` stops claude / cursor-agent from treating a prompt that starts with
 * `-` as a CLI option (confirmed on this box: both reject `-hello` without
 * `--`, and accept it after `--`).
 */
const RUN_SH = `dir=$1
cd "$2" || exit 1
"$3" -- "$(cat "$dir/prompt.txt")"
code=$?
printf '%s\\n' "$code" > "$dir/exit_code"
date -u +%Y-%m-%dT%H:%M:%SZ > "$dir/ended_at"
`

export interface LaunchPlan {
  readonly place: PlaceSettings
  readonly key: RunId
  readonly engine: RunEngine
  readonly folder: string
  readonly prompt: string
  /** Gateway session that owns this run, or null when none was chosen. */
  readonly ownerSession: string | null
  /** When false, Maru skips the completion event for this run. */
  readonly notify: boolean
}

/** Spec 0005 `meta.txt` lines Maru controls (engine, owner, notify). */
export function metaTxt(plan: Pick<LaunchPlan, 'engine' | 'ownerSession' | 'notify'>): string {
  const lines = [`engine=${plan.engine}`]
  if (plan.ownerSession) lines.push(`owner_session=${plan.ownerSession}`)
  lines.push(`notify=${plan.notify ? '1' : '0'}`)
  return `${lines.join('\n')}\n`
}

/**
 * One script that makes the spec 0005 run directory and starts the agent in
 * its own window of the location's runs session. The window waits on a tmux
 * channel until pipe-pane is in place, so tty.log has the first byte.
 */
export function launchScript(
  plan: LaunchPlan,
  random = () => randomBytes(8).toString('hex'),
): string {
  const delimiter = delimiterFor(plan.prompt, random)
  const session = shellQuote(plan.place.session)
  return `${PATH_PRELUDE}q() { printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\\\\\\\''/g")"; }
${findBin('cli', ENGINES[plan.engine].bins)}
[ -n "$cli" ] || { echo 'E no-engine'; exit 0; }
command -v tmux >/dev/null 2>&1 || { echo 'E no-tmux'; exit 0; }
cd ${shellPath(plan.folder)} 2>/dev/null || { echo 'E no-folder'; exit 0; }
folder=$(pwd)
mkdir -p ${shellPath(plan.place.root)} 2>/dev/null && cd ${shellPath(plan.place.root)} || { echo 'E no-root'; exit 0; }
root=$(pwd)
base=${shellQuote(plan.key)}
key=$base
n=1
until mkdir -m 700 "$key" 2>/dev/null; do
  n=$((n + 1))
  [ "$n" -gt 50 ] && { echo 'E exists'; exit 0; }
  key="$base-$n"
done
dir="$root/$key"
cat > "$dir/prompt.txt" <<'${delimiter}'
${plan.prompt}
${delimiter}
printf '\\n\\n---\\nMaru run folder: %s\\nWhen you finish, write a summary of at most 15 lines (what changed, how you verified it, open problems) to %s/result.md, then create %s/.done.\\n' "$dir" "$dir" "$dir" >> "$dir/prompt.txt"
cat > "$dir/meta.txt" <<'MARU_META'
${metaTxt(plan)}MARU_META
printf '%s:%s\\n' ${session} "$key" > "$dir/tmux_target"
cat > "$dir/run.sh" <<'MARU_RUN_SH'
${RUN_SH}MARU_RUN_SH
date -u +%Y-%m-%dT%H:%M:%SZ > "$dir/started_at"
chan="maru-start-$key"
cmd="tmux wait-for $chan; exec env PATH=$(q "$PATH") sh $(q "$dir/run.sh") $(q "$dir") $(q "$folder") $(q "$cli")"
if tmux has-session -t =${session} 2>/dev/null; then
  tmux new-window -d -t =${session}: -n "$key" -c "$folder" "$cmd"
else
  tmux new-session -d -s ${session} -n "$key" -c "$folder" "$cmd"
fi || { echo 'E tmux'; exit 0; }
# Printed before pipe-pane / signal so a timed-out launcher can still clean up.
echo "W $key"
ready=0
cleanup() {
  if [ "$ready" -eq 0 ]; then
    tmux wait-for -S "$chan" 2>/dev/null || true
    tmux kill-window -t "=${plan.place.session}:=$key" 2>/dev/null || true
  fi
}
trap 'cleanup' EXIT
tmux pipe-pane -t "=${plan.place.session}:=$key" "cat >> $(q "$dir/tty.log")" || exit 1
tmux wait-for -S "$chan"
ready=1
echo "K $key"
`
}

const LAUNCH_PROBLEMS: Record<string, (label: string, engine: RunEngine) => string> = {
  'no-engine': (label, engine) => `${ENGINES[engine].label} is not installed on ${label}.`,
  'no-tmux': (label) =>
    `tmux is not installed on ${label}. Runs need tmux. Open Settings → Setup check to install it.`,
  'no-folder': (label) => `That folder does not exist on ${label}.`,
  'no-root': (label) => `Maru could not create the runs folder on ${label}.`,
  exists: () => 'A run with that name already exists. Try again in a minute.',
  tmux: (label) => `tmux on ${label} could not open the run’s window.`,
}

export type LaunchOutcome =
  { readonly ok: true; readonly id: RunId } | { readonly ok: false; readonly reason: string }

export function parseLaunch(stdout: string, label: string, engine: RunEngine): LaunchOutcome {
  for (const line of stdout.split('\n')) {
    const [tag, value = ''] = line.split(' ')
    if (tag === 'K') {
      const id = parseRunId(value)
      if (id) return { ok: true, id }
    }
    if (tag === 'E') {
      const describe = LAUNCH_PROBLEMS[value]
      return { ok: false, reason: describe ? describe(label, engine) : `Could not start the run.` }
    }
  }
  return { ok: false, reason: `Could not start the run on ${label}.` }
}

/** Window opened for launch; present even when the launcher dies before `K`. */
export function parseLaunchWindow(stdout: string): RunId | null {
  for (const line of stdout.split('\n')) {
    const [tag, value = ''] = line.split(' ')
    if (tag === 'W' || tag === 'K') {
      const id = parseRunId(value)
      if (id) return id
    }
  }
  return null
}

/**
 * Unblock a stuck `wait-for` pane and drop its window. Safe to call when the
 * window is already gone: both tmux calls are best-effort.
 */
export async function abandonLaunch(source: RunsSource, session: string, id: RunId): Promise<void> {
  await source.tmux(['wait-for', '-S', `maru-start-${id}`])
  await source.tmux(['kill-window', '-t', `=${session}:=${id}`])
}

export async function launch(
  source: RunsSource,
  place: PlaceSettings,
  input: Omit<LaunchInput, 'location'>,
  now = new Date(),
): Promise<LaunchOutcome> {
  const plan: LaunchPlan = {
    place,
    key: runKey(input.prompt, now),
    engine: input.engine,
    folder: input.folder,
    prompt: input.prompt,
    ownerSession: input.ownerSession ?? null,
    notify: input.notify !== false,
  }
  const result = await source.exec('sh -s', launchScript(plan))
  if (!result.ok) {
    const id = parseLaunchWindow(result.stdout)
    if (id) await abandonLaunch(source, place.session, id)
    return { ok: false, reason: result.problem }
  }
  const outcome = parseLaunch(result.stdout, source.location.label, input.engine)
  if (!outcome.ok) {
    const id = parseLaunchWindow(result.stdout)
    if (id) await abandonLaunch(source, place.session, id)
  }
  return outcome
}

const TERMINAL_PREFIX = 'term-'

function terminalName(cwd: string | null, id: string): string {
  if (!cwd) return id
  return posix.basename(cwd) || cwd
}

export function terminalKey(source: RunsSource, id: RunId): SessionKey {
  return sessionKey({ kind: 'term', location: source.location.id, id })
}

/** What one terminal listing read, for the main log. */
export interface TerminalsRead {
  readonly result: TmuxResult
  readonly lines: number
  readonly terminals: readonly TerminalSummary[]
}

/** Terminals are the windows of the location's `maru-term` session. */
export async function listTerminals(
  source: RunsSource,
  onRead?: (read: TerminalsRead) => void,
): Promise<TerminalSummary[] | null> {
  const result = await source.tmux([
    'list-windows',
    '-t',
    `=${TERMINAL_SESSION}`,
    '-F',
    '#{@maru-id}\t#{window_name}\t#{pane_current_path}',
  ])
  if (!result.ok) {
    onRead?.({ result, lines: 0, terminals: [] })
    return result.unanswered ? null : []
  }
  const lines = result.stdout.split('\n').filter((line) => line !== '')
  const terminals = lines.flatMap((line): TerminalSummary[] => {
    const [maruId = '', name = '', path = ''] = line.split('\t')
    const id = parseRunId(maruId) ?? (name.startsWith(TERMINAL_PREFIX) ? parseRunId(name) : null)
    if (!id) return []
    const cwd = path || null
    return [
      {
        key: terminalKey(source, id),
        location: source.location.id,
        name: terminalName(cwd, id),
        cwd,
        persistent: true,
      },
    ]
  })
  onRead?.({ result, lines: lines.length, terminals })
  return terminals
}

export function newTerminalId(random = () => randomBytes(3).toString('hex')): RunId {
  return parseRunId(`${TERMINAL_PREFIX}${Date.now().toString(36)}-${random()}`) as RunId
}

export function openTerminalScript(id: RunId, folder: string): string {
  const name = shellQuote(id)
  const session = shellQuote(TERMINAL_SESSION)
  return `${PATH_PRELUDE}cd ${shellPath(folder)} 2>/dev/null || { echo 'E no-folder'; exit 0; }
command -v tmux >/dev/null 2>&1 || { echo 'E no-tmux'; exit 0; }
dir=$(pwd)
if tmux has-session -t =${session} 2>/dev/null; then
  tmux new-window -d -t =${session}: -n ${name} -c "$dir"
else
  tmux new-session -d -s ${session} -n ${name} -c "$dir"
fi || { echo 'E tmux'; exit 0; }
tmux set-option -w -t =${session}:=${name} automatic-rename off
tmux set-option -w -t =${session}:=${name} allow-rename off
tmux set-option -w -t =${session}:=${name} @maru-id ${name}
printf 'D\\t%s\\t%s\\n' "$(command -v tmux)" "$(tmux -V 2>&1)"
printf 'O\\t%s\\n' "$dir"
`
}

export type OpenOutcome =
  | { readonly ok: true; readonly cwd: string }
  | { readonly ok: false; readonly missing: 'tmux' | 'folder' | 'other' }

/** The script's `D` line: which tmux the shell found, for the main log. */
export function openTerminalTmux(stdout: string): string | null {
  for (const line of stdout.split('\n')) {
    const [tag, path = '', version = ''] = line.split('\t')
    if (tag === 'D') return `${path} (${version})`.slice(0, 200)
  }
  return null
}

export function parseOpenTerminal(stdout: string): OpenOutcome {
  for (const line of stdout.split('\n')) {
    const [tag, value = ''] = line.split('\t')
    if (tag === 'O') return { ok: true, cwd: value }
    if (line === 'E no-tmux') return { ok: false, missing: 'tmux' }
    if (line === 'E no-folder') return { ok: false, missing: 'folder' }
  }
  return { ok: false, missing: 'other' }
}
