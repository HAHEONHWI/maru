import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import {
  AGENT_APPEARANCE_CHANNELS,
  type AgentAppearanceApi,
  type AgentAppearanceMap,
} from '../shared/agent-appearance'
import { ASSISTANT_CHANNELS, type AssistantApi, type AssistantPush } from '../shared/assistant'
import { APPROVALS_CHANNELS, type ApprovalsSnapshot } from '../shared/approvals'
import { APP_MENU_CHANNELS, parseAppMenuAction, type AppMenuApi } from '../shared/app-menu'
import {
  BROWSER_CHANNELS,
  type BrowserApi,
  type BrowserAppShortcut,
  type BrowserDownloadEvent,
  type BrowserGuestCrashEvent,
  type BrowserHistoryEntry,
  type BrowserOpenUrlEvent,
} from '../shared/browser'
import type { MaruBridge } from '../shared/bridge'
import { WINDOW_MATERIAL_CHANNEL } from '../shared/window-material'
import { CONNECTION_CHANNELS, type ConnectionApi, type ConnectionView } from '../shared/connection'
import {
  LOCAL_FILE_CHANNELS,
  type LocalFileOpenResult,
  type LocalFilesApi,
  type LocalFileThumbnailResult,
} from '../shared/local-files'
import {
  WORKERS_CHANNELS,
  type JobsDismissInput,
  type WorkersApi,
  type WorkersDismissInput,
  type WorkersListInput,
  type WorkersReleaseInput,
  type WorkersSnapshot,
  type WorkersSteerInput,
  type WorkersStopInput,
  type WorkersTakeControlInput,
} from '../shared/jobs'
import {
  MEMORY_CHANNELS,
  type MemoryApi,
  type MemoryDeleteInput,
  type MemoryDeleteTypeInput,
  type MemorySaveInput,
  type MemoryType,
} from '../shared/memory'
import {
  MODEL_ACCOUNTS_CHANNELS,
  type LoginNextInput,
  type LoginStartInput,
  type ModelAccountsApi,
  type ProbeInput,
  type RemoveAccountInput,
  type SetApiKeyInput,
} from '../shared/model-accounts'
import { CLEANUP_CHANNEL, type CleanupApi } from '../shared/cleanup'
import { RUNS_CHANNEL, type RunsApi, type SessionKey } from '../shared/runs'
import { SETUP_CHANNELS, type SetupApi, type SetupInstallInput } from '../shared/setup'
import { UPDATER_CHANNELS, type UpdaterApi, type UpdaterSnapshot } from '../shared/updater'
import {
  PANE_WINDOW_CHANNELS,
  type PaneWindowOpenInput,
  type PaneWindowsApi,
} from '../shared/pane-windows'
import type { PaneNode } from '../shared/workspace-layout'
import {
  WORKSPACE_LAYOUT_CHANNELS,
  type WorkspaceLayoutApi,
  type WorkspaceLayoutDocument,
  type WorkspaceLayoutGetResult,
  type WorkspaceLayoutPatch,
} from '../shared/workspace-layout'

function subscribe<T>(channel: string, key: SessionKey, callback: (value: T) => void): () => void {
  const listener = (_event: IpcRendererEvent, from: unknown, value: T) => {
    if (from === key) callback(value)
  }
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const runs: RunsApi = {
  list: () => ipcRenderer.invoke(RUNS_CHANNEL.list),
  attach: (key, cols, rows) => ipcRenderer.invoke(RUNS_CHANNEL.attach, key, cols, rows),
  detach: (key) => ipcRenderer.send(RUNS_CHANNEL.detach, key),
  input: (key, data) => ipcRenderer.send(RUNS_CHANNEL.input, key, data),
  resize: (key, cols, rows) => ipcRenderer.send(RUNS_CHANNEL.resize, key, cols, rows),
  scroll: (key, lines) => ipcRenderer.send(RUNS_CHANNEL.scroll, key, lines),
  stop: (key) => ipcRenderer.invoke(RUNS_CHANNEL.stop, key),
  setControl: (key, control) => ipcRenderer.invoke(RUNS_CHANNEL.control, key, control),
  settings: () => ipcRenderer.invoke(RUNS_CHANNEL.settings),
  saveSettings: (settings) => ipcRenderer.invoke(RUNS_CHANNEL.saveSettings, settings),
  capabilities: (location) => ipcRenderer.invoke(RUNS_CHANNEL.capabilities, location),
  openTerminal: (input) => ipcRenderer.invoke(RUNS_CHANNEL.openTerminal, input),
  closeTerminal: (key) => ipcRenderer.invoke(RUNS_CHANNEL.closeTerminal, key),
  launch: (input) => ipcRenderer.invoke(RUNS_CHANNEL.launch, input),
  nodeStatus: () => ipcRenderer.invoke(RUNS_CHANNEL.nodeStatus),
  copy: (text) => ipcRenderer.invoke(RUNS_CHANNEL.copy, text),
  readClipboard: () => ipcRenderer.invoke(RUNS_CHANNEL.readClipboard),
  onData: (key, callback) => subscribe(RUNS_CHANNEL.data, key, callback),
  onStatus: (key, callback) => subscribe(RUNS_CHANNEL.status, key, callback),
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
  createAgent: (input) => ipcRenderer.invoke(ASSISTANT_CHANNELS.createAgent, input),
  deleteAgent: (agentId) => ipcRenderer.invoke(ASSISTANT_CHANNELS.deleteAgent, agentId),
  createGroupSession: (input) => ipcRenderer.invoke(ASSISTANT_CHANNELS.createGroupSession, input),
  deleteGroupSession: (sessionKey) =>
    ipcRenderer.invoke(ASSISTANT_CHANNELS.deleteGroupSession, sessionKey),
  setSessionLabel: (sessionKey, label) =>
    ipcRenderer.invoke(ASSISTANT_CHANNELS.setSessionLabel, sessionKey, label),
  agentToAgentPolicy: () => ipcRenderer.invoke(ASSISTANT_CHANNELS.agentToAgentPolicy),
  enableAgentToAgent: () => ipcRenderer.invoke(ASSISTANT_CHANNELS.enableAgentToAgent),
  accountCapabilities: () => ipcRenderer.invoke(ASSISTANT_CHANNELS.accountCapabilities),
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
  listByType: (agentId, type: MemoryType) =>
    ipcRenderer.invoke(MEMORY_CHANNELS.listByType, agentId, type),
  read: (agentId, name) => ipcRenderer.invoke(MEMORY_CHANNELS.read, agentId, name),
  deleteItem: (input: MemoryDeleteInput) => ipcRenderer.invoke(MEMORY_CHANNELS.deleteItem, input),
  deleteType: (input: MemoryDeleteTypeInput) =>
    ipcRenderer.invoke(MEMORY_CHANNELS.deleteType, input),
  migrate: (agentId) => ipcRenderer.invoke(MEMORY_CHANNELS.migrate, agentId),
  assessLoading: (agentId, activeTask) =>
    ipcRenderer.invoke(MEMORY_CHANNELS.assessLoading, agentId, activeTask ?? null),
}

const workers: WorkersApi = {
  list: (input: WorkersListInput) => ipcRenderer.invoke(WORKERS_CHANNELS.list, input),
  watch: (input: WorkersListInput, callback: (snapshot: WorkersSnapshot) => void) => {
    const forward = (_event: IpcRendererEvent, snapshot: WorkersSnapshot) => callback(snapshot)
    ipcRenderer.on(WORKERS_CHANNELS.watchPush, forward)
    void ipcRenderer.invoke(WORKERS_CHANNELS.watch, input)
    return () => {
      ipcRenderer.removeListener(WORKERS_CHANNELS.watchPush, forward)
      ipcRenderer.send(WORKERS_CHANNELS.watchStop)
    }
  },
  dismiss: (input: WorkersDismissInput | JobsDismissInput) =>
    ipcRenderer.invoke(WORKERS_CHANNELS.dismiss, input),
  steer: (input: WorkersSteerInput) => ipcRenderer.invoke(WORKERS_CHANNELS.steer, input),
  stop: (input: WorkersStopInput) => ipcRenderer.invoke(WORKERS_CHANNELS.stop, input),
  takeControl: (input: WorkersTakeControlInput) =>
    ipcRenderer.invoke(WORKERS_CHANNELS.takeControl, input),
  release: (input: WorkersReleaseInput) => ipcRenderer.invoke(WORKERS_CHANNELS.release, input),
}
const jobs = workers

const modelAccounts: ModelAccountsApi = {
  list: (agentId) => ipcRenderer.invoke(MODEL_ACCOUNTS_CHANNELS.list, agentId ?? null),
  setApiKey: (input: SetApiKeyInput) =>
    ipcRenderer.invoke(MODEL_ACCOUNTS_CHANNELS.setApiKey, input),
  probe: (input: ProbeInput) => ipcRenderer.invoke(MODEL_ACCOUNTS_CHANNELS.probe, input),
  remove: (input: RemoveAccountInput) => ipcRenderer.invoke(MODEL_ACCOUNTS_CHANNELS.remove, input),
  loginStart: (input: LoginStartInput) =>
    ipcRenderer.invoke(MODEL_ACCOUNTS_CHANNELS.loginStart, input),
  loginNext: (input: LoginNextInput) =>
    ipcRenderer.invoke(MODEL_ACCOUNTS_CHANNELS.loginNext, input),
  loginCancel: (sessionId) => ipcRenderer.invoke(MODEL_ACCOUNTS_CHANNELS.loginCancel, sessionId),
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

const setup: SetupApi = {
  snapshot: () => ipcRenderer.invoke(SETUP_CHANNELS.snapshot),
  install: (input: SetupInstallInput) => ipcRenderer.invoke(SETUP_CHANNELS.install, input),
  dismiss: () => ipcRenderer.invoke(SETUP_CHANNELS.dismiss),
  copy: (text) => ipcRenderer.invoke(SETUP_CHANNELS.copy, text),
}

const workspaceLayout: WorkspaceLayoutApi = {
  get: (): Promise<WorkspaceLayoutGetResult> => ipcRenderer.invoke(WORKSPACE_LAYOUT_CHANNELS.get),
  set: (patch: WorkspaceLayoutPatch): Promise<WorkspaceLayoutDocument> =>
    ipcRenderer.invoke(WORKSPACE_LAYOUT_CHANNELS.set, patch),
}

const paneWindows: PaneWindowsApi = {
  open: (input: PaneWindowOpenInput) => ipcRenderer.invoke(PANE_WINDOW_CHANNELS.open, input),
  dock: (id: string) => ipcRenderer.invoke(PANE_WINDOW_CHANNELS.dock, id),
  closePane: (id: string) => ipcRenderer.invoke(PANE_WINDOW_CHANNELS.closePane, id),
  onDockRequest: (listener) => {
    const forward = (_event: IpcRendererEvent, pane: PaneNode) => listener(pane)
    ipcRenderer.on(PANE_WINDOW_CHANNELS.dockRequest, forward)
    return () => {
      ipcRenderer.removeListener(PANE_WINDOW_CHANNELS.dockRequest, forward)
    }
  },
  onClosedPane: (listener) => {
    const forward = (_event: IpcRendererEvent, paneId: string) => listener(paneId)
    ipcRenderer.on(PANE_WINDOW_CHANNELS.closedPane, forward)
    return () => {
      ipcRenderer.removeListener(PANE_WINDOW_CHANNELS.closedPane, forward)
    }
  },
}

function listen<T>(channel: string, listener: (value: T) => void): () => void {
  const forward = (_event: IpcRendererEvent, value: T) => listener(value)
  ipcRenderer.on(channel, forward)
  return () => {
    ipcRenderer.removeListener(channel, forward)
  }
}

const browser: BrowserApi = {
  historyList: () => ipcRenderer.invoke(BROWSER_CHANNELS.historyList),
  historyRecord: (url, title) => ipcRenderer.invoke(BROWSER_CHANNELS.historyRecord, url, title),
  historyClear: () => ipcRenderer.invoke(BROWSER_CHANNELS.historyClear),
  onHistoryChange: (listener) =>
    listen<BrowserHistoryEntry[]>(BROWSER_CHANNELS.historyChanged, listener),
  openExternal: (url) => ipcRenderer.invoke(BROWSER_CHANNELS.openExternal, url),
  showInFolder: (path) => ipcRenderer.invoke(BROWSER_CHANNELS.showInFolder, path),
  defaultBrowserName: () => ipcRenderer.invoke(BROWSER_CHANNELS.defaultBrowserName),
  onDownload: (listener) => listen<BrowserDownloadEvent>(BROWSER_CHANNELS.download, listener),
  onOpenUrl: (listener) => listen<BrowserOpenUrlEvent>(BROWSER_CHANNELS.openUrl, listener),
  onGuestCrashed: (listener) =>
    listen<BrowserGuestCrashEvent>(BROWSER_CHANNELS.guestCrashed, listener),
  onAppShortcut: (listener) => listen<BrowserAppShortcut>(BROWSER_CHANNELS.appShortcut, listener),
}

const appMenu: AppMenuApi = {
  onAction: (listener) => {
    const forward = (_event: IpcRendererEvent, raw: unknown) => {
      const action = parseAppMenuAction(raw)
      if (action) listener(action)
    }
    ipcRenderer.on(APP_MENU_CHANNELS.action, forward)
    return () => {
      ipcRenderer.removeListener(APP_MENU_CHANNELS.action, forward)
    }
  },
}

const localFiles: LocalFilesApi = {
  open: (path) =>
    ipcRenderer.invoke(LOCAL_FILE_CHANNELS.open, path) as Promise<LocalFileOpenResult>,
  reveal: (path) => ipcRenderer.invoke(LOCAL_FILE_CHANNELS.reveal, path) as Promise<boolean>,
  thumbnail: (path, maxEdge) =>
    ipcRenderer.invoke(
      LOCAL_FILE_CHANNELS.thumbnail,
      path,
      maxEdge,
    ) as Promise<LocalFileThumbnailResult>,
  pathForFile: (file) => {
    try {
      const path = webUtils.getPathForFile(file)
      return typeof path === 'string' && path.length > 0 ? path : null
    } catch {
      return null
    }
  },
}

const updater: UpdaterApi = {
  get: () => ipcRenderer.invoke(UPDATER_CHANNELS.get),
  settings: () => ipcRenderer.invoke(UPDATER_CHANNELS.settings),
  saveSettings: (settings) => ipcRenderer.invoke(UPDATER_CHANNELS.saveSettings, settings),
  check: () => ipcRenderer.invoke(UPDATER_CHANNELS.check),
  restartToUpdate: () => ipcRenderer.invoke(UPDATER_CHANNELS.restart),
  onChange: (listener) => listen<UpdaterSnapshot>(UPDATER_CHANNELS.changed, listener),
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
  workers,
  jobs,
  modelAccounts,
  agentAppearance,
  cleanup,
  setup,
  workspaceLayout,
  paneWindows,
  browser,
  appMenu,
  localFiles,
  updater,
  setWindowMaterial: (material, theme) =>
    ipcRenderer.invoke(WINDOW_MATERIAL_CHANNEL, material, theme),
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
