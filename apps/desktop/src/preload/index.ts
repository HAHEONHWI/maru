import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import {
  AGENT_APPEARANCE_CHANNELS,
  type AgentAppearanceApi,
  type AgentAppearanceMap,
} from '../shared/agent-appearance'
import { ASSISTANT_CHANNELS, type AssistantApi, type AssistantPush } from '../shared/assistant'
import { APPROVALS_CHANNELS, type ApprovalsSnapshot } from '../shared/approvals'
import type { MaruBridge } from '../shared/bridge'
import { CONNECTION_CHANNELS, type ConnectionApi, type ConnectionView } from '../shared/connection'
import { MEMORY_CHANNELS, type MemoryApi, type MemorySaveInput } from '../shared/memory'
import { CLEANUP_CHANNEL, type CleanupApi } from '../shared/cleanup'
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
  setControl: (id, control) => ipcRenderer.invoke(RUNS_CHANNEL.control, id, control),
  settings: () => ipcRenderer.invoke(RUNS_CHANNEL.settings),
  saveSettings: (settings) => ipcRenderer.invoke(RUNS_CHANNEL.saveSettings, settings),
  copy: (text) => ipcRenderer.invoke(RUNS_CHANNEL.copy, text),
  readClipboard: () => ipcRenderer.invoke(RUNS_CHANNEL.readClipboard),
  onData: (id, callback) => subscribe(RUNS_CHANNEL.data, id, callback),
  onStatus: (id, callback) => subscribe(RUNS_CHANNEL.status, id, callback),
  onChanged: (callback) => {
    const listener = () => callback()
    ipcRenderer.on(RUNS_CHANNEL.changed, listener)
    return () => ipcRenderer.removeListener(RUNS_CHANNEL.changed, listener)
  },
}

const assistant: AssistantApi = {
  snapshot: () => ipcRenderer.invoke(ASSISTANT_CHANNELS.snapshot),
  openSession: (sessionKey) => ipcRenderer.invoke(ASSISTANT_CHANNELS.openSession, sessionKey),
  readSession: (sessionKey) => ipcRenderer.invoke(ASSISTANT_CHANNELS.readSession, sessionKey),
  send: (input) => ipcRenderer.invoke(ASSISTANT_CHANNELS.send, input),
  abort: (sessionKey) => ipcRenderer.invoke(ASSISTANT_CHANNELS.abort, sessionKey),
  controls: (target) => ipcRenderer.invoke(ASSISTANT_CHANNELS.controls, target),
  patchSession: (sessionKey, patch) =>
    ipcRenderer.invoke(ASSISTANT_CHANNELS.patchSession, sessionKey, patch),
  react: (input) => ipcRenderer.invoke(ASSISTANT_CHANNELS.react, input),
  listReactions: (sessionKey) => ipcRenderer.invoke(ASSISTANT_CHANNELS.listReactions, sessionKey),
  setRoutineEnabled: (id, enabled) =>
    ipcRenderer.invoke(ASSISTANT_CHANNELS.setRoutineEnabled, id, enabled),
  updateRoutineSchedule: (id, schedule) =>
    ipcRenderer.invoke(ASSISTANT_CHANNELS.updateRoutineSchedule, id, schedule),
  runRoutine: (id) => ipcRenderer.invoke(ASSISTANT_CHANNELS.runRoutine, id),
  openRoutineSession: (id) => ipcRenderer.invoke(ASSISTANT_CHANNELS.openRoutineSession, id),
  requestScopeUpgrade: () => ipcRenderer.invoke(ASSISTANT_CHANNELS.requestScopeUpgrade),
  subscribe: (listener) => {
    const handler = (_event: IpcRendererEvent, push: AssistantPush) => listener(push)
    ipcRenderer.on(ASSISTANT_CHANNELS.push, handler)
    return () => {
      ipcRenderer.removeListener(ASSISTANT_CHANNELS.push, handler)
    }
  },
}

const connection: ConnectionApi = {
  get: () => ipcRenderer.invoke(CONNECTION_CHANNELS.get),
  save: (draft) => ipcRenderer.invoke(CONNECTION_CHANNELS.save, draft),
  test: (draft) => ipcRenderer.invoke(CONNECTION_CHANNELS.test, draft),
  copyDiagnostics: () => ipcRenderer.invoke(CONNECTION_CHANNELS.copyDiagnostics),
  openLogs: () => ipcRenderer.invoke(CONNECTION_CHANNELS.openLogs),
  onChange: (listener) => {
    const forward = (_event: IpcRendererEvent, view: ConnectionView) => listener(view)
    ipcRenderer.on(CONNECTION_CHANNELS.changed, forward)
    return () => {
      ipcRenderer.removeListener(CONNECTION_CHANNELS.changed, forward)
    }
  },
}

const memory: MemoryApi = {
  load: (agentId) => ipcRenderer.invoke(MEMORY_CHANNELS.load, agentId),
  save: (input: MemorySaveInput) => ipcRenderer.invoke(MEMORY_CHANNELS.save, input),
}

const agentAppearance: AgentAppearanceApi = {
  get: () => ipcRenderer.invoke(AGENT_APPEARANCE_CHANNELS.get),
  set: (agentId, override) => ipcRenderer.invoke(AGENT_APPEARANCE_CHANNELS.set, agentId, override),
  onChange: (listener) => {
    const forward = (_event: IpcRendererEvent, map: AgentAppearanceMap) => listener(map)
    ipcRenderer.on(AGENT_APPEARANCE_CHANNELS.changed, forward)
    return () => {
      ipcRenderer.removeListener(AGENT_APPEARANCE_CHANNELS.changed, forward)
    }
  },
}

const cleanup: CleanupApi = {
  settings: () => ipcRenderer.invoke(CLEANUP_CHANNEL.settings),
  saveSettings: (settings) => ipcRenderer.invoke(CLEANUP_CHANNEL.saveSettings, settings),
  scan: () => ipcRenderer.invoke(CLEANUP_CHANNEL.scan),
  apply: (confirmToken, ids) => ipcRenderer.invoke(CLEANUP_CHANNEL.apply, confirmToken, ids),
}

const bridge: MaruBridge = {
  platform: process.platform,
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
  },
  runs,
  assistant,
  connection,
  memory,
  agentAppearance,
  cleanup,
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
