import { spawn } from 'node:child_process'
import type { IpcMain } from 'electron'
import { RUNS_CHANNEL, type HostTestResult, type WorkspaceCandidate } from '../../shared/runs'
import { testSshHost, workspaceCandidates, type SshRunner } from './candidates'
import type { WorkspacesStore } from './settings'

const TEST_TIMEOUT_MS = 12_000

/** Spawns `ssh` with the given arguments and collects its output. */
export function spawnSsh(env: NodeJS.ProcessEnv, timeoutMs = TEST_TIMEOUT_MS): SshRunner {
  return (args) =>
    new Promise((resolve) => {
      const child = spawn('ssh', [...args], { stdio: ['ignore', 'pipe', 'pipe'], env })
      let stdout = ''
      let stderr = ''
      let timedOut = false
      const timer = setTimeout(() => {
        timedOut = true
        child.kill('SIGKILL')
      }, timeoutMs)
      child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk))
      child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk))
      child.on('error', () => {
        clearTimeout(timer)
        resolve({ code: null, stdout, stderr, timedOut: false })
      })
      child.on('close', (code) => {
        clearTimeout(timer)
        resolve({ code: timedOut ? null : code, stdout, stderr, timedOut })
      })
    })
}

export interface CandidatesIpcDeps {
  readonly ipcMain: Pick<IpcMain, 'handle' | 'removeHandler'>
  readonly settings: WorkspacesStore
  /** The connected Gateway's URL, or null before one is set up. */
  readonly gatewayUrl: () => string | null
  /** The Gateway's `node.list`; rejects when not connected or not allowed. */
  readonly listNodes: () => Promise<unknown>
  readonly hostname: string
  readonly socketDir: string
  readonly runSsh: SshRunner
  readonly ready?: Promise<unknown>
}

/** Recommended ssh locations and the connection test behind one-click add (spec 0025). */
export function registerCandidatesIpc(deps: CandidatesIpcDeps): () => void {
  deps.ipcMain.handle(RUNS_CHANNEL.candidates, async (): Promise<WorkspaceCandidate[]> => {
    const [{ settings }, nodes] = await Promise.all([
      deps.settings.load(),
      // Without the node list the Gateway host is still worth suggesting.
      deps.listNodes().catch(() => null),
    ])
    let gatewayUrl: string | null = null
    try {
      gatewayUrl = deps.gatewayUrl()
    } catch {
      gatewayUrl = null
    }
    return workspaceCandidates({ gatewayUrl, nodes, hostname: deps.hostname, settings })
  })
  deps.ipcMain.handle(
    RUNS_CHANNEL.testHost,
    async (_event, raw: unknown): Promise<HostTestResult> => {
      const host = typeof raw === 'string' ? raw.trim() : ''
      await deps.ready
      return testSshHost({ host, socketDir: deps.socketDir }, deps.runSsh)
    },
  )
  return () => {
    deps.ipcMain.removeHandler(RUNS_CHANNEL.candidates)
    deps.ipcMain.removeHandler(RUNS_CHANNEL.testHost)
  }
}
