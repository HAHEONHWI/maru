import type { IpcMain } from 'electron'
import { MAC_COMPUTER_CHANNELS } from '../../shared/mac-computer'
import type { MacComputerService } from './mac-computer'

type IpcMainLike = Pick<IpcMain, 'handle' | 'removeHandler'>

export function registerMacComputerIpc(deps: {
  ipc: IpcMainLike
  service: MacComputerService
}): () => void {
  deps.ipc.handle(MAC_COMPUTER_CHANNELS.status, () => deps.service.status())
  deps.ipc.handle(MAC_COMPUTER_CHANNELS.guide, () => deps.service.guide())
  deps.ipc.handle(MAC_COMPUTER_CHANNELS.aside, (_event: unknown, raw: unknown) => {
    if (typeof raw !== 'boolean')
      return { ok: false, asideEnabled: false, error: 'Choose on or off.' }
    return deps.service.setAside(raw)
  })
  return () => {
    deps.ipc.removeHandler(MAC_COMPUTER_CHANNELS.status)
    deps.ipc.removeHandler(MAC_COMPUTER_CHANNELS.guide)
    deps.ipc.removeHandler(MAC_COMPUTER_CHANNELS.aside)
  }
}
