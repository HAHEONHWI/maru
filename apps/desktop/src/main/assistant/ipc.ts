import { ipcMain, Notification, type BrowserWindow } from 'electron'
import { ASSISTANT_CHANNELS, type AssistantPush } from '../../shared/assistant'
import type { ConnectionConfig } from '../connection/config'
import type { DeviceRegistry } from '../connection/device'
import { openGatewayBridge } from '../connection/gateway'
import { parseReactInput, parseSendInput } from './parse'
import { createAssistantService, type AssistantService } from './service'
import type { Notice } from './state'

export function startAssistant(
  getWindow: () => BrowserWindow | null,
  connection: ConnectionConfig,
  devices: DeviceRegistry,
): AssistantService {
  const liveWindow = () => {
    const window = getWindow()
    return window && !window.isDestroyed() ? window : null
  }
  const push = (message: AssistantPush) => {
    if (message.type === 'index') connection.setStatus(message.index.connection)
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
    createBridge: () => openGatewayBridge(connection.current(), devices),
    deviceId: devices.deviceId,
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
  ipcMain.handle(ASSISTANT_CHANNELS.setRoutineEnabled, (_event, id: unknown, enabled: unknown) =>
    typeof id === 'string' && typeof enabled === 'boolean'
      ? service.setRoutineEnabled(id, enabled)
      : { ok: false, error: 'Invalid routine toggle' },
  )
  ipcMain.handle(ASSISTANT_CHANNELS.runRoutine, (_event, id: unknown) =>
    typeof id === 'string' ? service.runRoutine(id) : { ok: false, error: 'Invalid routine id' },
  )
  ipcMain.handle(ASSISTANT_CHANNELS.openRoutineSession, (_event, id: unknown) =>
    typeof id === 'string'
      ? service.openRoutineSession(id)
      : { ok: false, error: 'Invalid routine id' },
  )

  ipcMain.handle(ASSISTANT_CHANNELS.react, (_event, raw: unknown) => {
    const input = parseReactInput(raw)
    return input ? service.react(input) : { ok: false, error: 'Invalid reaction' }
  })
  ipcMain.handle(ASSISTANT_CHANNELS.listReactions, (_event, sessionKey: unknown) =>
    typeof sessionKey === 'string' && sessionKey !== '' ? service.listReactions(sessionKey) : {},
  )

  connection.onConfigChange(() => service.reconnect())
  service.start()
  return service
}
