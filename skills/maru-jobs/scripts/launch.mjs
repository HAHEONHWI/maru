#!/usr/bin/env node
/**
 * Launch a local coding agent and keep its Worker record updated.
 *
 * Prefer tmux (default). Use --no-tmux for a plain child process whose stdin
 * receives follow-ups. A supervisor owns the agent: it mirrors the output tail
 * into the record, applies Desktop steer/stop/release requests from the
 * control inbox, and finishes the record when the agent exits. The CLI starts
 * the supervisor in the background and returns; --wait runs it in the
 * foreground instead.
 */

import { spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  appendFileSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { drainControlPending, emptyControlFile, writeControlFile } from './control.mjs'
import { buildStartRecord, runCommand } from './job.mjs'
import { looksLikeSecret, nowIso, readJob, resolveJobsDir, writeJob } from './record.mjs'
import { reconcileWorkers } from './reconcile.mjs'
import { claudeSessionPath, claudeTranscript, claudeTurnEnded, readJsonlTail } from './transcript.mjs'

const ENGINES = {
  claude: 'claude',
  codex: 'codex',
  cursor: 'cursor-agent',
}

const ENGINE_RE = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,59}$/
export const OUTPUT_CHARS = 8000
const TAIL_BYTES = 64 * 1024
const POLL_MS = 1000
const HEARTBEAT_MS = 60_000
const STOP_GRACE_MS = 5000
const ANSI = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-_]/g
const CONTROL_CHARS = /[\x00-\x08\x0b-\x1f\x7f]/g

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * @param {string[]} argv
 */
export function parseLaunchArgs(argv) {
  const args = [...argv]
  /** @type {Record<string, string | boolean>} */
  const flags = {}
  while (args.length) {
    const flag = args.shift()
    if (!flag) break
    if (flag === '--no-tmux' || flag === '--stoppable' || flag === '--wait') {
      flags[flag.slice(2)] = true
      continue
    }
    if (!flag.startsWith('--')) throw new Error(`unknown argument: ${flag}`)
    const key = flag.slice(2)
    const value = args.shift()
    if (value == null) throw new Error(`${flag} needs a value`)
    flags[key] = value
  }
  return flags
}

/** Maru's own run engine names (spec 0005 `meta.txt`). */
const RUN_ENGINES = { claude: 'claude-code', codex: 'codex', cursor: 'cursor' }

/**
 * Where Maru Desktop looks for runs on this machine (Settings → Workspaces).
 * `none` turns registration off.
 *
 * @param {Record<string, string | boolean>} flags
 * @param {NodeJS.ProcessEnv} [env]
 */
export function resolveRunsRoot(flags, env = process.env) {
  const raw = String(flags['runs-root'] ?? env.MARU_RUNS_ROOT ?? '~/.maru/runs').trim()
  if (raw === '' || raw === 'none') return null
  return raw === '~' || raw.startsWith('~/') ? join(homedir(), raw.slice(1)) : raw
}

/**
 * Registers the tmux window as a spec 0005 run, so Maru lists it at this
 * location and Take control opens it in a terminal pane (watching first,
 * then read-write). The window carries the run's tty.log; `notify=0` because
 * the Worker record already reports the finish.
 *
 * @param {{ runsRoot: string, id: string, target: string, engine: string, session?: string }} input
 */
export function registerRun(input) {
  const dir = join(input.runsRoot, input.id)
  if (existsSync(join(dir, 'started_at'))) throw new Error(`run ${input.id} already exists in ${input.runsRoot}`)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const meta = [`engine=${RUN_ENGINES[input.engine] ?? input.engine.replace(/\s+/g, '-')}`, 'notify=0', 'worker=1']
  if (input.session && /^agent:[^\s]+$/.test(input.session)) meta.push(`owner_session=${input.session}`)
  writeFileSync(join(dir, 'meta.txt'), `${meta.join(' ')}\n`, { mode: 0o600 })
  writeFileSync(join(dir, 'tmux_target'), `${input.target}\n`, { mode: 0o600 })
  writeFileSync(join(dir, 'tty.log'), '', { mode: 0o600 })
  writeFileSync(join(dir, 'started_at'), `${nowIso()}\n`, { mode: 0o600 })
  return dir
}

/**
 * @param {string} dir
 * @param {{ status: string, output: string }} result
 */
export function finishRun(dir, result) {
  if (result.status === 'cancelled') {
    writeFileSync(join(dir, '.stopped'), `${nowIso()}\n`, { mode: 0o600 })
  } else if (result.status === 'done') {
    const lines = result.output.split('\n').filter((line) => line.trim() !== '')
    writeFileSync(join(dir, 'result.md'), `${lines.at(-1) ?? 'Worker finished.'}\n`, { mode: 0o600 })
  }
  writeFileSync(join(dir, 'exit_code'), result.status === 'done' ? '0\n' : '1\n', { mode: 0o600 })
  writeFileSync(join(dir, 'ended_at'), `${nowIso()}\n`, { mode: 0o600 })
}

/**
 * `--bin` runs any agent CLI; `--engine` then only names it for Maru.
 *
 * @param {Record<string, string | boolean>} flags
 */
export function buildLaunchCommand(flags) {
  const engine = String(flags.engine ?? 'claude')
  if (!ENGINE_RE.test(engine)) throw new Error('engine must be a short name')
  const bin = typeof flags.bin === 'string' ? flags.bin : ENGINES[engine]
  if (!bin) {
    throw new Error(`engine must be one of ${Object.keys(ENGINES).join(', ')}, or pass --bin`)
  }
  const prompt = String(flags.prompt ?? '')
  if (!prompt) throw new Error('launch needs --prompt')
  return { bin, args: ['--', prompt], engine }
}

/**
 * Terminal text as a person reads it: no escape codes, carriage-return
 * redraws collapsed, credential-looking lines redacted.
 *
 * @param {string} raw
 * @param {number} [max]
 */
export function readableText(raw, max = OUTPUT_CHARS) {
  const text = raw
    .replace(ANSI, '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => (line.split('\r').at(-1) ?? '').replace(CONTROL_CHARS, ''))
    .map((line) => (looksLikeSecret(line) ? '[redacted]' : line))
    .join('\n')
    .trim()
  return text.length > max ? text.slice(-max) : text
}

/**
 * @param {string} path
 */
function readTail(path) {
  let fd
  try {
    const { size } = statSync(path)
    const length = Math.min(size, TAIL_BYTES)
    const buffer = Buffer.alloc(length)
    fd = openSync(path, 'r')
    readSync(fd, buffer, 0, length, size - length)
    return buffer.toString('utf8')
  } catch {
    return ''
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}

/**
 * @param {string[]} tmuxArgs
 */
async function defaultTmux(tmuxArgs) {
  const child = spawn('tmux', tmuxArgs, { stdio: ['ignore', 'pipe', 'pipe'] })
  let stdout = ''
  let stderr = ''
  child.stdout?.on('data', (chunk) => {
    stdout += String(chunk)
  })
  child.stderr?.on('data', (chunk) => {
    stderr += String(chunk)
  })
  const code = await new Promise((resolve) => child.on('close', resolve))
  return { ok: code === 0, stdout, stderr }
}

/**
 * @param {{
 *   flags: Record<string, string | boolean>,
 *   spawnImpl?: typeof spawn,
 *   runTmux?: (args: string[]) => Promise<{ ok: boolean, stdout?: string, stderr?: string }>,
 *   waitMs?: (ms: number) => Promise<void>,
 * }} options
 */
export async function runLaunch(options) {
  const { flags } = options
  const id = String(flags.id ?? '')
  const title = String(flags.title ?? '')
  if (!id || !title) throw new Error('launch needs --id and --title')

  const jobsDir = resolveJobsDir(typeof flags['jobs-dir'] === 'string' ? flags['jobs-dir'] : undefined)
  const cwd = String(flags.cwd ?? process.cwd())
  const jobLog = join(jobsDir, `${id}.log`)
  mkdirSync(jobsDir, { recursive: true, mode: 0o700 })

  const { bin, args: promptArgs, engine } = buildLaunchCommand(flags)
  // Claude Code writes its session where the id says, which gives the Worker a real conversation.
  // `--engine claude --bin <wrapper>` is still Claude Code behind a wrapper script.
  const claudeSession = engine === 'claude' || basename(bin) === 'claude' ? randomUUID() : null
  const args = claudeSession ? ['--session-id', claudeSession, ...promptArgs] : promptArgs
  const useTmux = flags['no-tmux'] !== true
  const supervised = flags.wait === true
  const tmuxSession = String(flags['tmux-session'] ?? 'maru-jobs')
  const target = `${tmuxSession}:${id}`
  const runsRoot = useTmux ? resolveRunsRoot(flags) : null
  const runDir = runsRoot
    ? registerRun({
        runsRoot,
        id,
        target,
        engine,
        ...(typeof flags.session === 'string' ? { session: flags.session } : {}),
      })
    : null
  // A registered run owns the terminal log; the Worker's log path points at it.
  const logPath = runDir ? join(runDir, 'tty.log') : jobLog
  if (runDir) {
    try {
      symlinkSync(logPath, jobLog)
    } catch {
      // An old log from a reused id stays; the supervisor reads logPath directly.
    }
  } else {
    writeFileSync(logPath, '', { encoding: 'utf8', mode: 0o600 })
  }
  const runTmux = options.runTmux ?? defaultTmux
  const waitMs = options.waitMs ?? sleep

  /** @type {Record<string, string | boolean | undefined>} */
  const startFlags = {
    id,
    title,
    kind: 'local-agent',
    'where-kind': String(flags['where-kind'] ?? 'gateway'),
    'where-label': String(flags['where-label'] ?? 'gateway host'),
    progress: `Starting ${engine}`,
    'log-path': jobLog,
    stoppable: true,
  }
  if (typeof flags.session === 'string') startFlags.session = flags.session
  if (typeof flags.agent === 'string') startFlags.agent = flags.agent

  const record = buildStartRecord(startFlags)
  const instruction = readableText(String(flags.prompt), Infinity).slice(0, OUTPUT_CHARS)
  if (instruction) record.instruction = instruction
  record.engine = engine
  if (claudeSession) record.claudeSessionId = claudeSession
  if (useTmux) record.attach = { kind: 'tmux', target }
  if (!supervised) {
    // Nobody drains the control inbox without the supervisor, so only offer the terminal.
    delete record.control
    record.capabilities = useTmux ? ['takeControl'] : []
  }

  // The inbox exists before the record, so Desktop never finds a worker it cannot reach.
  writeControlFile(jobsDir, emptyControlFile(id))
  let current = writeJob(jobsDir, record)
  let lastWrite = Date.now()
  /** @param {Record<string, unknown>} fields */
  const update = (fields) => {
    current = writeJob(jobsDir, { ...current, ...fields, updatedAt: nowIso() })
    lastWrite = Date.now()
  }

  /** @type {import('node:child_process').ChildProcess | null} */
  let child = null
  /** @type {{ code: number | null } | null} */
  let exited = null
  /** @type {Promise<void>} */
  let exit = Promise.resolve()

  if (useTmux) {
    const has = await runTmux(['has-session', '-t', tmuxSession])
    if (!has.ok) await runTmux(['new-session', '-d', '-s', tmuxSession])
    const newWin = await runTmux([
      'new-window',
      '-d',
      '-t',
      tmuxSession,
      '-n',
      id,
      '-c',
      cwd,
      // Hold the agent until pipe-pane is attached so its first lines reach the log.
      'sh',
      '-c',
      'read _ && exec "$0" "$@"',
      bin,
      ...args,
    ])
    if (!newWin.ok) throw new Error(newWin.stderr || 'tmux new-window failed')
    const escapedLog = logPath.replace(/'/g, `'\"'\"'`)
    await runTmux(['pipe-pane', '-t', target, '-o', `cat >> '${escapedLog}'`])
    await runTmux(['send-keys', '-t', target, 'Enter'])
  } else {
    const spawnImpl = options.spawnImpl ?? spawn
    child = spawnImpl(bin, args, {
      cwd,
      detached: !supervised,
      stdio: [supervised ? 'pipe' : 'ignore', 'pipe', 'pipe'],
    })
    const append = (chunk) => appendFileSync(logPath, chunk)
    child.stdout?.on('data', append)
    child.stderr?.on('data', append)
    child.stdin?.on('error', () => undefined)
    exit = new Promise((resolve) => {
      child?.once('exit', (code) => {
        exited = { code }
        resolve()
      })
      child?.once('error', (error) => {
        append(`\n${error.message}\n`)
        exited = { code: 127 }
        resolve()
      })
    })
    if (!supervised) child.unref()
  }

  update({ status: 'running', progress: useTmux ? `tmux ${target}` : 'background process' })

  if (!supervised) {
    return { ok: true, record: current, waiting: false }
  }

  let stopRequested = false
  let lastOutput = ''
  let lastTranscript = ''
  /** @type {string | null} */
  let sessionPath = null
  const readSession = () => {
    if (!claudeSession) return ''
    sessionPath ??= claudeSessionPath(cwd, claudeSession)
    return sessionPath ? readJsonlTail(sessionPath) : ''
  }
  const runningProgress = useTmux ? `tmux ${target}` : 'background process'
  const mirrorOutput = () => {
    /** @type {Record<string, unknown>} */
    const fields = {}
    const output = readableText(readTail(logPath))
    if (output && output !== lastOutput) {
      lastOutput = output
      fields.output = output
    }
    const jsonl = readSession()
    const turns = jsonl ? claudeTranscript(jsonl) : []
    const json = JSON.stringify(turns)
    if (turns.length > 0 && json !== lastTranscript) {
      lastTranscript = json
      fields.transcript = turns
    }
    // A finished Claude turn is a finished Worker; a follow-up after it opens the Worker again.
    if (jsonl) {
      const [status, progress] = claudeTurnEnded(jsonl) ? ['done', 'Finished'] : ['running', runningProgress]
      if (current.status !== status) Object.assign(fields, { status, progress })
    }
    if (Object.keys(fields).length > 0 || Date.now() - lastWrite > HEARTBEAT_MS) update(fields)
  }

  /** @param {Record<string, unknown>} req */
  const applyControl = async (req) => {
    if (req.action === 'steer') {
      const text = typeof req.text === 'string' ? req.text.trim() : ''
      if (!text) return { ...req, status: 'failed', error: 'empty steer text' }
      if (useTmux) {
        const sent = await runTmux(['send-keys', '-t', target, '-l', text])
        if (!sent.ok) return { ...req, status: 'failed', error: sent.stderr || 'send-keys failed' }
        await runTmux(['send-keys', '-t', target, 'Enter'])
      } else if (child?.stdin?.writable) {
        child.stdin.write(`${text}\n`)
      } else {
        return { ...req, status: 'failed', error: 'the worker no longer reads input' }
      }
      update({ progress: looksLikeSecret(text) ? 'Steered' : `Steered: ${text.slice(0, 80)}` })
      return { ...req, status: 'done' }
    }
    if (req.action === 'stop') {
      stopRequested = true
      if (useTmux) await runTmux(['kill-window', '-t', target])
      else child?.kill('SIGTERM')
      return { ...req, status: 'done' }
    }
    if (req.action === 'release') {
      // Take control is a terminal attach; there is nothing to hand back here.
      return { ...req, status: 'done' }
    }
    return { ...req, status: 'failed', error: `unknown action ${String(req.action)}` }
  }

  for (;;) {
    await drainControlPending(jobsDir, id, applyControl)
    mirrorOutput()
    if (stopRequested) break
    if (useTmux) {
      const listed = await runTmux(['list-windows', '-t', tmuxSession, '-F', '#W'])
      const names = (listed.stdout ?? '').split('\n').map((line) => line.trim())
      if (!names.includes(id)) break
    } else if (exited) {
      break
    }
    await waitMs(POLL_MS)
  }

  if (child && !exited) await Promise.race([exit, waitMs(STOP_GRACE_MS)])
  mirrorOutput()

  const code = exited?.code
  const [status, progress] = stopRequested
    ? ['cancelled', 'stopped via worker control']
    : useTmux
      ? ['done', 'tmux window closed']
      : code === 0
        ? ['done', 'exited']
        : ['failed', `exited with code ${String(code)}`]
  if (runDir) finishRun(runDir, { status, output: lastOutput })
  return runCommand({
    command: 'finish',
    flags: { id, status, progress, 'jobs-dir': jobsDir },
  })
}

const SUPERVISOR_ENV = ['PATH', 'HOME', 'MARU_JOBS_DIR', 'MARU_RUNS_ROOT', 'CLAUDE_CONFIG_DIR', 'TMUX_TMPDIR']

/**
 * How to start the supervisor so it outlives whoever launched it. A detached
 * child still sits in the caller's cgroup and dies when that cgroup is
 * cleaned up, so with a systemd user manager it runs as its own transient
 * unit instead.
 *
 * @param {{ argv: string[], id: string, systemd: boolean, env?: NodeJS.ProcessEnv, stamp?: number }} input
 * @returns {{ command: string, args: string[], detached: boolean }}
 */
export function supervisorCommand(input) {
  const env = input.env ?? process.env
  const node = [process.execPath, fileURLToPath(import.meta.url), ...input.argv, '--wait']
  if (!input.systemd) return { command: node[0], args: node.slice(1), detached: true }
  const unit = `maru-launch-${input.id.replace(/[^A-Za-z0-9_.-]/g, '-')}-${String(input.stamp ?? Date.now())}`
  const setenv = SUPERVISOR_ENV.filter((name) => env[name]).map((name) => `--setenv=${name}`)
  return {
    command: 'systemd-run',
    args: ['--user', '--collect', '--quiet', '--same-dir', '-p', 'KillMode=none', `--unit=${unit}`, ...setenv, '--', ...node],
    detached: false,
  }
}

function hasSystemdUser() {
  const probe = spawnSync('systemctl', ['--user', 'show-environment'], { stdio: 'ignore' })
  return !probe.error && probe.status === 0
}

/**
 * @param {{ command: string, args: string[], detached: boolean }} plan
 * @returns {Promise<boolean>}
 */
async function startSupervisor(plan) {
  const child = spawn(plan.command, plan.args, { detached: plan.detached, stdio: 'ignore' })
  if (plan.detached) {
    child.unref()
    return true
  }
  // systemd-run returns once the unit is started.
  const code = await new Promise((resolve) => {
    child.once('error', () => resolve(-1))
    child.once('exit', resolve)
  })
  return code === 0
}

/**
 * Starts the supervisor (`--wait`) in the background and returns once the
 * agent is running, so the caller is not blocked for the agent's lifetime.
 *
 * @param {string[]} argv
 * @param {Record<string, string | boolean>} flags
 */
async function launchInBackground(argv, flags) {
  const { engine } = buildLaunchCommand(flags)
  const id = String(flags.id ?? '')
  if (!id || !flags.title) throw new Error('launch needs --id and --title')
  const jobsDir = resolveJobsDir(typeof flags['jobs-dir'] === 'string' ? flags['jobs-dir'] : undefined)
  // Workers whose supervisor died earlier still say running; settle them first.
  reconcileWorkers({ jobsDir })
  const supervisor =
    hasSystemdUser() && (await startSupervisor(supervisorCommand({ argv, id, systemd: true })))
      ? 'systemd'
      : (await startSupervisor(supervisorCommand({ argv, id, systemd: false })))
        ? 'detached'
        : null
  if (!supervisor) throw new Error(`worker ${id} supervisor did not start`)
  for (let attempt = 0; attempt < 100; attempt += 1) {
    await sleep(100)
    try {
      const record = readJob(jobsDir, id)
      if (record.progress !== `Starting ${engine}`) {
        return { ok: true, record, supervisor }
      }
    } catch {
      // The supervisor has not written the record yet.
    }
  }
  throw new Error(`worker ${id} did not start; see ${join(jobsDir, `${id}.log`)}`)
}

async function main(argv = process.argv.slice(2)) {
  try {
    const flags = parseLaunchArgs(argv)
    const result =
      flags.wait === true ? await runLaunch({ flags }) : await launchInBackground(argv, flags)
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
    return 0
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
    return 1
  }
}

const entry = process.argv[1]?.replace(/\\/g, '/')
if (entry?.endsWith('/launch.mjs') || entry?.endsWith('/maru-jobs/scripts/launch.mjs')) {
  main().then(
    (code) => process.exit(code),
    (err) => {
      process.stderr.write(`${err instanceof Error ? err.message : err}\n`)
      process.exit(1)
    },
  )
}

export { main }
