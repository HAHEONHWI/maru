import { TERMINAL_WORKER_STATUSES } from '@chaeyn/maru-jobs'
import type { BridgeStatus } from '@chaeyn/maru-openclaw-bridge/core'
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { WorkersApi, WorkersSnapshot } from '../../shared/jobs'
import { NOTIFICATION_DEFAULTS } from '../../shared/notifications'
import { createWorkersApi } from '../../preload/workersApi'
import { ipcPair } from './fakeIpc'
import { listRecords } from '../runs/discovery'
import { createTmux } from '../runs/tmux'
import { createAssistantService, type GatewayBridge } from './service'
import { registerWorkersIpc } from './workersIpc'

/**
 * A fake local worker driven end to end: renderer Workers API → main IPC →
 * control inbox (written through the Gateway workspace) → the real launcher
 * wrapper → a dummy agent CLI that echoes every follow-up it reads.
 */

const LAUNCH = resolve(__dirname, '../../../../../skills/maru-jobs/scripts/launch.mjs')
const AGENT_ID = 'chief'
const CONNECTED: BridgeStatus = { kind: 'connected', scopes: [], methods: [], serverVersion: 'e2e' }
const HAS_TMUX = spawnSync('tmux', ['-V']).status === 0

const DUMMY_AGENT = `#!${process.execPath}
import { createInterface } from 'node:readline'
const prompt = process.argv.slice(2).filter((arg) => arg !== '--').join(' ')
console.log('ready: ' + prompt)
createInterface({ input: process.stdin }).on('line', (line) => console.log('echo: ' + line))
`

/** The Gateway's workspace RPCs over a directory, as the Gateway host sees the bot workspace. */
class WorkspaceGateway implements GatewayBridge {
  private readonly statusListeners = new Set<(status: BridgeStatus) => void>()

  constructor(private readonly root: string) {}

  private inside(path: unknown): string {
    const full = resolve(this.root, String(path))
    if (relative(this.root, full).startsWith('..')) throw new Error('outside the workspace')
    return full
  }

  onStatus(listener: (status: BridgeStatus) => void) {
    this.statusListeners.add(listener)
    return () => this.statusListeners.delete(listener)
  }

  onEvent() {
    return () => undefined
  }

  connect() {
    return new Promise<never>(() => undefined)
  }

  close() {
    return Promise.resolve()
  }

  status(status: BridgeStatus) {
    for (const listener of this.statusListeners) listener(status)
  }

  async request<T>(method: string, params?: unknown): Promise<T> {
    const input = (params ?? {}) as Record<string, unknown>
    if (method === 'agents.workspace.list') {
      const names = readdirSync(this.inside(input.path))
      return { entries: names.map((name) => ({ name, kind: 'file' })) } as T
    }
    if (method === 'agents.workspace.get') {
      return { file: { content: readFileSync(this.inside(input.path), 'utf8') } } as T
    }
    // Like OpenClaw 2026.11: bootstrap files only, never work/jobs.
    if (method === 'agents.files.set') throw new Error(`unsupported file "${String(input.name)}"`)
    // Existing files in the session's workspace, with a hash compare-and-swap.
    if (method === 'sessions.files.get' || method === 'sessions.files.set') {
      const target = this.inside(input.path)
      if (!existsSync(target)) throw new Error('session file not found')
      const current = readFileSync(target, 'utf8')
      const hash = createHash('sha256').update(current).digest('hex')
      if (method === 'sessions.files.get') return { file: { content: current, hash } } as T
      if (input.expectedHash !== hash) throw new Error('session file changed since it was read')
      writeFileSync(`${target}.gateway.tmp`, String(input.content))
      renameSync(`${target}.gateway.tmp`, target)
      return { file: { path: input.path } } as T
    }
    return {} as T
  }
}

async function until<T>(
  read: () => Promise<T>,
  done: (value: T) => boolean,
  what: string,
  timeoutMs = 15_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs
  let last = await read()
  while (!done(last)) {
    if (Date.now() > deadline) {
      throw new Error(`timed out waiting for ${what}; last: ${JSON.stringify(last)}`)
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
    last = await read()
  }
  return last
}

describe('Workers end to end with a fake local worker', () => {
  let root: string
  let workspace: string
  let agentPath: string
  let api: WorkersApi
  let stopService: () => void
  let tmuxEnv: NodeJS.ProcessEnv
  let cleanups: Array<() => Promise<unknown>>

  beforeEach(async () => {
    cleanups = []
    root = mkdtempSync(join(tmpdir(), 'maru-workers-e2e-'))
    // A tmux server of its own, so a run never touches the user's sessions.
    tmuxEnv = { ...process.env, TMUX_TMPDIR: root, TMUX: '' }
    workspace = join(root, 'workspace')
    mkdirSync(join(workspace, 'work', 'jobs'), { recursive: true })
    mkdirSync(join(root, 'bin'))
    agentPath = join(root, 'bin', 'echo-agent.mjs')
    writeFileSync(agentPath, DUMMY_AGENT)
    chmodSync(agentPath, 0o755)

    const gateway = new WorkspaceGateway(workspace)
    const service = createAssistantService({
      createBridge: () => gateway,
      deviceId: 'e2e-device',
      clock: {
        now: Date.now,
        setTimeout: (callback, ms) => {
          const timer = setTimeout(callback, ms)
          return () => clearTimeout(timer)
        },
      },
      notifier: { show: () => undefined },
      noticeSettings: () => NOTIFICATION_DEFAULTS,
      isFocused: () => false,
      emit: () => undefined,
      log: () => undefined,
    })
    service.start()
    gateway.status(CONNECTED)
    await new Promise((resolve) => setTimeout(resolve, 0))
    stopService = () => void gateway.close()

    const ipc = ipcPair()
    registerWorkersIpc(ipc.ipcMain, service)
    api = createWorkersApi(ipc.ipcRenderer)
  })

  afterEach(async () => {
    try {
      spawnSync('tmux', ['kill-server'], { env: tmuxEnv })
      await Promise.all(cleanups.map((cleanup) => cleanup()))
    } finally {
      stopService()
      rmSync(root, { recursive: true, force: true })
    }
  }, 20_000)

  const launchFlags = (id: string) => [
    LAUNCH,
    '--id',
    id,
    '--title',
    'Echo worker',
    '--engine',
    'echo',
    '--bin',
    agentPath,
    '--prompt',
    'Say hello',
    '--agent',
    AGENT_ID,
    '--jobs-dir',
    join(workspace, 'work', 'jobs'),
  ]

  const workerIn = (id: string) => (snapshot: WorkersSnapshot) =>
    snapshot.workers.find((worker) => worker.id === id)

  const list = () => api.list({ agentId: AGENT_ID })

  const startLauncher = (args: string[], env?: NodeJS.ProcessEnv) => {
    const launcher = spawn(process.execPath, args, { cwd: workspace, env, stdio: 'ignore' })
    const exited = new Promise<number | null>((done) => launcher.once('exit', done))
    cleanups.push(() => {
      if (launcher.exitCode === null && launcher.signalCode === null) launcher.kill('SIGKILL')
      return exited
    })
    return exited
  }

  const settled = (id: string) => () =>
    until(
      list,
      (snap) => {
        const status = workerIn(id)(snap)?.status
        return status === undefined || TERMINAL_WORKER_STATUSES.has(status)
      },
      `worker ${id} to finish`,
      10_000,
    )

  it('shows the instruction and output, delivers follow-ups, and stops the worker', async () => {
    const id = 'e2e-pipe'
    const exited = startLauncher([...launchFlags(id), '--no-tmux', '--wait'])
    const find = workerIn(id)

    const started = find(
      await until(list, (snap) => /ready: Say hello/.test(find(snap)?.output ?? ''), 'output'),
    )
    expect(started).toMatchObject({
      title: 'Echo worker',
      instruction: 'Say hello',
      engine: 'echo',
      status: 'running',
    })
    expect(started?.capabilities).toEqual(expect.arrayContaining(['steer', 'stop']))
    expect(started?.capabilities).not.toContain('takeControl')
    await expect(api.takeControl({ agentId: AGENT_ID, workerId: id })).resolves.toMatchObject({
      ok: false,
    })

    await expect(
      api.steer({ agentId: AGENT_ID, workerId: id, text: 'follow-up one' }),
    ).resolves.toEqual({ ok: true })
    await until(list, (snap) => /echo: follow-up one/.test(find(snap)?.output ?? ''), 'echo')

    await expect(api.stop({ agentId: AGENT_ID, workerId: id })).resolves.toEqual({ ok: true })
    const stopped = await until(list, (snap) => find(snap)?.status === 'cancelled', 'cancelled')
    expect(find(stopped)?.output).toMatch(/ready: Say hello[\s\S]*echo: follow-up one/)
    expect(await exited).toBe(0)
  }, 30_000)

  it('hands back an attachable tmux target and steers through the terminal', async ({ skip }) => {
    if (!HAS_TMUX) skip('tmux is not installed on this host')
    const id = 'e2e-tmux'
    const session = 'maru-e2e'
    const tmux = (...args: string[]) => spawnSync('tmux', args, { env: tmuxEnv }).status
    const find = workerIn(id)
    const runsRoot = join(root, 'runs')
    cleanups.push(settled(id))
    expect(
      await startLauncher(
        [...launchFlags(id), '--tmux-session', session, '--runs-root', runsRoot],
        tmuxEnv,
      ),
    ).toBe(0)
    await until(list, (snap) => /ready: Say hello/.test(find(snap)?.output ?? ''), 'output')

    const control = await api.takeControl({ agentId: AGENT_ID, workerId: id })
    expect(control).toEqual({
      ok: true,
      attach: { kind: 'tmux', target: `${session}:${id}` },
      where: { kind: 'gateway', label: 'gateway host' },
    })
    expect(tmux('has-session', '-t', `${session}:${id}`)).toBe(0)
    // Desktop's run discovery finds the Worker live, so Take control opens it in a pane.
    const runs = await listRecords({ root: runsRoot, defaultSession: session }, createTmux(tmuxEnv))
    expect(runs.find((run) => run.summary.id === id)).toMatchObject({
      target: { session, window: id },
      summary: { state: 'running', live: true, notifyComplete: false },
    })

    await expect(
      api.steer({ agentId: AGENT_ID, workerId: id, text: 'follow-up two' }),
    ).resolves.toEqual({ ok: true })
    await until(list, (snap) => /echo: follow-up two/.test(find(snap)?.output ?? ''), 'echo')

    await expect(api.stop({ agentId: AGENT_ID, workerId: id })).resolves.toEqual({ ok: true })
    await until(list, (snap) => find(snap)?.status === 'cancelled', 'cancelled')
    expect(tmux('has-session', '-t', `${session}:${id}`)).not.toBe(0)
    const ended = await listRecords(
      { root: runsRoot, defaultSession: session },
      createTmux(tmuxEnv),
    )
    expect(ended.find((run) => run.summary.id === id)?.summary.state).toBe('stopped')
  }, 30_000)
})
