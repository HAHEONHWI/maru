import { app, clipboard, ipcMain, type BrowserWindow } from 'electron'
import { spawn } from 'node-pty'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { createRunsAudit } from './audit'
import { registerRunsIpc } from './ipc'
import { createRunsSettingsStore, type RunsSettingsStore } from './settings'
import { createLocalSource, createSshSource } from './source'
import { createTmux } from './tmux'

export function registerRuns(
  window: BrowserWindow,
  options: { readonly settings?: RunsSettingsStore } = {},
): () => void {
  const userData = app.getPath('userData')
  const socketDir = join(userData, 'ssh')
  mkdirSync(socketDir, { recursive: true, mode: 0o700 })
  return registerRunsIpc({
    window,
    deps: {
      ipcMain,
      clipboard,
      settings:
        options.settings ??
        createRunsSettingsStore(join(userData, 'runs-settings.json'), process.env),
      createSource: (settings) =>
        settings.kind === 'ssh'
          ? createSshSource(settings, socketDir)
          : createLocalSource(settings, createTmux()),
      spawnPty: spawn,
      audit: createRunsAudit(join(userData, 'audit', 'runs.jsonl')),
      env: process.env,
      pid: process.pid,
    },
  })
}
