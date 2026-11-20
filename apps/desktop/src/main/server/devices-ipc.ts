import type { BrowserWindow, IpcMain } from 'electron'
import {
  parseDeviceAdd,
  parseDeviceId,
  parseDeviceRename,
  SERVER_DEVICES_CHANNELS,
  type ServerDeviceResult,
  type ServerDevicesSnapshot,
} from '../../shared/server-devices'
import { broadcastToWindows } from '../broadcast'
import type { ServerDevicesService } from './devices'

type IpcMainLike = Pick<IpcMain, 'handle' | 'removeHandler'>

export type ServerDevicesIpcDeps = {
  ipc: IpcMainLike
  service: ServerDevicesService
  getWindow: () => BrowserWindow | null
}

function refused(error: string): ServerDeviceResult {
  return { ok: false, error, problem: null }
}

export function registerServerDevicesIpc({
  ipc,
  service,
  getWindow,
}: ServerDevicesIpcDeps): () => void {
  const fromWindow = (sender: unknown) => {
    const window = getWindow()
    if (window !== null && !window.isDestroyed() && sender === window.webContents) return true
    const contents = sender as { getType?: () => string }
    try {
      return contents.getType?.() === 'window'
    } catch {
      return false
    }
  }

  const offChange = service.onChange((snapshot) => {
    const main = getWindow()
    broadcastToWindows(
      SERVER_DEVICES_CHANNELS.changed,
      [snapshot],
      main && !main.isDestroyed() ? main.webContents : null,
    )
  })

  ipc.handle(SERVER_DEVICES_CHANNELS.snapshot, (): ServerDevicesSnapshot => service.snapshot())
  ipc.handle(
    SERVER_DEVICES_CHANNELS.add,
    async (event, raw: unknown): Promise<ServerDeviceResult> => {
      if (!fromWindow(event.sender)) return refused('Unknown sender.')
      const input = parseDeviceAdd(raw)
      return input ? service.add(input) : refused('Enter an ssh host or a Host alias.')
    },
  )
  ipc.handle(
    SERVER_DEVICES_CHANNELS.rename,
    async (event, raw: unknown): Promise<ServerDeviceResult> => {
      if (!fromWindow(event.sender)) return refused('Unknown sender.')
      const input = parseDeviceRename(raw)
      return input ? service.rename(input) : refused('Enter a name.')
    },
  )
  ipc.handle(
    SERVER_DEVICES_CHANNELS.revoke,
    async (event, raw: unknown): Promise<ServerDeviceResult> => {
      if (!fromWindow(event.sender)) return refused('Unknown sender.')
      const id = parseDeviceId(raw)
      return id ? service.revoke(id) : refused('Unknown device.')
    },
  )

  return () => {
    offChange()
    for (const channel of [
      SERVER_DEVICES_CHANNELS.snapshot,
      SERVER_DEVICES_CHANNELS.add,
      SERVER_DEVICES_CHANNELS.rename,
      SERVER_DEVICES_CHANNELS.revoke,
    ]) {
      ipc.removeHandler(channel)
    }
  }
}
