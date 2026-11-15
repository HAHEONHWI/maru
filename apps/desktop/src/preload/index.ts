import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { APPROVALS_CHANNELS, type ApprovalsSnapshot } from '../shared/approvals'
import type { MaruBridge } from '../shared/bridge'

const bridge: MaruBridge = {
  platform: process.platform,
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
  },
  approvals: {
    snapshot: () => ipcRenderer.invoke(APPROVALS_CHANNELS.snapshot),
    onChange: (listener) => {
      const forward = (_event: IpcRendererEvent, snapshot: ApprovalsSnapshot) => listener(snapshot)
      ipcRenderer.on(APPROVALS_CHANNELS.changed, forward)
      return () => {
        ipcRenderer.removeListener(APPROVALS_CHANNELS.changed, forward)
      }
    },
    resolve: (id, decision) => ipcRenderer.invoke(APPROVALS_CHANNELS.resolve, id, decision),
  },
}

contextBridge.exposeInMainWorld('maru', bridge)
