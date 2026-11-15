import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { ASSISTANT_CHANNELS, type AssistantApi, type AssistantPush } from '../shared/assistant'
import type { MaruBridge } from '../shared/bridge'

const assistant: AssistantApi = {
  snapshot: () => ipcRenderer.invoke(ASSISTANT_CHANNELS.snapshot),
  openSession: (sessionKey) => ipcRenderer.invoke(ASSISTANT_CHANNELS.openSession, sessionKey),
  send: (input) => ipcRenderer.invoke(ASSISTANT_CHANNELS.send, input),
  abort: (sessionKey) => ipcRenderer.invoke(ASSISTANT_CHANNELS.abort, sessionKey),
  subscribe: (listener) => {
    const handler = (_event: IpcRendererEvent, push: AssistantPush) => listener(push)
    ipcRenderer.on(ASSISTANT_CHANNELS.push, handler)
    return () => {
      ipcRenderer.removeListener(ASSISTANT_CHANNELS.push, handler)
    }
  },
}

const bridge: MaruBridge = {
  platform: process.platform,
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
  },
  assistant,
}

contextBridge.exposeInMainWorld('maru', bridge)
