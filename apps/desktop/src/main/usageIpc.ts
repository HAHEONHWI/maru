import type { IpcMain } from 'electron'
import type { Result } from '@chaeyn/maru-protocol'
import { USAGE_CHANNEL, type UsageListResult } from '../shared/usage'

type IpcMainLike = Pick<IpcMain, 'handle' | 'removeHandler'>

export type UsageIpcDeps = {
  ipc: IpcMainLike
  getWindow: () => { isDestroyed(): boolean; webContents: unknown } | null
  call: (refresh: boolean) => Promise<Result<'usage.list'>>
}

const REASON_MAX = 200

/** A failed `usage.list`, as a short phrase with no file path. */
export function usageReason(error: unknown): string {
  const message = error instanceof Error ? error.message : ''
  const cleaned = message
    .replace(/(?:^|\s)(?:[A-Za-z]:)?[/\\][^\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (cleaned.length === 0) return "Couldn't read usage"
  return cleaned.length <= REASON_MAX ? cleaned : `${cleaned.slice(0, REASON_MAX - 1)}…`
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
    if (!fromAppWindow(deps.getWindow, event.sender)) {
      return { ok: false, reason: 'Usage is not available' }
    }
    try {
      const list = await deps.call(raw === true)
      return { ok: true, list }
    } catch (error) {
      return { ok: false, reason: usageReason(error) }
    }
  })
  return () => deps.ipc.removeHandler(USAGE_CHANNEL)
}
