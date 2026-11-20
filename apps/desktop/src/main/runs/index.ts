import { app, clipboard, ipcMain, type BrowserWindow } from 'electron'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { MainLog } from '../log'
import {
  createLocalExec,
  createLocalSource,
  createRunsAudit,
  createSshSource,
  createTmux,
  createWorkspacesStore,
  resolveLoginPath,
  type SpawnPty,
  type SshConnection,
  type WorkspacesStore,
} from '@chaeyn/maru-runner'
import { registerCandidatesIpc, spawnSsh } from './candidates-ipc'
import { registerRunsIpc } from './ipc'

export interface RunsHost {
  /** Shared with Cleanup so both read the same workspaces file. */
  readonly settings?: WorkspacesStore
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
      log: host.log,
    },
  })
  return () => {
    disposeCandidates()
    disposeRuns()
  }
}
