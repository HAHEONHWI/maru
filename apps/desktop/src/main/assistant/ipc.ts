import { parseSaveModelChainInput } from '../../shared/model-chains'
import { app, ipcMain, Notification, type BrowserWindow } from 'electron'
import { broadcastToWindows } from '../broadcast'
import type { DockBadge } from '../dock-badge'
import type { NotificationSettingsStore } from '../notifications/settings'
import { ASSISTANT_CHANNELS, type AssistantIndex, type AssistantPush } from '../../shared/assistant'
import {
  MEMORY_CHANNELS,
  type MemoryDeleteInput,
  type MemoryDeleteTypeInput,
  type MemorySaveInput,
  type MemoryType,
} from '../../shared/memory'
import { MODEL_ACCOUNTS_CHANNELS } from '../../shared/model-accounts'
import type { ConnectionConfig } from '../connection/config'
import type { DeviceRegistry } from '../connection/device'
import { loadApprovedOperatorScopes, openGatewayBridge } from '../connection/gateway'
import { parseGroupSessionKey } from '../../shared/groups'
import { parseSaveTeamInput } from '../../shared/teams'
import { createServerAssistant } from '../server/assistant'
import { createServerControls, withServerChains } from '../server/controls'
import { createServerWorkers } from '../server/workers'
import { mergeRoster, serverUnreadTotal } from '../server/roster'
import { createServerUnread } from '../server/unread'
import type { MaruServerService } from '../server/service'
import { parseControlsTarget, parseSettingsPatch } from './controls'
import {
  parseLoginNextInput,
  parseLoginStartInput,
  parseProbeInput,
  parseRemoveInput,
  parseSetApiKeyInput,
} from './model-accounts'
import { parseReactInput, parseSendInput } from './parse'
import { parseRoutineScheduleInput } from './schedule'
import type { ShownNotice } from './notices'
import { createAssistantService, type AssistantService } from './service'
import { unreadTotal } from './state'
import { registerWorkersIpc } from './workersIpc'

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
  {
    notificationSettings,
    dockBadge,
    serverRoster,
    warn,
  }: {
    notificationSettings: NotificationSettingsStore
    dockBadge: DockBadge
    /** Bots of a paired Maru Server, listed after the Gateway bots. */
    serverRoster: Pick<
      MaruServerService,
      'roster' | 'onRoster' | 'onEvent' | 'call' | 'view' | 'onView'
    >
    warn: (message: string) => void
  },
): AssistantService {
  const liveWindow = () => {
    const window = getWindow()
    return window && !window.isDestroyed() ? window : null
  }
  const broadcast = (message: AssistantPush) => {
    const main = liveWindow()
    broadcastToWindows(ASSISTANT_CHANNELS.push, [message], main ? main.webContents : null)
  }
  let gatewayIndex: AssistantIndex | null = null
  let shadowed = ''
  const withServerBots = (index: AssistantIndex): AssistantIndex => {
    const merged = mergeRoster(index, serverRoster.roster(), serverRoster.view().status)
    const names = merged.shadowed.join(', ')
    if (names !== shadowed && names !== '') {
      warn(`Maru Server bots hidden behind a Gateway bot with the same id: ${names}`)
    }
    shadowed = names
    dockBadge.set('server-unread', merged.unread)
    return merged.index
  }
  const push = (message: AssistantPush) => {
    if (message.type === 'index') {
      gatewayIndex = message.index
      connection.setStatus(message.index.connection)
      dockBadge.set('unread', unreadTotal(message.index))
      broadcast({ type: 'index', index: withServerBots(message.index) })
      return
    }
    broadcast(message)
  }
  // Electron drops click handlers of notifications that were garbage collected.
  const shown = new Set<Notification>()
  const show = (notice: ShownNotice) => {
    if (!Notification.isSupported()) return
    const notification = new Notification({
      title: notice.title,
      body: notice.body,
      silent: notice.silent,
      // Same id replaces the chat's banner still on screen (macOS identifier, Windows tag).
      id: notice.sessionKey,
    })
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
  const serverUnread = createServerUnread({
    call: (method, params) => serverRoster.call(method, params),
    roster: () => serverRoster.roster(),
    isFocused: () => liveWindow()?.isFocused() ?? false,
    settings: () => notificationSettings.current(),
    show,
    owns: (botId) => isServerBot(botId),
    log: warn,
  })
  const rebroadcast = () => {
    if (gatewayIndex) broadcast({ type: 'index', index: withServerBots(gatewayIndex) })
    else dockBadge.set('server-unread', serverUnreadTotal(serverRoster.roster(), new Set()))
  }
  const offServerRoster = serverRoster.onRoster(() => {
    rebroadcast()
    serverUnread.rosterChanged()
  })
  const serverChat = createServerAssistant({
    call: (method, params, answered) => serverRoster.call(method, params, answered),
    roster: () => serverRoster.roster(),
    emit: broadcast,
  })
  const serverControls = createServerControls({
    call: (method, params) => serverRoster.call(method, params),
    roster: () => serverRoster.roster(),
  })
  const serverWorkers = createServerWorkers({
    call: (method, params) => serverRoster.call(method, params),
    connected: () => serverRoster.view().status.kind === 'connected',
    log: warn,
  })
  const offServerEvents = serverRoster.onEvent((frame) => {
    serverChat.apply(frame)
    serverWorkers.apply(frame)
    serverUnread.apply(frame)
  })
  let serverStatus = serverRoster.view().status.kind
  const offServerView = serverRoster.onView((view) => {
    const previous = serverStatus
    serverStatus = view.status.kind
    if (previous === serverStatus) return
    if (serverStatus === 'connected') {
      serverChat.resume()
      serverWorkers.resume()
    }
    rebroadcast()
  })
  app.on('will-quit', () => {
    offServerRoster()
    offServerEvents()
    offServerView()
  })
  const isServerBot = (agentId: string): boolean =>
    !gatewayIndex?.agents.some((agent) => agent.id === agentId) &&
    serverRoster.roster().bots.some((bot) => bot.id === agentId)
  const isServerChat = (sessionKey: unknown): sessionKey is string => {
    if (typeof sessionKey !== 'string') return false
    const agentId = /^agent:([^:]+):main$/.exec(sessionKey)?.[1]
    if (agentId !== undefined) return isServerBot(agentId)
    const leader = parseGroupSessionKey(sessionKey)?.coordinatorId
    return leader !== undefined && isServerBot(leader) && serverChat.isChat(sessionKey)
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
    noticeSettings: () => notificationSettings.current(),
    isFocused: () => liveWindow()?.isFocused() ?? false,
    emit: push,
  })

  ipcMain.handle(ASSISTANT_CHANNELS.snapshot, async () => {
    const snapshot = await service.snapshot()
    return {
      ...snapshot,
      index: withServerBots(snapshot.index),
      runs: [...snapshot.runs, ...serverChat.runs()],
    }
  })
  ipcMain.handle(ASSISTANT_CHANNELS.openSession, (_event, sessionKey: unknown) => {
    if (isServerChat(sessionKey)) {
      void service.openSession(null)
      serverUnread.open(sessionKey)
      return serverChat.openSession(sessionKey).then((history) => {
        serverUnread.shown(sessionKey, history.messages)
        return history
      })
    }
    serverUnread.open(null)
    return service.openSession(
      typeof sessionKey === 'string' && sessionKey !== '' ? sessionKey : null,
    )
  })
  ipcMain.handle(ASSISTANT_CHANNELS.readSession, (_event, sessionKey: unknown) => {
    if (isServerChat(sessionKey)) return serverChat.openSession(sessionKey)
    return typeof sessionKey === 'string' && sessionKey !== ''
      ? service.readSession(sessionKey)
      : { messages: [], hasMore: false }
  })
  ipcMain.handle(ASSISTANT_CHANNELS.loadOlder, (_event, sessionKey: unknown) => {
    if (isServerChat(sessionKey)) return serverChat.loadOlder(sessionKey)
    return typeof sessionKey === 'string' && sessionKey !== ''
      ? service.loadOlder(sessionKey)
      : { messages: [], hasMore: false }
  })
  ipcMain.handle(ASSISTANT_CHANNELS.reading, (_event, sessionKey: unknown, atBottom: unknown) => {
    if (isServerChat(sessionKey)) {
      if (typeof atBottom === 'boolean') serverUnread.reading(sessionKey, atBottom)
      return
    }
    if (typeof sessionKey === 'string' && typeof atBottom === 'boolean') {
      service.reading(sessionKey, atBottom)
    }
  })
  app.on('browser-window-focus', (_event, window) => {
    if (window !== liveWindow()) return
    service.windowFocused()
    serverUnread.focused()
  })
  ipcMain.handle(ASSISTANT_CHANNELS.send, (_event, raw: unknown) => {
    const input = parseSendInput(raw)
    if (!input) return { ok: false, error: 'Invalid message' }
    return isServerChat(input.sessionKey) ? serverChat.send(input) : service.send(input)
  })
  ipcMain.handle(ASSISTANT_CHANNELS.retryTurn, (_event, sessionKey: unknown, turnId: unknown) =>
    isServerChat(sessionKey) && typeof turnId === 'string' && turnId !== ''
      ? serverChat.retry(sessionKey, turnId)
      : { ok: false, error: 'Retry is for a Maru Server chat.' },
  )
  ipcMain.handle(ASSISTANT_CHANNELS.abort, async (_event, sessionKey: unknown) => {
    if (isServerChat(sessionKey)) await serverChat.abort(sessionKey)
    else if (typeof sessionKey === 'string') await service.abort(sessionKey)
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

  registerWorkersIpc(ipcMain, service, { owns: isServerBot, workers: serverWorkers })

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
    const schedule = typeof id === 'string' ? parseRoutineScheduleInput(raw) : null
    if (typeof id !== 'string' || !schedule) return { ok: false, error: 'Invalid routine schedule' }
    return service.updateRoutineSchedule(id, schedule)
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
    if (typeof value.id === 'string' && value.id !== '') {
      return serverChat.createBot({
        id: value.id,
        name: value.name,
        title: typeof value.title === 'string' ? value.title : null,
        emoji: typeof value.emoji === 'string' ? value.emoji : null,
      })
    }
    return service.createAgent({
      name: value.name,
      title: typeof value.title === 'string' ? value.title : null,
      model: typeof value.model === 'string' ? value.model : null,
      instructions: typeof value.instructions === 'string' ? value.instructions : null,
      emoji: typeof value.emoji === 'string' ? value.emoji : null,
    })
  })
  ipcMain.handle(ASSISTANT_CHANNELS.deleteAgent, (_event, agentId: unknown) => {
    if (typeof agentId !== 'string' || agentId === '')
      return { ok: false, error: 'Invalid agent id' }
    return isServerBot(agentId) ? serverChat.deleteBot(agentId) : service.deleteAgent(agentId)
  })
  ipcMain.handle(ASSISTANT_CHANNELS.createGroupSession, (_event, raw: unknown) => {
    if (typeof raw !== 'object' || raw === null) return { ok: false, error: 'Invalid team session' }
    const value = raw as Record<string, unknown>
    if (
      typeof value.sessionKey !== 'string' ||
      typeof value.agentId !== 'string' ||
      typeof value.label !== 'string'
    ) {
      return { ok: false, error: 'Invalid team session' }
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
  ipcMain.handle(ASSISTANT_CHANNELS.createTeam, (_event, raw: unknown) => {
    const input = parseSaveTeamInput(raw)
    return input ? serverChat.createTeam(input) : { ok: false, error: 'Invalid team' }
  })
  ipcMain.handle(ASSISTANT_CHANNELS.updateTeam, (_event, raw: unknown) => {
    const input = parseSaveTeamInput(raw)
    return input ? serverChat.updateTeam(input) : { ok: false, error: 'Invalid team' }
  })
  ipcMain.handle(ASSISTANT_CHANNELS.deleteTeam, (_event, id: unknown) =>
    typeof id === 'string' && id !== ''
      ? serverChat.deleteTeam(id)
      : { ok: false, error: 'Invalid team' },
  )
  ipcMain.handle(ASSISTANT_CHANNELS.agentToAgentPolicy, () => service.agentToAgentPolicy())
  ipcMain.handle(ASSISTANT_CHANNELS.enableAgentToAgent, () => service.enableAgentToAgent())
  ipcMain.handle(ASSISTANT_CHANNELS.accountCapabilities, () => service.accountCapabilities())
  ipcMain.handle(ASSISTANT_CHANNELS.modelChains, async () =>
    withServerChains(
      await service.modelChains(),
      serverControls.chains().filter((chain) => isServerBot(chain.agentId)),
    ),
  )
  ipcMain.handle(ASSISTANT_CHANNELS.saveModelChain, (_event, raw: unknown) => {
    const parsed = parseSaveModelChainInput(raw)
    if (!parsed.ok) return parsed
    return isServerBot(parsed.input.agentId)
      ? serverControls.saveChain(parsed.input)
      : service.saveModelChain(parsed.input)
  })

  ipcMain.handle(ASSISTANT_CHANNELS.react, (_event, raw: unknown) => {
    const input = parseReactInput(raw)
    if (!input) return { ok: false, error: 'Invalid reaction' }
    return isServerChat(input.sessionKey) ? serverChat.react(input) : service.react(input)
  })
  ipcMain.handle(ASSISTANT_CHANNELS.listReactions, (_event, sessionKey: unknown) => {
    if (isServerChat(sessionKey)) return serverChat.reactions(sessionKey)
    return typeof sessionKey === 'string' && sessionKey !== ''
      ? service.listReactions(sessionKey)
      : {}
  })

  ipcMain.handle(ASSISTANT_CHANNELS.controls, (_event, raw: unknown) => {
    const target = parseControlsTarget(raw)
    if (!target) throw new Error('Invalid controls request')
    return isServerBot(target.agentId) ? serverControls.controls(target) : service.controls(target)
  })
  ipcMain.handle(ASSISTANT_CHANNELS.patchSession, (_event, sessionKey: unknown, raw: unknown) => {
    const patch = parseSettingsPatch(raw)
    if (isServerChat(sessionKey)) {
      return patch
        ? serverControls.patch(sessionKey, patch)
        : { ok: false, error: 'Invalid settings change' }
    }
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
