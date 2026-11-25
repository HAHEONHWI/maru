import type { IpcMain } from 'electron'
import { MAC_COMPUTER_CHANNELS, type MacBackend } from '../../shared/mac-computer'
import type { MacComputerService } from './mac-computer'

type IpcMainLike = Pick<IpcMain, 'handle' | 'removeHandler'>

export function registerMacComputerIpc(deps: {
  ipc: IpcMainLike
  service: MacComputerService
}): () => void {
  deps.ipc.handle(MAC_COMPUTER_CHANNELS.status, () => deps.service.status())
  deps.ipc.handle(MAC_COMPUTER_CHANNELS.guide, () => deps.service.guide())
  deps.ipc.handle(MAC_COMPUTER_CHANNELS.backend, (_event: unknown, raw: unknown) => {
    if (!isBackend(raw)) {
      return { ok: false, backend: 'cua-driver', error: 'Choose cua-driver or aside.' }
    }
    return deps.service.setBackend(raw)
  })
  return () => {
    deps.ipc.removeHandler(MAC_COMPUTER_CHANNELS.status)
    deps.ipc.removeHandler(MAC_COMPUTER_CHANNELS.guide)
    deps.ipc.removeHandler(MAC_COMPUTER_CHANNELS.backend)
  }
}

function isBackend(value: unknown): value is MacBackend {
  return value === 'cua-driver' || value === 'aside'
}
