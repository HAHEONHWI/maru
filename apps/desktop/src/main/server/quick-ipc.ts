import type { BrowserWindow, IpcMain } from 'electron'
import { nonEmptyId, QUICK_CHANNELS, type QuickApi, type QuickResult } from '../../shared/quick'
import { broadcastToWindows } from '../broadcast'

type IpcMainLike = Pick<IpcMain, 'handle' | 'removeHandler'>

function invalid(what: string): QuickResult<never> {
  return { ok: false, code: 'failed', error: `Invalid ${what}.` }
}

function fromWindow(sender: unknown, getWindow: () => BrowserWindow | null): boolean {
  const main = getWindow()
  if (main !== null && !main.isDestroyed() && sender === main.webContents) return true
  try {
    return (sender as { getType?: () => string }).getType?.() === 'window'
  } catch {
    return false
  }
}

export function registerQuickIpc({
  ipc,
  service,
  getWindow,
}: {
  ipc: IpcMainLike
  service: QuickApi
  getWindow: () => BrowserWindow | null
}): () => void {
  const offEvent = service.subscribe((event) => {
    const main = getWindow()
    broadcastToWindows(
      QUICK_CHANNELS.event,
      [event],
      main && !main.isDestroyed() ? main.webContents : null,
    )
  })

  ipc.handle(QUICK_CHANNELS.open, (event, rawBot: unknown) => {
    if (!fromWindow(event.sender, getWindow)) return invalid('sender')
    const bot = nonEmptyId(rawBot)
    return bot ? service.open(bot) : invalid('bot')
  })

  ipc.handle(QUICK_CHANNELS.send, (event, rawConversation: unknown, rawText: unknown) => {
    if (!fromWindow(event.sender, getWindow)) return invalid('sender')
    const conversation = nonEmptyId(rawConversation)
    const text = typeof rawText === 'string' && rawText.trim().length > 0 ? rawText : null
    return conversation && text ? service.send(conversation, text) : invalid('quick chat message')
  })

  ipc.handle(QUICK_CHANNELS.stop, (event, rawConversation: unknown) => {
    if (!fromWindow(event.sender, getWindow)) return invalid('sender')
    const conversation = nonEmptyId(rawConversation)
    return conversation ? service.stop(conversation) : invalid('conversation')
  })

  ipc.handle(QUICK_CHANNELS.retry, (event, rawConversation: unknown, rawTurn: unknown) => {
    if (!fromWindow(event.sender, getWindow)) return invalid('sender')
    const conversation = nonEmptyId(rawConversation)
    const turn = nonEmptyId(rawTurn)
    return conversation && turn ? service.retry(conversation, turn) : invalid('retry')
  })

  ipc.handle(QUICK_CHANNELS.clear, (event, rawBot: unknown) => {
    if (!fromWindow(event.sender, getWindow)) return invalid('sender')
    const bot = nonEmptyId(rawBot)
    return bot ? service.clear(bot) : invalid('bot')
  })

  ipc.handle(
    QUICK_CHANNELS.continueInMain,
    (event, rawConversation: unknown, rawMessage: unknown, rawId: unknown) => {
      if (!fromWindow(event.sender, getWindow)) return invalid('sender')
      const conversation = nonEmptyId(rawConversation)
      const message = nonEmptyId(rawMessage)
      const id = nonEmptyId(rawId)
      return conversation && message && id
        ? service.continueInMain(conversation, message, id)
        : invalid('continue request')
    },
  )

  return () => {
    offEvent()
    for (const channel of [
      QUICK_CHANNELS.open,
      QUICK_CHANNELS.send,
      QUICK_CHANNELS.stop,
      QUICK_CHANNELS.retry,
      QUICK_CHANNELS.clear,
      QUICK_CHANNELS.continueInMain,
    ]) {
      ipc.removeHandler(channel)
    }
  }
}
