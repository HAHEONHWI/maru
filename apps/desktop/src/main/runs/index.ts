import { app, clipboard, ipcMain, type BrowserWindow } from 'electron'
import { spawn } from 'node-pty'
import { join } from 'node:path'
import { createRunsAudit } from './audit'
import { runsConfigFromEnv } from './discovery'
import { registerRunsIpc } from './ipc'
import { createTmux } from './tmux'

/** Background runs for `window`, wired to the real tmux, pty, and clipboard. */
export function registerRuns(window: BrowserWindow): () => void {
  return registerRunsIpc({
    window,
    deps: {
      ipcMain,
      clipboard,
      config: runsConfigFromEnv(process.env),
      tmux: createTmux(),
      spawnPty: spawn,
      audit: createRunsAudit(join(app.getPath('userData'), 'audit', 'runs.jsonl')),
      env: process.env,
      pid: process.pid,
    },
  })
}
