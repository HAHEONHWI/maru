import { app, clipboard, ipcMain, type BrowserWindow } from 'electron'
import { mkdirSync } from 'node:fs'
import { hostname } from 'node:os'
import { join } from 'node:path'
import type { MainLog } from '../log'
import {
  createLocalExec,
  createLocalSource,
  createRunsAudit,
  createSshSource,
  createTmux,
  createWorkspacesStore,
  nodeStatusFrom,
  nodeStatusProblem,
  resolveLoginPath,
  type NotifySendInput,
  type NotifySendResult,
  type SpawnPty,
  type SshConnection,
  type WorkspacesStore,
} from '@chaeyn/maru-runner'
import { registerCandidatesIpc, spawnSsh } from './candidates-ipc'
import { registerRunsIpc } from './ipc'

export interface RunsHost {
  /** The Gateway's `node.list`, from the assistant connection. */
  readonly listNodes: () => Promise<unknown>
  /** The configured Gateway URL, for recommending its host as a location. */
  readonly gatewayUrl?: () => string | null
  /** Shared with Cleanup so both read the same workspaces file. */
  readonly settings?: WorkspacesStore
  /** One chat.send to the bot that owns a finished run (issue #151). */
  readonly sendCompletion?: (input: NotifySendInput) => Promise<NotifySendResult>
  readonly log?: Pick<MainLog, 'warn' | 'info'>
}

/**
 * node-pty is a native module. Loading it at the first terminal keeps it off the path to the first
 * window, and a build without the native binding still starts.
 */
const spawnPty: SpawnPty = (file, args, options) => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const pty = require('node-pty') as typeof import('node-pty')
  return pty.spawn(file, args, options)
}

export function registerRuns(window: BrowserWindow, host: RunsHost): () => void {
  const userData = app.getPath('userData')
  const socketDir = join(userData, 'ssh')
  mkdirSync(socketDir, { recursive: true, mode: 0o700 })
  const ssh: SshConnection = { socketDir, hostKeys: 'ssh-config' }
  // tmux and the agent CLIs live on the login PATH, which a Dock launch lacks.
  const env: NodeJS.ProcessEnv = { ...process.env }
  const ready = resolveLoginPath(process.env).then((path) => (env['PATH'] = path))
  const tmux = createTmux(env)
  const exec = createLocalExec(env)
  const settings =
    host.settings ??
    createWorkspacesStore(
      {
        settings: join(userData, 'workspaces.json'),
        legacy: join(userData, 'runs-settings.json'),
        recent: join(userData, 'workspaces-recent.json'),
      },
      process.env,
    )
  const disposeCandidates = registerCandidatesIpc({
    ipcMain,
    settings,
    gatewayUrl: host.gatewayUrl ?? (() => null),
    listNodes: host.listNodes,
    hostname: hostname(),
    ssh,
    runSsh: spawnSsh(env),
    ready,
  })
  const disposeRuns = registerRunsIpc({
    window,
    deps: {
      ipcMain,
      clipboard,
      settings,
      createSources: (settings) => [
        createLocalSource(settings.local, { tmux, exec, shell: process.env['SHELL'] }),
        ...settings.remotes.map((remote) => createSshSource(remote, ssh)),
      ],
      spawnPty,
      audit: createRunsAudit(join(userData, 'audit', 'runs.jsonl')),
      env,
      ready,
      pid: process.pid,
      nodeStatus: async () => {
        try {
          return nodeStatusFrom(await host.listNodes(), hostname())
        } catch (error) {
          return nodeStatusProblem(error)
        }
      },
      sendCompletion: host.sendCompletion,
      log: host.log,
    },
  })
  return () => {
    disposeCandidates()
    disposeRuns()
  }
}
