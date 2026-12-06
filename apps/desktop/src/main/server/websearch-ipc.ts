import type { IpcMain } from 'electron'
import {
  isWebSearchProvider,
  parseWebSearchOrder,
  parseWebSearchSet,
  WEBSEARCH_CHANNELS,
  type WebSearchApi,
  type WebSearchResult,
} from '../../shared/websearch'

type IpcMainLike = Pick<IpcMain, 'handle' | 'removeHandler'>

function invalid(what: string): WebSearchResult<never> {
  return { ok: false, code: 'failed', error: `Invalid ${what}.` }
}

function fromWindow(sender: unknown): boolean {
  try {
    return (sender as { getType?: () => string }).getType?.() === 'window'
  } catch {
    return false
  }
}

export function registerWebSearchIpc({
  ipc,
  service,
}: {
  ipc: IpcMainLike
  service: WebSearchApi
}): () => void {
  ipc.handle(WEBSEARCH_CHANNELS.get, () => service.get())
  ipc.handle(WEBSEARCH_CHANNELS.googleAccounts, () => service.googleAccounts())
  ipc.handle(WEBSEARCH_CHANNELS.set, (event, raw: unknown) => {
    if (!fromWindow(event.sender)) return invalid('sender')
    const input = parseWebSearchSet(raw)
    return input ? service.set(input) : invalid('search provider')
  })
  ipc.handle(WEBSEARCH_CHANNELS.remove, (event, provider: unknown) => {
    if (!fromWindow(event.sender)) return invalid('sender')
    return isWebSearchProvider(provider) ? service.remove(provider) : invalid('search provider')
  })
  ipc.handle(WEBSEARCH_CHANNELS.order, (event, raw: unknown) => {
    if (!fromWindow(event.sender)) return invalid('sender')
    const providers = parseWebSearchOrder(raw)
    return providers ? service.order(providers) : invalid('search order')
  })
  return () => {
    for (const channel of Object.values(WEBSEARCH_CHANNELS)) ipc.removeHandler(channel)
  }
}
