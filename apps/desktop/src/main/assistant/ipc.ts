import { createNodeBridge } from '@chaeyn/maru-openclaw-bridge'
import { ipcMain, Notification, type BrowserWindow } from 'electron'
import { ASSISTANT_CHANNELS, type AssistantPush } from '../../shared/assistant'
import { gatewayConfig, readOpenclawConfig } from './config'
import { parseSendInput } from './parse'
import { createAssistantService, type AssistantService } from './service'
import type { Notice } from './state'

export function startAssistant(getWindow: () => BrowserWindow | null): AssistantService {
  const liveWindow = () => {
    const window = getWindow()
    return window && !window.isDestroyed() ? window : null
  }
  const push = (message: AssistantPush) => {
    liveWindow()?.webContents.send(ASSISTANT_CHANNELS.push, message)
  }
  // Electron drops click handlers of notifications that were garbage collected.
  const shown = new Set<Notification>()
  const show = (notice: Notice) => {
    if (!Notification.isSupported()) return
    const notification = new Notification({ title: notice.title, body: notice.body })
    shown.add(notification)
    notification.on('close', () => shown.delete(notification))
    notification.on('click', () => {
      shown.delete(notification)
      const window = liveWindow()
      if (!window) return
      if (window.isMinimized()) window.restore()
      window.show()
      window.focus()
      push({ type: 'open-session', sessionKey: notice.sessionKey })
    })
    notification.show()
  }

  const service = createAssistantService({
    createBridge: () => createNodeBridge(gatewayConfig(process.env, readOpenclawConfig)),
    clock: {
      now: Date.now,
      setTimeout: (callback, ms) => {
        const timer = setTimeout(callback, ms)
        return () => clearTimeout(timer)
      },
    },
    notifier: { show },
    isFocused: () => liveWindow()?.isFocused() ?? false,
    emit: push,
  })

  ipcMain.handle(ASSISTANT_CHANNELS.snapshot, () => service.snapshot())
  ipcMain.handle(ASSISTANT_CHANNELS.openSession, (_event, sessionKey: unknown) =>
    service.openSession(typeof sessionKey === 'string' && sessionKey !== '' ? sessionKey : null),
  )
  ipcMain.handle(ASSISTANT_CHANNELS.readSession, (_event, sessionKey: unknown) =>
    typeof sessionKey === 'string' && sessionKey !== '' ? service.readSession(sessionKey) : [],
  )
  ipcMain.handle(ASSISTANT_CHANNELS.send, (_event, raw: unknown) => {
    const input = parseSendInput(raw)
    return input ? service.send(input) : { ok: false, error: 'Invalid message' }
  })
  ipcMain.handle(ASSISTANT_CHANNELS.abort, async (_event, sessionKey: unknown) => {
    if (typeof sessionKey === 'string') await service.abort(sessionKey)
  })

  service.start()
  return service
}
