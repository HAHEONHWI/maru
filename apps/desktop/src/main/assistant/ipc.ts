import { ipcMain, Notification, type BrowserWindow } from 'electron'
import { broadcastToWindows } from '../broadcast'
import { ASSISTANT_CHANNELS, type AssistantPush } from '../../shared/assistant'
import { WORKERS_CHANNELS, type WorkersListInput } from '../../shared/jobs'
import {
  MEMORY_CHANNELS,
  type MemoryDeleteInput,
  type MemoryDeleteTypeInput,
  type MemorySaveInput,
  type MemoryType,
} from '../../shared/memory'
import { dismissWorkerLocally } from './jobs'
import { MODEL_ACCOUNTS_CHANNELS } from '../../shared/model-accounts'
import type { ConnectionConfig } from '../connection/config'
import type { DeviceRegistry } from '../connection/device'
import { loadApprovedOperatorScopes, openGatewayBridge } from '../connection/gateway'
import { parseControlsTarget, parseSettingsPatch } from './controls'
import {
  parseLoginNextInput,
  parseLoginStartInput,
  parseProbeInput,
  parseRemoveInput,
  parseSetApiKeyInput,
} from './model-accounts'
import { parseReactInput, parseSendInput } from './parse'
import { createAssistantService, type AssistantService } from './service'
import type { Notice } from './state'

const MEMORY_TYPES = new Set<MemoryType>([
  'profile',
  'facts',
  'episodic',
  'site',
  'work',
  'artifacts-code',
  'artifacts-logs',
  'artifacts-cache',
  'history',
  'shared',
])

function isMemoryType(value: unknown): value is MemoryType {
  return typeof value === 'string' && MEMORY_TYPES.has(value as MemoryType)
}

function parseMemorySave(raw: unknown): MemorySaveInput | null {
  if (typeof raw !== 'object' || raw === null) return null
  const value = raw as Record<string, unknown>
  if (typeof value.agentId !== 'string' || value.agentId === '') return null
  if (typeof value.name !== 'string' || value.name === '') return null
  if (typeof value.content !== 'string') return null
  if (value.expectedHash !== null && typeof value.expectedHash !== 'string') return null
  return {
    agentId: value.agentId,
    name: value.name,
    content: value.content,
    expectedHash: value.expectedHash,
  }
}

function parseMemoryDeleteItem(raw: unknown): MemoryDeleteInput | null {
  if (typeof raw !== 'object' || raw === null) return null
  const value = raw as Record<string, unknown>
  if (typeof value.agentId !== 'string' || value.agentId === '') return null
  if (typeof value.name !== 'string' || value.name === '') return null
  if (value.expectedHash !== null && typeof value.expectedHash !== 'string') return null
  return {
    agentId: value.agentId,
    name: value.name,
    expectedHash: value.expectedHash,
    mode: 'clear',
  }
}

function parseMemoryDeleteType(raw: unknown): MemoryDeleteTypeInput | null {
  if (typeof raw !== 'object' || raw === null) return null
  const value = raw as Record<string, unknown>
  if (typeof value.agentId !== 'string' || value.agentId === '') return null
  if (!isMemoryType(value.type)) return null
  return { agentId: value.agentId, type: value.type }
}

export function startAssistant(
  getWindow: () => BrowserWindow | null,
  connection: ConnectionConfig,
  devices: DeviceRegistry,
): AssistantService {
  const liveWindow = () => {
    const window = getWindow()
    return window && !window.isDestroyed() ? window : null
  }
  const push = (message: AssistantPush) => {
    if (message.type === 'index') connection.setStatus(message.index.connection)
    const main = liveWindow()
    broadcastToWindows(ASSISTANT_CHANNELS.push, [message], main ? main.webContents : null)
  }
  // Electron drops click handlers of notifications that were garbage collected.
  const shown = new Set<Notification>()
  const show = (notice: Notice) => {
    if (!Notification.isSupported()) return
    const notification = new Notification({ title: notice.title, body: notice.body })
    shown.add(notification)
    notification.on('close', () => shown.delete(notification))
    notification.on('click', () => {
      shown.delete(notification)
      const window = liveWindow()
      if (!window) return
      if (window.isMinimized()) window.restore()
      window.show()
      window.focus()
      push({ type: 'open-session', sessionKey: notice.sessionKey })
    })
    notification.show()
  }

  const service = createAssistantService({
    createBridge: (opts) => openGatewayBridge(connection.current(), devices, opts),
    approvedScopes: () => loadApprovedOperatorScopes(devices, connection.current().url),
    deviceId: devices.deviceId,
    clock: {
      now: Date.now,
      setTimeout: (callback, ms) => {
        const timer = setTimeout(callback, ms)
        return () => clearTimeout(timer)
      },
    },
    notifier: { show },
    isFocused: () => liveWindow()?.isFocused() ?? false,
    emit: push,
  })

  ipcMain.handle(ASSISTANT_CHANNELS.snapshot, () => service.snapshot())
  ipcMain.handle(ASSISTANT_CHANNELS.openSession, (_event, sessionKey: unknown) =>
    service.openSession(typeof sessionKey === 'string' && sessionKey !== '' ? sessionKey : null),
  )
  ipcMain.handle(ASSISTANT_CHANNELS.readSession, (_event, sessionKey: unknown) =>
    typeof sessionKey === 'string' && sessionKey !== '' ? service.readSession(sessionKey) : [],
  )
  ipcMain.handle(ASSISTANT_CHANNELS.send, (_event, raw: unknown) => {
    const input = parseSendInput(raw)
    return input ? service.send(input) : { ok: false, error: 'Invalid message' }
  })
  ipcMain.handle(ASSISTANT_CHANNELS.abort, async (_event, sessionKey: unknown) => {
    if (typeof sessionKey === 'string') await service.abort(sessionKey)
  })
  ipcMain.handle(MEMORY_CHANNELS.load, (_event, agentId: unknown) =>
    typeof agentId === 'string' && agentId !== ''
      ? service.loadMemory(agentId)
      : { error: 'Select an agent to view memory.' },
  )
  ipcMain.handle(MEMORY_CHANNELS.save, (_event, raw: unknown) => {
    const input = parseMemorySave(raw)
    return input
      ? service.saveMemory(input)
      : { ok: false, code: 'error', reason: 'Invalid memory save request' }
  })

  function parseWorkersList(raw: unknown): WorkersListInput | null {
    if (typeof raw !== 'object' || raw === null) return null
    const value = raw as Record<string, unknown>
    if (typeof value.agentId !== 'string' || value.agentId === '') return null
    if (value.sessionKey !== undefined && typeof value.sessionKey !== 'string') return null
    return {
      agentId: value.agentId,
      ...(typeof value.sessionKey === 'string' && value.sessionKey !== ''
        ? { sessionKey: value.sessionKey }
        : {}),
    }
  }

  const workerWatches = new Map<number, { stop: () => void }>()

  ipcMain.handle(WORKERS_CHANNELS.list, (_event, raw: unknown) => {
    const input = parseWorkersList(raw)
    return input
      ? service.loadWorkers(input)
      : {
          agentId: '',
          sessionKey: null,
          workers: [],
          jobs: [],
          gaps: [],
          fetchedAt: Date.now(),
          error: 'Select an agent to view workers.',
        }
  })

  ipcMain.handle(WORKERS_CHANNELS.watch, (event, raw: unknown) => {
    const input = parseWorkersList(raw)
    if (!input) return { ok: false as const, error: 'Invalid workers watch request' }
    const webContents = event.sender
    workerWatches.get(webContents.id)?.stop()
    const push = () => {
      void service.loadWorkers(input).then((snapshot) => {
        if (webContents.isDestroyed()) return
        webContents.send(WORKERS_CHANNELS.watchPush, snapshot)
      })
    }
    push()
    const timer = setInterval(push, 3000)
    const stop = () => {
      clearInterval(timer)
      workerWatches.delete(webContents.id)
    }
    workerWatches.set(webContents.id, { stop })
    webContents.once('destroyed', stop)
    return { ok: true as const }
  })

  ipcMain.on(WORKERS_CHANNELS.watchStop, (event) => {
    const entry = workerWatches.get(event.sender.id)
    entry?.stop()
  })

  ipcMain.handle(WORKERS_CHANNELS.dismiss, (_event, raw: unknown) => {
    if (typeof raw !== 'object' || raw === null)
      return { ok: false as const, error: 'Invalid dismiss' }
    const value = raw as Record<string, unknown>
    if (typeof value.agentId !== 'string' || value.agentId === '') {
      return { ok: false as const, error: 'Invalid dismiss' }
    }
    const workerId =
      typeof value.workerId === 'string' && value.workerId !== ''
        ? value.workerId
        : typeof value.jobId === 'string' && value.jobId !== ''
          ? value.jobId
          : ''
    if (!workerId) return { ok: false as const, error: 'Invalid dismiss' }
    dismissWorkerLocally(value.agentId, workerId)
    return { ok: true as const }
  })

  ipcMain.handle(WORKERS_CHANNELS.steer, (_event, raw: unknown) => {
    if (typeof raw !== 'object' || raw === null)
      return { ok: false as const, error: 'Invalid steer' }
    const value = raw as Record<string, unknown>
    if (typeof value.agentId !== 'string' || value.agentId === '') {
      return { ok: false as const, error: 'Invalid steer' }
    }
    if (typeof value.workerId !== 'string' || value.workerId === '') {
      return { ok: false as const, error: 'Invalid steer' }
    }
    if (typeof value.text !== 'string') return { ok: false as const, error: 'Invalid steer' }
    return service.steerWorker({
      agentId: value.agentId,
      workerId: value.workerId,
      text: value.text,
    })
  })

  ipcMain.handle(WORKERS_CHANNELS.stop, (_event, raw: unknown) => {
    if (typeof raw !== 'object' || raw === null)
      return { ok: false as const, error: 'Invalid stop' }
    const value = raw as Record<string, unknown>
    if (typeof value.agentId !== 'string' || value.agentId === '') {
      return { ok: false as const, error: 'Invalid stop' }
    }
    if (typeof value.workerId !== 'string' || value.workerId === '') {
      return { ok: false as const, error: 'Invalid stop' }
    }
    return service.stopWorker({ agentId: value.agentId, workerId: value.workerId })
  })

  ipcMain.handle(WORKERS_CHANNELS.takeControl, (_event, raw: unknown) => {
    if (typeof raw !== 'object' || raw === null) {
      return { ok: false as const, error: 'Invalid take control' }
    }
    const value = raw as Record<string, unknown>
    if (typeof value.agentId !== 'string' || value.agentId === '') {
      return { ok: false as const, error: 'Invalid take control' }
    }
    if (typeof value.workerId !== 'string' || value.workerId === '') {
      return { ok: false as const, error: 'Invalid take control' }
    }
    return service.loadWorkers({ agentId: value.agentId }).then((snapshot) => {
      const worker = snapshot.workers.find((row) => row.id === value.workerId)
      if (!worker) return { ok: false as const, error: 'Worker not found.' }
      if (!worker.capabilities.includes('takeControl')) {
        return { ok: false as const, error: 'This worker does not support take control.' }
      }
      return { ok: true as const }
    })
  })

  ipcMain.handle(WORKERS_CHANNELS.release, (_event, raw: unknown) => {
    if (typeof raw !== 'object' || raw === null) {
      return { ok: false as const, error: 'Invalid release' }
    }
    const value = raw as Record<string, unknown>
    if (typeof value.agentId !== 'string' || value.agentId === '') {
      return { ok: false as const, error: 'Invalid release' }
    }
    if (typeof value.workerId !== 'string' || value.workerId === '') {
      return { ok: false as const, error: 'Invalid release' }
    }
    return service.releaseWorker({ agentId: value.agentId, workerId: value.workerId })
  })

  ipcMain.handle(MEMORY_CHANNELS.listByType, (_event, agentId: unknown, type: unknown) => {
    if (typeof agentId !== 'string' || agentId === '') {
      return { error: 'Select an agent to view memory.' }
    }
    if (!isMemoryType(type)) return { error: 'Unknown memory type.' }
    return service.listMemoryByType(agentId, type)
  })
  ipcMain.handle(MEMORY_CHANNELS.read, (_event, agentId: unknown, name: unknown) => {
    if (typeof agentId !== 'string' || agentId === '') {
      return { error: 'Select an agent to view memory.' }
    }
    if (typeof name !== 'string' || name === '') return { error: 'Missing memory file name.' }
    return service.readMemory(agentId, name)
  })
  ipcMain.handle(MEMORY_CHANNELS.deleteItem, (_event, raw: unknown) => {
    const input = parseMemoryDeleteItem(raw)
    return input
      ? service.deleteMemoryItem(input)
      : { ok: false, code: 'error', reason: 'Invalid memory delete request' }
  })
  ipcMain.handle(MEMORY_CHANNELS.deleteType, (_event, raw: unknown) => {
    const input = parseMemoryDeleteType(raw)
    return input
      ? service.deleteMemoryType(input)
      : { ok: false, code: 'error', reason: 'Invalid memory delete-type request' }
  })
  ipcMain.handle(MEMORY_CHANNELS.migrate, (_event, agentId: unknown) =>
    typeof agentId === 'string' && agentId !== ''
      ? service.migrateMemory(agentId)
      : { error: 'Select an agent to migrate memory.' },
  )
  ipcMain.handle(MEMORY_CHANNELS.assessLoading, (_event, agentId: unknown, activeTask: unknown) => {
    if (typeof agentId !== 'string' || agentId === '') {
      return { error: 'Select an agent to assess memory loading.' }
    }
    let task: { briefName: string; decisionsName: string } | null = null
    if (typeof activeTask === 'object' && activeTask !== null) {
      const value = activeTask as Record<string, unknown>
      if (
        typeof value.briefName === 'string' &&
        value.briefName !== '' &&
        typeof value.decisionsName === 'string' &&
        value.decisionsName !== ''
      ) {
        task = { briefName: value.briefName, decisionsName: value.decisionsName }
      }
    }
    return service.assessMemoryLoading(agentId, task)
  })
  ipcMain.handle(MODEL_ACCOUNTS_CHANNELS.list, (_event, agentId: unknown) =>
    service.listModelAccounts(typeof agentId === 'string' && agentId !== '' ? agentId : null),
  )
  ipcMain.handle(MODEL_ACCOUNTS_CHANNELS.setApiKey, (_event, raw: unknown) => {
    const input = parseSetApiKeyInput(raw)
    return input ? service.setModelApiKey(input) : { ok: false, error: 'Invalid API key request' }
  })
  ipcMain.handle(MODEL_ACCOUNTS_CHANNELS.probe, (_event, raw: unknown) => {
    const input = parseProbeInput(raw)
    return input ? service.probeModelAccount(input) : { ok: false, error: 'Invalid probe request' }
  })
  ipcMain.handle(MODEL_ACCOUNTS_CHANNELS.remove, (_event, raw: unknown) => {
    const input = parseRemoveInput(raw)
    return input
      ? service.removeModelAccount(input)
      : { ok: false, error: 'Invalid remove request' }
  })
  ipcMain.handle(MODEL_ACCOUNTS_CHANNELS.loginStart, (_event, raw: unknown) => {
    const input = parseLoginStartInput(raw)
    return input ? service.startModelLogin(input) : { ok: false, error: 'Invalid sign-in request' }
  })
  ipcMain.handle(MODEL_ACCOUNTS_CHANNELS.loginNext, (_event, raw: unknown) => {
    const input = parseLoginNextInput(raw)
    return input ? service.continueModelLogin(input) : { ok: false, error: 'Invalid sign-in step' }
  })
  ipcMain.handle(MODEL_ACCOUNTS_CHANNELS.loginCancel, async (_event, sessionId: unknown) => {
    if (typeof sessionId === 'string' && sessionId !== '') {
      await service.cancelModelLogin(sessionId)
    }
  })
  ipcMain.handle(ASSISTANT_CHANNELS.setRoutineEnabled, (_event, id: unknown, enabled: unknown) =>
    typeof id === 'string' && typeof enabled === 'boolean'
      ? service.setRoutineEnabled(id, enabled)
      : { ok: false, error: 'Invalid routine toggle' },
  )
  ipcMain.handle(ASSISTANT_CHANNELS.updateRoutineSchedule, (_event, id: unknown, raw: unknown) => {
    if (typeof id !== 'string' || typeof raw !== 'object' || raw === null) {
      return { ok: false, error: 'Invalid routine schedule' }
    }
    const value = raw as Record<string, unknown>
    if (!Array.isArray(value.days) || !Array.isArray(value.times)) {
      return { ok: false, error: 'Invalid routine schedule' }
    }
    const days = value.days.filter((day): day is number => typeof day === 'number')
    const times = value.times.flatMap((time): { hour: number; minute: number }[] => {
      if (typeof time !== 'object' || time === null) return []
      const row = time as Record<string, unknown>
      if (typeof row.hour !== 'number' || typeof row.minute !== 'number') return []
      return [{ hour: row.hour, minute: row.minute }]
    })
    return service.updateRoutineSchedule(id, { days, times })
  })
  ipcMain.handle(ASSISTANT_CHANNELS.runRoutine, (_event, id: unknown) =>
    typeof id === 'string' ? service.runRoutine(id) : { ok: false, error: 'Invalid routine id' },
  )
  ipcMain.handle(ASSISTANT_CHANNELS.openRoutineSession, (_event, id: unknown) =>
    typeof id === 'string'
      ? service.openRoutineSession(id)
      : { ok: false, error: 'Invalid routine id' },
  )
  ipcMain.handle(ASSISTANT_CHANNELS.createAgent, (_event, raw: unknown) => {
    if (typeof raw !== 'object' || raw === null) {
      return { ok: false, error: 'Invalid bot request' }
    }
    const value = raw as Record<string, unknown>
    if (typeof value.name !== 'string') {
      return { ok: false, error: 'Invalid bot request' }
    }
    return service.createAgent({
      name: value.name,
      title: typeof value.title === 'string' ? value.title : null,
      model: typeof value.model === 'string' ? value.model : null,
      instructions: typeof value.instructions === 'string' ? value.instructions : null,
      emoji: typeof value.emoji === 'string' ? value.emoji : null,
    })
  })
  ipcMain.handle(ASSISTANT_CHANNELS.deleteAgent, (_event, agentId: unknown) =>
    typeof agentId === 'string' && agentId !== ''
      ? service.deleteAgent(agentId)
      : { ok: false, error: 'Invalid agent id' },
  )
  ipcMain.handle(ASSISTANT_CHANNELS.createGroupSession, (_event, raw: unknown) => {
    if (typeof raw !== 'object' || raw === null)
      return { ok: false, error: 'Invalid group session' }
    const value = raw as Record<string, unknown>
    if (
      typeof value.sessionKey !== 'string' ||
      typeof value.agentId !== 'string' ||
      typeof value.label !== 'string'
    ) {
      return { ok: false, error: 'Invalid group session' }
    }
    return service.createGroupSession({
      sessionKey: value.sessionKey,
      agentId: value.agentId,
      label: value.label,
    })
  })
  ipcMain.handle(ASSISTANT_CHANNELS.deleteGroupSession, (_event, sessionKey: unknown) =>
    typeof sessionKey === 'string' && sessionKey !== ''
      ? service.deleteGroupSession(sessionKey)
      : { ok: false, error: 'Invalid session key' },
  )
  ipcMain.handle(
    ASSISTANT_CHANNELS.setSessionLabel,
    (_event, sessionKey: unknown, label: unknown) =>
      typeof sessionKey === 'string' &&
      sessionKey !== '' &&
      typeof label === 'string' &&
      label.trim() !== ''
        ? service.setSessionLabel(sessionKey, label.trim())
        : { ok: false, error: 'Invalid session label' },
  )
  ipcMain.handle(ASSISTANT_CHANNELS.agentToAgentPolicy, () => service.agentToAgentPolicy())
  ipcMain.handle(ASSISTANT_CHANNELS.enableAgentToAgent, () => service.enableAgentToAgent())
  ipcMain.handle(ASSISTANT_CHANNELS.accountCapabilities, () => service.accountCapabilities())

  ipcMain.handle(ASSISTANT_CHANNELS.react, (_event, raw: unknown) => {
    const input = parseReactInput(raw)
    return input ? service.react(input) : { ok: false, error: 'Invalid reaction' }
  })
  ipcMain.handle(ASSISTANT_CHANNELS.listReactions, (_event, sessionKey: unknown) =>
    typeof sessionKey === 'string' && sessionKey !== '' ? service.listReactions(sessionKey) : {},
  )

  ipcMain.handle(ASSISTANT_CHANNELS.controls, (_event, raw: unknown) => {
    const target = parseControlsTarget(raw)
    if (!target) throw new Error('Invalid controls request')
    return service.controls(target)
  })
  ipcMain.handle(ASSISTANT_CHANNELS.patchSession, (_event, sessionKey: unknown, raw: unknown) => {
    const patch = parseSettingsPatch(raw)
    return typeof sessionKey === 'string' && sessionKey !== '' && patch
      ? service.patchSession(sessionKey, patch)
      : { ok: false, error: 'Invalid settings change' }
  })
  ipcMain.handle(ASSISTANT_CHANNELS.requestScopeUpgrade, () => {
    service.requestScopeUpgrade()
  })

  connection.onConfigChange(() => service.reconnect())
  service.start()
  return service
}
