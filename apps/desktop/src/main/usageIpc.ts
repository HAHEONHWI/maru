import type { IpcMain } from 'electron'
import type { Result } from '@chaeyn/maru-protocol'
import { USAGE_CHANNEL, type UsageListResult } from '../shared/usage'

type IpcMainLike = Pick<IpcMain, 'handle' | 'removeHandler'>

export type UsageIpcDeps = {
  ipc: IpcMainLike
  getWindow: () => { isDestroyed(): boolean; webContents: unknown } | null
  call: (refresh: boolean) => Promise<Result<'usage.list'>>
}

function fromAppWindow(getWindow: UsageIpcDeps['getWindow'], sender: unknown): boolean {
  const window = getWindow()
  if (window && !window.isDestroyed() && sender === window.webContents) return true
  try {
    return (sender as { getType?: () => string }).getType?.() === 'window'
  } catch {
    return false
  }
}

export function registerUsageIpc(deps: UsageIpcDeps): () => void {
  deps.ipc.handle(USAGE_CHANNEL, async (event, raw: unknown): Promise<UsageListResult> => {
    if (!fromAppWindow(deps.getWindow, event.sender)) return { ok: false }
    try {
      const list = await deps.call(raw === true)
      return { ok: true, list }
    } catch {
      return { ok: false }
    }
  })
  return () => deps.ipc.removeHandler(USAGE_CHANNEL)
}
