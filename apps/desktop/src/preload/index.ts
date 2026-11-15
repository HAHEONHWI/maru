import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { APPROVALS_CHANNELS, type ApprovalsSnapshot } from '../shared/approvals'
import type { MaruBridge } from '../shared/bridge'
import { RUNS_CHANNEL, type RunId, type RunsApi } from '../shared/runs'

function subscribe<T>(channel: string, id: RunId, callback: (value: T) => void): () => void {
  const listener = (_event: IpcRendererEvent, runId: unknown, value: T) => {
    if (runId === id) callback(value)
  }
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const runs: RunsApi = {
  list: () => ipcRenderer.invoke(RUNS_CHANNEL.list),
  attach: (id, cols, rows) => ipcRenderer.invoke(RUNS_CHANNEL.attach, id, cols, rows),
  detach: (id) => ipcRenderer.send(RUNS_CHANNEL.detach, id),
  input: (id, data) => ipcRenderer.send(RUNS_CHANNEL.input, id, data),
  resize: (id, cols, rows) => ipcRenderer.send(RUNS_CHANNEL.resize, id, cols, rows),
  scroll: (id, lines) => ipcRenderer.send(RUNS_CHANNEL.scroll, id, lines),
  stop: (id) => ipcRenderer.invoke(RUNS_CHANNEL.stop, id),
  copy: (text) => ipcRenderer.invoke(RUNS_CHANNEL.copy, text),
  readClipboard: () => ipcRenderer.invoke(RUNS_CHANNEL.readClipboard),
  onData: (id, callback) => subscribe(RUNS_CHANNEL.data, id, callback),
  onStatus: (id, callback) => subscribe(RUNS_CHANNEL.status, id, callback),
}

const bridge: MaruBridge = {
  platform: process.platform,
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
  },
  runs,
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
