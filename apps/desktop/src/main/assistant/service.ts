import { randomUUID } from 'node:crypto'
import type { Bridge, BridgeStatus } from '@chaeyn/maru-openclaw-bridge/core'
import {
  isBriefingSession,
  MAX_ATTACHMENT_BYTES,
  type AssistantIndex,
  type AssistantPush,
  type Message,
  type OutgoingFile,
  type Run,
  type SendInput,
  type SendResult,
  type Subagent,
} from '../../shared/assistant'
import type {
  ControlsTarget,
  ControlsView,
  PatchResult,
  SettingsPatch,
} from '../../shared/session-settings'
import { backoffDelay } from '../connection/backoff'
import { parseControlsView, setOverrides } from './controls'
import {
  agentIdFromKey,
  parseAgentFrame,
  parseAgents,
  parseChatEvent,
  parseHistory,
  parseRoutines,
  parseSessionChange,
  parseSessionMessage,
  parseSessions,
  readRunId,
  toConnection,
} from './parse'
import {
  briefingNotice,
  changedSubagents,
  findSession,
  initialState,
  recentRuns,
  reduce,
  subagents,
  toIndex,
  type AssistantEvent,
  type Notice,
} from './state'

export type GatewayBridge = Pick<Bridge, 'onStatus' | 'onEvent' | 'connect' | 'request' | 'close'>

type EventFrame = Parameters<Parameters<Bridge['onEvent']>[0]>[0]

export type Clock = {
  now(): number
  setTimeout(callback: () => void, ms: number): () => void
}

export type AssistantServiceDeps = {
  createBridge: () => GatewayBridge
  /** Shown while pairing when the Gateway's answer names no device. */
  deviceId: string
  clock: Clock
  notifier: { show(notice: Notice): void }
  isFocused: () => boolean
  emit: (push: AssistantPush) => void
  random?: () => number
  log?: (message: string) => void
}

export type AssistantService = {
  start(): void
  snapshot(): { index: AssistantIndex; runs: Run[]; subagents: Subagent[] }
  openSession(sessionKey: string | null): Promise<Message[]>
  readSession(sessionKey: string): Promise<Message[]>
  send(input: SendInput): Promise<SendResult>
  abort(sessionKey: string): Promise<void>
  controls(target: ControlsTarget): Promise<ControlsView>
  patchSession(sessionKey: string, patch: SettingsPatch): Promise<PatchResult>
  /** Drops the current connection and connects again with fresh settings. */
  reconnect(): void
  close(): Promise<void>
}

const SESSION_LIMIT = 200
const HISTORY_LIMIT = 200
const SUBAGENT_LIMIT = 50

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function toAttachment(file: OutgoingFile) {
  return {
    type: file.mimeType.startsWith('image/') ? 'image' : 'file',
    mimeType: file.mimeType,
    fileName: file.name,
    origin: 'file',
    content: Buffer.from(file.data.buffer, file.data.byteOffset, file.data.byteLength).toString(
      'base64',
    ),
    sizeBytes: file.data.byteLength,
  }
}

export function createAssistantService(deps: AssistantServiceDeps): AssistantService {
  const random = deps.random ?? Math.random
  const log = deps.log ?? ((message: string) => console.warn(`[assistant] ${message}`))
  let state = initialState
  let bridge: GatewayBridge | null = null
  let live: GatewayBridge | null = null
  let connections = 0
  let attempt = 0
  let cancelRetry: (() => void) | null = null
  let closed = false
  let openKey: string | null = null
  let messageKeys = new Set<string>()

  const dispatch = (event: AssistantEvent) => {
    const prev = state
    state = reduce(state, event)
    if (
      prev.connection !== state.connection ||
      prev.agents !== state.agents ||
      prev.sessions !== state.sessions ||
      prev.routines !== state.routines
    ) {
      deps.emit({ type: 'index', index: toIndex(state) })
    }
    if (prev.runs !== state.runs) {
      for (const [runId, { run }] of state.runs) {
        if (prev.runs.get(runId)?.run !== run) deps.emit({ type: 'run', run })
      }
    }
    for (const subagent of changedSubagents(prev, state)) deps.emit({ type: 'subagent', subagent })
  }

  const history = async (gateway: GatewayBridge, sessionKey: string) =>
    parseHistory(await gateway.request('chat.history', { sessionKey, limit: HISTORY_LIMIT }))

  const subscribeMessages = async (gateway: GatewayBridge, key: string) => {
    if (messageKeys.has(key)) return
    messageKeys.add(key)
    try {
      await gateway.request('sessions.messages.subscribe', { key })
    } catch (error) {
      messageKeys.delete(key)
      throw error
    }
  }

  const unsubscribeMessages = async (key: string) => {
    if (!live || !messageKeys.delete(key)) return
    await live.request('sessions.messages.unsubscribe', { key })
  }

  const markRead = async (key: string) => {
    if (!live || !findSession(state, key)?.unread) return
    dispatch({ type: 'session-read', sessionKey: key })
    try {
      await live.request('sessions.patch', { key, unread: false })
    } catch (error) {
      log(`mark read failed: ${errorMessage(error)}`)
    }
  }

  const readControls = async (gateway: GatewayBridge, { agentId, sessionKey }: ControlsTarget) => {
    const [agents, models, described] = await Promise.all([
      gateway.request('agents.list', {}),
      // An empty list leaves the model picker with only the default; the other controls still work.
      gateway.request('models.list', { agentId }).catch((error: unknown) => {
        log(`models.list failed: ${errorMessage(error)}`)
        return null
      }),
      sessionKey ? gateway.request('sessions.describe', { key: sessionKey }) : null,
    ])
    return parseControlsView(agents, agentId, models, described)
  }

  const loadIndex = async (gateway: GatewayBridge) => {
    const [agents, sessions, routines] = await Promise.all([
      gateway.request('agents.list', {}),
      gateway.request('sessions.list', {
        includeLastMessage: true,
        includeDerivedTitles: true,
        excludeSubagents: true,
        limit: SESSION_LIMIT,
      }),
      gateway.request('cron.list', { includeDisabled: true }),
    ])
    dispatch({
      type: 'index-loaded',
      agents: parseAgents(agents),
      sessions: parseSessions(sessions),
      routines: parseRoutines(routines),
      at: deps.clock.now(),
    })
  }

  const loadSubagents = async (gateway: GatewayBridge, parentKey: string) => {
    try {
      const rows = await gateway.request('sessions.list', {
        spawnedBy: parentKey,
        limit: SUBAGENT_LIMIT,
      })
      dispatch({
        type: 'subagents-loaded',
        parentKey,
        sessions: parseSessions(rows),
        at: deps.clock.now(),
      })
    } catch (error) {
      log(`subagents load failed: ${errorMessage(error)}`)
    }
  }

  const sync = async (gateway: GatewayBridge, first: boolean) => {
    messageKeys = new Set()
    try {
      await gateway.request('sessions.subscribe', {})
      await loadIndex(gateway)
      const sessions = [...state.sessions.values()]
      const briefings = sessions.map((record) => record.key).filter(isBriefingSession)
      const keys = [...new Set([...(openKey ? [openKey] : []), ...briefings])]
      const active = sessions.filter((record) => record.running).map((record) => record.key)
      const watched = [...state.children.values()].filter((record) => record.running)
      const parents = [
        ...new Set([
          ...(openKey ? [openKey] : []),
          ...active,
          ...watched.map((record) => record.parentKey),
        ]),
      ]
      await Promise.all([
        ...keys.map((key) => subscribeMessages(gateway, key)),
        ...parents.map((key) => loadSubagents(gateway, key)),
      ])
      const backfill = first ? keys.filter((key) => key === openKey) : keys
      await Promise.all(
        backfill.map(async (key) =>
          deps.emit({ type: 'backfill', sessionKey: key, messages: await history(gateway, key) }),
        ),
      )
    } catch (error) {
      log(`sync failed: ${errorMessage(error)}`)
    }
  }

  const onFrame = (frame: EventFrame) => {
    switch (frame.event) {
      case 'sessions.changed': {
        const change = parseSessionChange(frame.payload)
        if (!change) return
        dispatch({ type: 'session-changed', change })
        if (change.kind === 'removed' || !live) return
        if (isBriefingSession(change.key)) {
          subscribeMessages(live, change.key).catch((error: unknown) => {
            log(`subscribe failed: ${errorMessage(error)}`)
          })
        }
        if (change.key === openKey && deps.isFocused()) void markRead(change.key)
        return
      }
      case 'session.message': {
        const parsed = parseSessionMessage(frame.payload)
        if (!parsed) return
        const { sessionKey } = parsed
        for (const message of parsed.messages) {
          deps.emit({ type: 'message', sessionKey, message })
          const notice = briefingNotice(state, sessionKey, message, deps.isFocused())
          if (notice) deps.notifier.show(notice)
        }
        return
      }
      case 'chat': {
        const event = parseChatEvent(frame.payload)
        if (event) dispatch({ type: 'chat', event, at: deps.clock.now() })
        return
      }
      case 'agent':
      case 'session.tool': {
        const agentFrame = parseAgentFrame(frame.payload)
        if (agentFrame) dispatch({ type: 'agent', frame: agentFrame, at: deps.clock.now() })
        return
      }
    }
  }

  const retryLater = () => {
    const stale = bridge
    bridge = null
    live = null
    stale?.close().catch(() => undefined)
    cancelRetry = deps.clock.setTimeout(connect, backoffDelay(attempt++, random))
  }

  const onStatus = (gateway: GatewayBridge, status: BridgeStatus) => {
    // Each retry while waiting for approval starts a new bridge; its start must not hide the approve hint.
    const retryStart = status.kind === 'idle' || status.kind === 'connecting'
    if (!(retryStart && state.connection.kind === 'pairing-required')) {
      dispatch({ type: 'connection', connection: toConnection(status, deps.deviceId) })
    }
    if (status.kind === 'connected') {
      live = gateway
      attempt = 0
      void sync(gateway, connections++ === 0)
      return
    }
    live = null
    if (status.kind === 'paused' || status.kind === 'pairing-required') retryLater()
  }

  function connect() {
    cancelRetry = null
    if (closed) return
    let gateway: GatewayBridge
    try {
      gateway = deps.createBridge()
    } catch (error) {
      dispatch({
        type: 'connection',
        connection: {
          kind: 'unavailable',
          problem: { code: 'invalid-config', detail: errorMessage(error) },
        },
      })
      retryLater()
      return
    }
    bridge = gateway
    gateway.onStatus((status) => {
      if (bridge === gateway) onStatus(gateway, status)
    })
    gateway.onEvent((frame) => {
      if (bridge === gateway) onFrame(frame)
    })
    // The status listener owns every outcome; a rejection here repeats what it already saw.
    gateway.connect().catch(() => undefined)
  }

  return {
    start: connect,
    snapshot: () => ({
      index: toIndex(state),
      runs: recentRuns(state),
      subagents: subagents(state),
    }),
    async openSession(sessionKey) {
      const previous = openKey
      openKey = sessionKey
      if (previous && previous !== sessionKey && !isBriefingSession(previous)) {
        unsubscribeMessages(previous).catch((error: unknown) => {
          log(`unsubscribe failed: ${errorMessage(error)}`)
        })
      }
      const gateway = live
      if (!sessionKey || !gateway) return []
      await subscribeMessages(gateway, sessionKey)
      const [messages] = await Promise.all([
        history(gateway, sessionKey),
        markRead(sessionKey),
        loadSubagents(gateway, sessionKey),
      ])
      return messages
    },
    async readSession(sessionKey) {
      const gateway = live
      if (!gateway) return []
      const [messages] = await Promise.all([
        history(gateway, sessionKey),
        loadSubagents(gateway, sessionKey),
      ])
      return messages
    },
    async send(input) {
      const oversize = input.files.find((file) => file.data.byteLength > MAX_ATTACHMENT_BYTES)
      if (oversize) {
        return {
          ok: false,
          error: `${oversize.name} is larger than the ${String(MAX_ATTACHMENT_BYTES / 1024 / 1024)} MB attachment limit`,
        }
      }
      const gateway = live
      if (!gateway) return { ok: false, error: 'Not connected to the Gateway' }
      try {
        if (input.newSession) {
          const agentId = agentIdFromKey(input.sessionKey)
          await gateway.request('sessions.create', {
            key: input.sessionKey,
            ...(agentId ? { agentId } : {}),
            ...setOverrides(input.newSession),
          })
        }
        const ack = await gateway.request('chat.send', {
          sessionKey: input.sessionKey,
          message: input.text,
          idempotencyKey: randomUUID(),
          ...(input.files.length > 0 ? { attachments: input.files.map(toAttachment) } : {}),
        })
        const runId = readRunId(ack)
        if (!runId) return { ok: false, error: 'The Gateway did not start a run' }
        dispatch({ type: 'run-started', runId, sessionKey: input.sessionKey, at: deps.clock.now() })
        return { ok: true, runId }
      } catch (error) {
        return { ok: false, error: errorMessage(error) }
      }
    },
    async abort(sessionKey) {
      await live?.request('chat.abort', { sessionKey })
    },
    async controls(target) {
      const gateway = live
      if (!gateway) throw new Error('Not connected to the Gateway')
      return readControls(gateway, target)
    },
    async patchSession(sessionKey, patch) {
      const gateway = live
      const agentId = agentIdFromKey(sessionKey)
      if (!gateway) return { ok: false, error: 'Not connected to the Gateway' }
      if (!agentId) return { ok: false, error: 'Not an agent chat' }
      try {
        await gateway.request('sessions.patch', { key: sessionKey, ...patch })
        return { ok: true, view: await readControls(gateway, { agentId, sessionKey }) }
      } catch (error) {
        return { ok: false, error: errorMessage(error) }
      }
    },
    reconnect() {
      if (closed) return
      cancelRetry?.()
      cancelRetry = null
      const stale = bridge
      bridge = null
      live = null
      attempt = 0
      stale?.close().catch(() => undefined)
      state = initialState
      openKey = null
      messageKeys = new Set()
      deps.emit({ type: 'index', index: toIndex(state) })
      connect()
    },
    async close() {
      closed = true
      cancelRetry?.()
      const gateway = bridge
      bridge = null
      live = null
      await gateway?.close()
    },
  }
}
