import type { IpcRenderer } from 'electron'
import {
  LINUX_DESKTOP_CHANNELS,
  type LinuxDesktopApi,
  type LinuxDesktopResult,
} from '../shared/linux-desktop'

export function createLinuxDesktopApi(ipcRenderer: Pick<IpcRenderer, 'invoke'>): LinuxDesktopApi {
  return {
    view: (bot) =>
      ipcRenderer.invoke(LINUX_DESKTOP_CHANNELS.view, bot) as Promise<LinuxDesktopResult>,
    takeover: (bot) =>
      ipcRenderer.invoke(LINUX_DESKTOP_CHANNELS.takeover, bot) as Promise<LinuxDesktopResult>,
    handback: (bot) =>
      ipcRenderer.invoke(LINUX_DESKTOP_CHANNELS.handback, bot) as Promise<LinuxDesktopResult>,
  }
}
