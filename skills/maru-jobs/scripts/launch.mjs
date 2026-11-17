#!/usr/bin/env node
/**
 * Launch a local coding agent and keep its maru job record updated.
 *
 * Prefer tmux (default). Use --no-tmux for a plain background process.
 * By default the CLI starts the agent, marks the job running, and returns.
 * Pass --wait to poll until the tmux window exits, then finish the record.
 */

import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { drainControlPending, emptyControlFile, writeControlFile } from './control.mjs'
import { applyUpdate, buildStartRecord, runCommand } from './job.mjs'
import { resolveJobsDir, writeJob } from './record.mjs'

const ENGINES = {
  claude: 'claude',
  cursor: 'cursor-agent',
}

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

/**
 * @param {Record<string, string | boolean>} flags
 */
export function buildLaunchCommand(flags) {
  const engine = String(flags.engine ?? 'claude')
  const bin = ENGINES[engine]
  if (!bin) throw new Error(`engine must be one of ${Object.keys(ENGINES).join(', ')}`)
  const prompt = String(flags.prompt ?? '')
  if (!prompt) throw new Error('launch needs --prompt')
  return { bin, args: ['--', prompt], engine }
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
  const logPath = join(jobsDir, `${id}.log`)
  mkdirSync(jobsDir, { recursive: true, mode: 0o700 })
  writeFileSync(logPath, '', { encoding: 'utf8', mode: 0o600 })

  const { bin, args, engine } = buildLaunchCommand(flags)
  /** @type {Record<string, string | boolean | undefined>} */
  const startFlags = {
    id,
    title,
    kind: 'local-agent',
    'where-kind': String(flags['where-kind'] ?? 'gateway'),
    'where-label': String(flags['where-label'] ?? 'gateway host'),
    progress: `Starting ${engine}`,
    'log-path': logPath,
    stoppable: true,
  }
  if (typeof flags.session === 'string') startFlags.session = flags.session
  if (typeof flags.agent === 'string') startFlags.agent = flags.agent

  const started = writeJob(jobsDir, buildStartRecord(startFlags))
  writeControlFile(jobsDir, emptyControlFile(id))
  const useTmux = flags['no-tmux'] !== true
  const tmuxSession = String(flags['tmux-session'] ?? 'maru-jobs')
  const runTmux = options.runTmux ?? defaultTmux

  /**
   * Apply Desktop steer/stop/release requests from the control inbox.
   * @param {{ stopRequested?: boolean }} state
   */
  async function handleControl(state) {
    await drainControlPending(jobsDir, id, async (req) => {
      const action = req.action
      if (action === 'steer') {
        const text = typeof req.text === 'string' ? req.text : ''
        if (!text.trim()) {
          return { ...req, status: 'failed', error: 'empty steer text' }
        }
        if (useTmux) {
          const sent = await runTmux(['send-keys', '-t', `${tmuxSession}:${id}`, '-l', text])
          if (!sent.ok) return { ...req, status: 'failed', error: sent.stderr || 'send-keys failed' }
          await runTmux(['send-keys', '-t', `${tmuxSession}:${id}`, 'Enter'])
        } else {
          writeFileSync(logPath, `\n[steer] ${text}\n`, { flag: 'a' })
        }
        writeJob(
          jobsDir,
          applyUpdate(started, { progress: `Steered: ${text.slice(0, 80)}` }),
        )
        return { ...req, status: 'done' }
      }
      if (action === 'stop') {
        state.stopRequested = true
        if (useTmux) await runTmux(['kill-window', '-t', `${tmuxSession}:${id}`])
        return { ...req, status: 'done' }
      }
      if (action === 'release') {
        // Take-control is Desktop/runs attach; release is acknowledged for local agents.
        return { ...req, status: 'done' }
      }
      return { ...req, status: 'failed', error: `unknown action ${String(action)}` }
    })
  }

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
      bin,
      ...args,
    ])
    if (!newWin.ok) throw new Error(newWin.stderr || 'tmux new-window failed')
    const escapedLog = logPath.replace(/'/g, `'\"'\"'`)
    await runTmux(['pipe-pane', '-t', `${tmuxSession}:${id}`, '-o', `cat >> '${escapedLog}'`])
  } else {
    const spawnImpl = options.spawnImpl ?? spawn
    const child = spawnImpl(bin, args, {
      cwd,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    child.stdout?.on('data', (chunk) => {
      writeFileSync(logPath, chunk, { flag: 'a' })
    })
    child.stderr?.on('data', (chunk) => {
      writeFileSync(logPath, chunk, { flag: 'a' })
    })
    child.unref()
  }

  const running = writeJob(
    jobsDir,
    applyUpdate(started, {
      status: 'running',
      progress: useTmux ? `tmux ${tmuxSession}:${id}` : 'background process',
    }),
  )

  if (flags.wait !== true) {
    return { ok: true, record: running, waiting: false }
  }

  const waitMs = options.waitMs ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
  /** @type {{ stopRequested?: boolean }} */
  const controlState = {}
  for (;;) {
    await handleControl(controlState)
    if (controlState.stopRequested) break
    if (!useTmux) {
      // Background non-tmux wait is best-effort via control stop only.
      await waitMs(1000)
      continue
    }
    const listed = await runTmux(['list-windows', '-t', tmuxSession, '-F', '#W'])
    const names = (listed.stdout ?? '').split('\n').map((line) => line.trim())
    if (!names.includes(id)) break
    await waitMs(1000)
  }

  return runCommand({
    command: 'finish',
    flags: {
      id,
      status: controlState.stopRequested ? 'cancelled' : 'done',
      progress: controlState.stopRequested ? 'stopped via worker control' : 'tmux window closed',
      'jobs-dir': jobsDir,
    },
  })
}

async function main(argv = process.argv.slice(2)) {
  try {
    const flags = parseLaunchArgs(argv)
    const result = await runLaunch({ flags })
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
