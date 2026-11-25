import type { IpcRenderer } from 'electron'
import {
  MAC_COMPUTER_CHANNELS,
  type MacComputerApi,
  type MacComputerAside,
  type MacComputerGuide,
  type MacComputerStatus,
} from '../shared/mac-computer'

export function createMacComputerApi(ipcRenderer: Pick<IpcRenderer, 'invoke'>): MacComputerApi {
  return {
    status: () => ipcRenderer.invoke(MAC_COMPUTER_CHANNELS.status) as Promise<MacComputerStatus>,
    guide: () => ipcRenderer.invoke(MAC_COMPUTER_CHANNELS.guide) as Promise<MacComputerGuide>,
    setAside: (enabled) =>
      ipcRenderer.invoke(MAC_COMPUTER_CHANNELS.aside, enabled) as Promise<MacComputerAside>,
  }
}
