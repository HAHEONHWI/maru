import type { BrowserWindow, IpcMain, IpcMainInvokeEvent } from 'electron'
import {
  CLEANUP_CHANNEL,
  parseCleanupSettings,
  type CleanupApplyResult,
  type CleanupPlan,
  type CleanupSettings,
} from '../../shared/cleanup'
import type { RunsSettingsStore } from '../runs/settings'
import { expandHome } from '../runs/source'
import { createTmux } from '../runs/tmux'
import { applyCleanup } from './apply'
import { scanCleanup } from './scan'
import type { CleanupSettingsStore } from './settings'

export interface CleanupIpcDeps {
  readonly ipcMain: Pick<IpcMain, 'handle' | 'removeHandler'>
  readonly cleanupSettings: CleanupSettingsStore
  readonly runsSettings: RunsSettingsStore
  readonly userData: string
}

let lastPlan: CleanupPlan | null = null

export function registerCleanupIpc({
  window,
  deps,
}: {
  window: Pick<BrowserWindow, 'webContents'>
  deps: CleanupIpcDeps
}): () => void {
  const { ipcMain } = deps
  const contents = window.webContents
  const trusted = (event: IpcMainInvokeEvent) =>
    event.sender === contents && event.senderFrame === contents.mainFrame

  const handled: string[] = []
  function handle(channel: string, fn: (...args: unknown[]) => unknown): void {
    ipcMain.handle(channel, (event, ...args: unknown[]) => {
      if (!trusted(event)) throw new Error('Untrusted sender')
      return fn(...args)
    })
    handled.push(channel)
  }

  handle(CLEANUP_CHANNEL.settings, () => deps.cleanupSettings.load())

  handle(CLEANUP_CHANNEL.saveSettings, async (raw): Promise<CleanupSettings> => {
    const parsed = parseCleanupSettings(raw)
    if (typeof parsed === 'string') throw new Error(parsed)
    return deps.cleanupSettings.save(parsed)
  })

  handle(CLEANUP_CHANNEL.scan, async (): Promise<CleanupPlan> => {
    const [cleanup, runs] = await Promise.all([
      deps.cleanupSettings.load(),
      deps.runsSettings.load(),
    ])
    const runsRoot = expandHome(runs.settings.root)
    const tmux = createTmux()
    const plan = await scanCleanup({
      runsRoot,
      worktreeRoots: cleanup.worktreeRoots.map((root) => expandHome(root)),
      settings: cleanup,
      tmuxSession: runs.settings.session,
      listTmuxWindows: async (session) => {
        const listed = await tmux(['list-windows', '-t', `=${session}`, '-F', '#{window_name}'])
        return listed.ok ? listed.stdout.split('\n').filter(Boolean) : []
      },
    })
    lastPlan = plan
    return plan
  })

  handle(CLEANUP_CHANNEL.apply, async (rawToken, rawIds): Promise<CleanupApplyResult> => {
    if (!lastPlan) return { ok: false, reason: 'Run a dry-run scan before confirming.' }
    if (typeof rawToken !== 'number') return { ok: false, reason: 'Invalid confirm token.' }
    if (!Array.isArray(rawIds) || !rawIds.every((id) => typeof id === 'string')) {
      return { ok: false, reason: 'Invalid selection.' }
    }
    const runs = await deps.runsSettings.load()
    const tmux = createTmux()
    const result = await applyCleanup(lastPlan, rawToken, rawIds, {
      tmuxSession: runs.settings.session,
      killTmuxWindow: async (session, windowName) => {
        const killed = await tmux(['kill-window', '-t', `=${session}:=${windowName}`])
        return killed.ok
      },
    })
    if (result.ok) lastPlan = null
    return result
  })

  let disposed = false
  return () => {
    if (disposed) return
    disposed = true
    lastPlan = null
    for (const channel of handled) ipcMain.removeHandler(channel)
  }
}

/** Starts optional auto-clean on an interval. Never deletes refused items. */
export function startCleanupScheduler(deps: {
  readonly cleanupSettings: CleanupSettingsStore
  readonly runsSettings: RunsSettingsStore
  readonly onRan?: (plan: CleanupPlan, result: CleanupApplyResult | null) => void
}): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null
  let stopped = false

  const tick = async () => {
    if (stopped) return
    const settings = await deps.cleanupSettings.load()
    if (!settings.autoEnabled) {
      timer = setTimeout(() => void tick(), 60 * 60 * 1000)
      return
    }
    const runs = await deps.runsSettings.load()
    const plan = await scanCleanup({
      runsRoot: expandHome(runs.settings.root),
      worktreeRoots: settings.worktreeRoots.map((root) => expandHome(root)),
      settings,
      tmuxSession: runs.settings.session,
    })
    let result: CleanupApplyResult | null = null
    if (plan.reclaimableBytes >= settings.autoMinBytes) {
      const ids = plan.items.filter((item) => item.refuse === null).map((item) => item.id)
      result = await applyCleanup(plan, plan.scannedAt, ids, {
        tmuxSession: runs.settings.session,
      })
    }
    deps.onRan?.(plan, result)
    timer = setTimeout(() => void tick(), settings.autoIntervalHours * 60 * 60 * 1000)
  }

  timer = setTimeout(() => void tick(), 5 * 60 * 1000)
  return () => {
    stopped = true
    if (timer) clearTimeout(timer)
  }
}
