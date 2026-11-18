import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { enqueueWorkerControl, loadAgentWorkers, type WorkersGateway } from './jobs'

/**
 * Worker control against a real, throwaway OpenClaw Gateway: isolated state
 * directory, loopback, a free port, a test-only token. Opt in with
 * MARU_OPENCLAW_IT=1 and an `openclaw` binary on PATH; it never touches a
 * running Gateway or ~/.openclaw.
 */

const ENABLED =
  process.env['MARU_OPENCLAW_IT'] === '1' && spawnSync('openclaw', ['--version']).status === 0
const TOKEN = 'maru-it-token-not-secret'
const AGENT_ID = 'main'
const WORKER_ID = 'it-local-agent'
const CONTROL = resolve(__dirname, '../../../../../skills/maru-jobs/scripts/control.mjs')

function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const server = createServer()
    server.once('error', fail)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      server.close(() => done(typeof address === 'object' && address ? address.port : 0))
    })
  })
}

/** The Gateway through `openclaw gateway call`, the same RPCs Desktop sends. */
function cliGateway(env: NodeJS.ProcessEnv, port: number): WorkersGateway {
  return {
    request(method, params) {
      return new Promise((done, fail) => {
        const child = spawn(
          'openclaw',
          [
            'gateway',
            'call',
            method,
            '--url',
            `ws://127.0.0.1:${port}`,
            '--token',
            TOKEN,
            '--json',
            '--params',
            JSON.stringify(params ?? {}),
          ],
          { env, stdio: ['ignore', 'pipe', 'pipe'] },
        )
        let stdout = ''
        let stderr = ''
        child.stdout.on('data', (chunk) => (stdout += String(chunk)))
        // Failures print their JSON on stderr.
        child.stderr.on('data', (chunk) => (stderr += String(chunk)))
        child.once('close', (code) => {
          let body: { ok?: boolean; error?: { message?: string; details?: unknown } } = {}
          for (const text of [stdout, stderr]) {
            try {
              body = JSON.parse(text.slice(text.indexOf('{'))) as typeof body
              break
            } catch {
              // Not JSON: try the other stream, then report the exit code below.
            }
          }
          if (code === 0 && body.ok !== false) return done(body)
          fail(
            Object.assign(new Error(body.error?.message ?? `${method} exited ${String(code)}`), {
              details: body.error?.details,
            }),
          )
        })
      })
    },
  }
}

describe.skipIf(!ENABLED)('Worker control through a real OpenClaw Gateway', () => {
  let root: string
  let workspace: string
  let gatewayProcess: ChildProcess
  let gateway: WorkersGateway

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'maru-openclaw-it-'))
    workspace = join(root, 'workspace')
    mkdirSync(join(workspace, 'work', 'jobs'), { recursive: true })
    const port = await freePort()
    // Test-runner variables change how the OpenClaw CLI prints; run it as a shell would.
    const shellEnv = Object.fromEntries(
      Object.entries(process.env).filter(([name]) => !/^(VITEST|NODE_ENV|TEST$)/.test(name)),
    )
    const env = {
      ...shellEnv,
      OPENCLAW_STATE_DIR: join(root, 'state'),
      OPENCLAW_CONFIG_PATH: join(root, 'state', 'openclaw.json'),
    }
    mkdirSync(join(root, 'state'))
    writeFileSync(
      env.OPENCLAW_CONFIG_PATH,
      JSON.stringify({
        gateway: { mode: 'local', port, bind: 'loopback', auth: { mode: 'token', token: TOKEN } },
        agents: { defaults: { workspace } },
      }),
    )
    const now = new Date().toISOString()
    writeFileSync(
      join(workspace, 'work', 'jobs', `${WORKER_ID}.json`),
      JSON.stringify({
        version: 1,
        id: WORKER_ID,
        title: 'Integration worker',
        kind: 'local-agent',
        where: { kind: 'gateway', label: 'gateway host' },
        status: 'running',
        startedAt: now,
        updatedAt: now,
        stoppable: true,
        control: { kind: 'file', path: `work/jobs/${WORKER_ID}.control.json` },
      }),
    )
    writeFileSync(
      join(workspace, 'work', 'jobs', `${WORKER_ID}.control.json`),
      JSON.stringify({ version: 1, workerId: WORKER_ID, pending: [], processed: [] }),
    )

    gatewayProcess = spawn(
      'openclaw',
      [
        'gateway',
        'run',
        '--port',
        String(port),
        '--bind',
        'loopback',
        '--auth',
        'token',
        '--token',
        TOKEN,
      ],
      { env, stdio: 'ignore' },
    )
    gateway = cliGateway(env, port)
    const deadline = Date.now() + 90_000
    for (;;) {
      try {
        await gateway.request('health', {})
        break
      } catch (error) {
        if (Date.now() > deadline) throw error
        await new Promise((done) => setTimeout(done, 1000))
      }
    }
    // A bot that has chatted has a main session; a fresh Gateway needs one made.
    await gateway.request('sessions.create', { key: `agent:${AGENT_ID}:main`, agentId: AGENT_ID })
  }, 120_000)

  afterAll(() => {
    gatewayProcess?.kill('SIGTERM')
    if (root) rmSync(root, { recursive: true, force: true })
  })

  it('refuses work/jobs through agents.files.set', async () => {
    await expect(
      gateway.request('agents.files.set', {
        agentId: AGENT_ID,
        name: `work/jobs/${WORKER_ID}.control.json`,
        content: '{}',
      }),
    ).rejects.toThrow(/unsupported file/)
  })

  it('lists the Worker and delivers steer and stop into its inbox via sessions.files', async () => {
    const snapshot = await loadAgentWorkers(gateway, { agentId: AGENT_ID })
    const worker = snapshot.workers.find((row) => row.id === WORKER_ID)
    expect(snapshot.gaps).toEqual([])
    expect(worker?.capabilities).toEqual(expect.arrayContaining(['steer', 'stop']))
    if (!worker) return

    await expect(
      enqueueWorkerControl(gateway, { agentId: AGENT_ID, worker, action: 'steer', text: 'hello' }),
    ).resolves.toEqual({ ok: true })

    // The launcher drains on the Gateway host; Desktop's next write must survive that rewrite.
    const control = (await import(pathToFileURL(CONTROL).href)) as {
      drainControlPending(
        dir: string,
        id: string,
        handler: (req: object) => object,
      ): Promise<unknown>
    }
    await control.drainControlPending(join(workspace, 'work', 'jobs'), WORKER_ID, (req) => ({
      ...req,
      status: 'done',
    }))
    await expect(
      enqueueWorkerControl(gateway, { agentId: AGENT_ID, worker, action: 'stop' }),
    ).resolves.toEqual({ ok: true })

    const inbox = JSON.parse(
      readFileSync(join(workspace, 'work', 'jobs', `${WORKER_ID}.control.json`), 'utf8'),
    ) as { pending: { action: string }[]; processed: { action: string; text?: string }[] }
    expect(inbox.processed).toEqual([expect.objectContaining({ action: 'steer', text: 'hello' })])
    expect(inbox.pending).toEqual([expect.objectContaining({ action: 'stop' })])
  }, 60_000)

  it('stops a session Worker with sessions.abort', async () => {
    const sessionKey = `agent:${AGENT_ID}:it-subagent`
    await gateway.request('sessions.create', { key: sessionKey, agentId: AGENT_ID })
    const result = await enqueueWorkerControl(gateway, {
      agentId: AGENT_ID,
      worker: {
        version: 1,
        id: 'it-subagent',
        title: 'Subagent',
        kind: 'subagent',
        where: { kind: 'gateway', label: 'gateway host' },
        status: 'running',
        startedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        source: 'subagent',
        stale: false,
        capabilities: ['steer', 'stop'],
        control: { kind: 'session', sessionKey },
      },
      action: 'stop',
    })
    expect(result).toEqual({ ok: true })
  }, 30_000)
})
