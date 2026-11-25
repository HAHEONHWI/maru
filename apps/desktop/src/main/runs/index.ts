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
  withFallbackPath,
  type SpawnPty,
  type SshConnection,
  type WorkspacesStore,
} from '@chaeyn/maru-runner'
import { registerCandidatesIpc, spawnSsh } from './candidates-ipc'
import { registerRunsIpc } from './ipc'

export interface RunsHost {
  readonly settings?: WorkspacesStore
  readonly log?: Pick<MainLog, 'warn' | 'info'>
}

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
  // Fallback directories are set now so the first terminal does not wait on
  // that login shell. The login PATH replaces them when the shell returns.
  const env: NodeJS.ProcessEnv = { ...process.env }
  env['PATH'] = withFallbackPath(process.env['PATH'] ?? '', process.env['HOME'] ?? '')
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
