import { randomUUID } from 'node:crypto'
import type { Bridge, BridgeStatus } from '@chaeyn/maru-openclaw-bridge/core'
import {
  isBriefingSession,
  MAX_ATTACHMENT_BYTES,
  type AssistantIndex,
  type AssistantPush,
  type AttachmentInfo,
  type CreateAgentInput,
  type CreateAgentResult,
  type DeleteAgentResult,
  type Message,
  type OpenRoutineResult,
  type GroupPost,
  type SessionHistory,
  type OutgoingFile,
  type ReactInput,
  type ReactionSummary,
  type ReactResult,
  type RoutineActionResult,
  type RoutineScheduleInput,
  type Run,
  type SendInput,
  type SendResult,
  type Subagent,
} from '../../shared/assistant'
import type {
  AgentToAgentPolicyResult,
  CreateGroupSessionInput,
  CreateGroupSessionResult,
  DeleteGroupSessionResult,
  EnableAgentToAgentResult,
} from '../../shared/groups'
import { enableAgentToAgentOnGateway, fetchAgentToAgentPolicy } from './agent-to-agent'
import { routeGroupPost, withDirectGroupPreamble } from '../../shared/groupRouting'
import type {
  ModelChainsView,
  SaveModelChainInput,
  SaveModelChainResult,
} from '../../shared/model-chains'
import { listModelChains, saveModelChain } from './model-chains'
import { readMessageToolMedia } from './agentMedia'
import { fetchAccountCapabilities } from './account-capabilities'
import type { AccountCapabilities } from '../../shared/account-capabilities'
import type {
  WorkerView,
  WorkersControlResult,
  WorkersListInput,
  WorkersSnapshot,
  WorkersSteerInput,
  WorkersStopInput,
  WorkersTakeControlInput,
  WorkersTakeControlResult,
} from '../../shared/jobs'
import type {
  MemoryDeleteInput,
  MemoryDeleteResult,
  MemoryDeleteTypeInput,
  MemoryDeleteTypeResult,
  MemoryFile,
  MemoryMigrateResult,
  MemorySaveInput,
  MemorySaveResult,
  MemorySnapshot,
  MemoryType,
  MemoryTypeList,
  TurnLoadingAssessment,
} from '../../shared/memory'
import type {
  ControlsTarget,
  ControlsView,
  PatchResult,
  SettingsPatch,
} from '../../shared/session-settings'
import { backoffDelay } from '../connection/backoff'
import {
  canFallBackToApprovedScopes,
  SCOPE_UPGRADE_RETRY_MS,
  scopeUpgradeFrom,
  type ScopeUpgrade,
} from '../connection/scope-fallback'
import {
  isFinalMessageToolSend,
  isSilentAssistantText,
  promoteChatFinalMessage,
  readMessageToolSendText,
  readSourceReplyFromToolData,
  ReplyTurn,
  sourceReplyAssistantMessage,
} from './chatDisplay'
import { isSilentNoticeTrigger, sessionPreviewFromMessages } from '../../shared/sessionPreview'
import { parseControlsView, setOverrides, type ModelsAnswer } from './controls'
import {
  cancelLogin,
  continueLogin,
  listModelAccounts,
  probeAccount,
  removeAccount,
  setApiKey,
  startLogin,
} from './model-accounts'
import type {
  LoginNextInput,
  LoginStartInput,
  LoginStartResult,
  ModelAccountsView,
  ProbeInput,
  ProbeResult,
  RemoveAccountInput,
  RemoveAccountResult,
  SetApiKeyInput,
  SetApiKeyResult,
} from '../../shared/model-accounts'
import { enqueueWorkerControl, loadAgentWorkers } from './jobs'
import {
  assessAgentLoading,
  deleteMemoryItem,
  deleteMemoryType,
  listMemoryByType,
  loadAgentMemory,
  migrateAgentMemory,
  readMemoryFile,
  saveAgentMemory,
} from './memory'
import { checkMemorySizeOnWrite, startMemoryCleanupScheduler } from './memory-cleanup-runner'
import { readHistoryCursor } from './historyPage'
import { routineSchedulePatch } from './schedule'
import type { NotificationSettings } from '../../shared/notifications'
import {
  describeNotice,
  gateNotice,
  IDLE,
  reduceTurn,
  turnSignals,
  type ShownNotice,
  type TurnNotice,
  type TurnPhase,
  type TurnSignal,
} from './notices'
import {
  agentIdFromKey,
  formatGatewayError,
  parseAgentFrame,
  parseAgents,
  parseChatEvent,
  parseHistory,
  parseMessage,
  parseReactionList,
  parseReactionSet,
  parseRewindAttachments,
  parseRoutineRunSessionKey,
  parseRoutines,
  parseSessionChange,
  parseSessionMessage,
  parseSessions,
  readRunId,
  toConnection,
  type AgentProfile,
} from './parse'
import {
  changedSubagents,
  chatKey,
  findSession,
  isWorkerSessionKey,
  initialState,
  recentRuns,
  reduce,
  subagents,
  toIndex,
  type AssistantEvent,
} from './state'

export type GatewayBridge = Pick<Bridge, 'onStatus' | 'onEvent' | 'connect' | 'request' | 'close'>

type EventFrame = Parameters<Parameters<Bridge['onEvent']>[0]>[0]

export type Clock = {
  now(): number
  setTimeout(callback: () => void, ms: number): () => void
}

export type BridgeCreateOptions = {
  /** When set, the bridge requests these scopes instead of the full default set. */
  scopes?: readonly string[]
}

export type AssistantServiceDeps = {
  createBridge: (opts?: BridgeCreateOptions) => GatewayBridge
  /**
   * Scopes from the saved device token for this Gateway, or null when none.
   * Used to fall back after a scope-upgrade pairing-required.
   */
  approvedScopes?: () => readonly string[] | null
  /** Shown while pairing when the Gateway's answer names no device. */
  deviceId: string
  clock: Clock
  notifier: { show(notice: ShownNotice): void }
  noticeSettings: () => NotificationSettings
  isFocused: () => boolean
  emit: (push: AssistantPush) => void
  random?: () => number
  log?: (message: string) => void
}

export type AssistantService = {
  start(): void
  snapshot(): { index: AssistantIndex; runs: Run[]; subagents: Subagent[] }
  openSession(sessionKey: string | null): Promise<SessionHistory>
  readSession(sessionKey: string): Promise<SessionHistory>
  /** The previous `chat.history` page. Empty when the open page is the start. */
  loadOlder(sessionKey: string): Promise<SessionHistory>
  /** The renderer's report of whether the open chat's thread sits at the bottom. */
  reading(sessionKey: string, atBottom: boolean): void
  /** The main window gained focus, so the open chat may now be read. */
  windowFocused(): void
  send(input: SendInput): Promise<SendResult>
  abort(sessionKey: string): Promise<void>
  controls(target: ControlsTarget): Promise<ControlsView>
  patchSession(sessionKey: string, patch: SettingsPatch): Promise<PatchResult>
  react(input: ReactInput): Promise<ReactResult>
  listReactions(sessionKey: string): Promise<Record<string, ReactionSummary[]>>
  loadMemory(agentId: string): Promise<MemorySnapshot | { error: string }>
  loadWorkers(input: WorkersListInput): Promise<WorkersSnapshot>
  loadJobs(input: WorkersListInput): Promise<WorkersSnapshot>
  steerWorker(input: WorkersSteerInput): Promise<WorkersControlResult>
  stopWorker(input: WorkersStopInput): Promise<WorkersControlResult>
  releaseWorker(input: WorkersStopInput): Promise<WorkersControlResult>
  rerunWorker(input: WorkersStopInput): Promise<WorkersControlResult>
  takeControlWorker(input: WorkersTakeControlInput): Promise<WorkersTakeControlResult>
  listMemoryByType(agentId: string, type: MemoryType): Promise<MemoryTypeList | { error: string }>
  readMemory(agentId: string, name: string): Promise<MemoryFile | { error: string }>
  deleteMemoryItem(input: MemoryDeleteInput): Promise<MemoryDeleteResult>
  deleteMemoryType(input: MemoryDeleteTypeInput): Promise<MemoryDeleteTypeResult>
  migrateMemory(agentId: string): Promise<MemoryMigrateResult | { error: string }>
  assessMemoryLoading(
    agentId: string,
    activeTask?: { briefName: string; decisionsName: string } | null,
  ): Promise<TurnLoadingAssessment | { error: string }>
  listModelAccounts(agentId?: string | null): Promise<ModelAccountsView>
  setModelApiKey(input: SetApiKeyInput): Promise<SetApiKeyResult>
  probeModelAccount(input: ProbeInput): Promise<ProbeResult>
  removeModelAccount(input: RemoveAccountInput): Promise<RemoveAccountResult>
  startModelLogin(input: LoginStartInput): Promise<LoginStartResult>
  continueModelLogin(input: LoginNextInput): Promise<LoginStartResult>
  cancelModelLogin(sessionId: string): Promise<void>
  /** The Gateway's raw `node.list` answer. Rejects when not connected. */
  listNodes(): Promise<unknown>
  /**
   * One chat.send for a finished background run. Uses the caller's
   * idempotency key so Maru restarts do not deliver duplicates.
   */
  sendCompletionNotice(input: {
    sessionKey: string
    message: string
    idempotencyKey: string
  }): Promise<{ ok: true } | { ok: false; error: string }>
  saveMemory(input: MemorySaveInput): Promise<MemorySaveResult>
  setRoutineEnabled(id: string, enabled: boolean): Promise<RoutineActionResult>
  updateRoutineSchedule(id: string, schedule: RoutineScheduleInput): Promise<RoutineActionResult>
  runRoutine(id: string): Promise<RoutineActionResult>
  openRoutineSession(id: string): Promise<OpenRoutineResult>
  createAgent(input: CreateAgentInput): Promise<CreateAgentResult>
  deleteAgent(agentId: string): Promise<DeleteAgentResult>
  createGroupSession(input: CreateGroupSessionInput): Promise<CreateGroupSessionResult>
  deleteGroupSession(sessionKey: string): Promise<DeleteGroupSessionResult>
  setSessionLabel(
    sessionKey: string,
    label: string,
  ): Promise<{ ok: true } | { ok: false; error: string }>
  agentToAgentPolicy(): Promise<AgentToAgentPolicyResult>
  enableAgentToAgent(): Promise<EnableAgentToAgentResult>
  accountCapabilities(): Promise<AccountCapabilities>
  modelChains(): Promise<ModelChainsView>
  saveModelChain(input: SaveModelChainInput): Promise<SaveModelChainResult>
  /** Retries a full-scope connect while running on approved scopes. */
  requestScopeUpgrade(): void
  /** Drops the current connection and connects again with fresh settings. */
  reconnect(): void
  close(): Promise<void>
}

const SESSION_LIMIT = 200
const HISTORY_LIMIT = 200
const SUBAGENT_LIMIT = 50
/** A catalog refresh can probe every provider, which outlasts the default 30 s request timeout. */
const MODELS_LIST_TIMEOUT_MS = 90_000
/**
 * `config.changed` can arrive in a burst (a CLI add, then identity files). One
 * `agents.list` after the burst is enough.
 */
export const AGENT_ROSTER_DEBOUNCE_MS = 400
/** While connected, re-read the roster even if a config event was missed. */
export const AGENT_ROSTER_INTERVAL_MS = 3 * 60 * 1000

function sameAgentRoster(
  current: ReadonlyMap<string, AgentProfile>,
  next: readonly AgentProfile[],
): boolean {
  if (current.size !== next.length) return false
  let index = 0
  for (const profile of current.values()) {
    const agent = next[index++]
    if (
      !agent ||
      agent.id !== profile.id ||
      agent.name !== profile.name ||
      agent.emoji !== profile.emoji ||
      agent.title !== profile.title ||
      agent.isDefault !== profile.isDefault
    ) {
      return false
    }
  }
  return true
}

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

type ConnectMode = 'full' | 'approved'

/** The same merge the Workers list shows, so native subagent Workers resolve for control too. */
async function findListedWorker(
  service: Pick<AssistantService, 'loadWorkers'>,
  input: { agentId: string; workerId: string },
): Promise<WorkerView | null> {
  const snapshot = await service.loadWorkers({ agentId: input.agentId })
  return snapshot.workers.find((worker) => worker.id === input.workerId) ?? null
}

export function createAssistantService(deps: AssistantServiceDeps): AssistantService {
  const random = deps.random ?? Math.random
  const log = deps.log ?? ((message: string) => console.warn(`[assistant] ${message}`))
  let state = initialState
  let bridge: GatewayBridge | null = null
  let live: GatewayBridge | null = null

  async function controlListedWorker(
    service: Pick<AssistantService, 'loadWorkers'>,
    input: WorkersStopInput,
    action: 'stop' | 'release' | 'rerun',
  ): Promise<WorkersControlResult> {
    const gateway = live
    if (!gateway) return { ok: false, error: 'Not connected to the Gateway' }
    const worker = await findListedWorker(service, input)
    if (!worker) return { ok: false, error: 'Worker not found.' }
    const result = await enqueueWorkerControl(gateway, { agentId: input.agentId, worker, action })
    return result.ok ? { ok: true } : { ok: false, error: result.error }
  }
  let connections = 0
  let attempt = 0
  let cancelRetry: (() => void) | null = null
  let cancelUpgrade: (() => void) | null = null
  let closed = false
  let openKey: string | null = null
  /** The open chat's thread is at the bottom, as the renderer last reported. */
  let following = false
  /**
   * Chats kept live for the life of the app: every chat any window opened. Each pane window has
   * its own renderer store, so opening one chat must never silence another that is still shown.
   */
  const liveChats = new Set<string>()
  /** Per-session `chat.history` cursor. The renderer asks for the previous page; it does not pick offsets. */
  const historyCursor = new Map<string, { nextOffset: number | null; hasMore: boolean }>()
  /** Bumped on every newest-page read so an older page still in flight cannot overwrite that cursor. */
  const historyGen = new Map<string, number>()
  const olderFlight = new Map<string, Promise<SessionHistory>>()
  let messageKeys = new Set<string>()
  const turns = new Map<string, TurnPhase>()
  const newestAt = new Map<string, number>()
  let scopes: readonly string[] = []
  let mode: ConnectMode = 'full'
  let pendingUpgrade: ScopeUpgrade | null = null
  let stopMemoryCleanup: (() => void) | null = null
  const localTitles = new Map<string, string>()
  let cancelRosterDebounce: (() => void) | null = null
  let cancelRosterInterval: (() => void) | null = null
  let rosterRefresh: Promise<void> | null = null
  let rosterRefreshAgain = false
  /** Serializes roster reads so a refresh cannot overwrite a newer full index. */
  let rosterChain: Promise<unknown> = Promise.resolve()

  const enqueueRoster = <T>(task: () => Promise<T>): Promise<T> => {
    const run = rosterChain.then(task, task)
    rosterChain = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  const stopRosterWatch = () => {
    cancelRosterDebounce?.()
    cancelRosterDebounce = null
    cancelRosterInterval?.()
    cancelRosterInterval = null
    rosterRefreshAgain = false
  }

  const ensureMemoryCleanupScheduler = () => {
    stopMemoryCleanup?.()
    // Use the real timer so the assistant test clock is not polluted by the daily ~04:00 job.
    stopMemoryCleanup = startMemoryCleanupScheduler({
      gateway: () => live,
      scopes: () => scopes,
      agentIds: () => [...state.agents.keys()],
      clock: {
        now: () => Date.now(),
        setTimeout: (callback, ms) => {
          const timer = setTimeout(callback, ms)
          return () => clearTimeout(timer)
        },
      },
      onAsk: (agentId, reason) => {
        log(`memory cleanup ask for ${agentId}: ${reason}`)
      },
      onReport: (agentId, line) => {
        log(`memory cleanup ${agentId}: ${line}`)
      },
    })
  }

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
    for (const { sessionKey, signal } of turnSignals(prev, state)) feedTurn(sessionKey, signal)
  }

  /** The user sees a session's new replies: its chat is open at the bottom of a focused window. */
  const beingRead = (sessionKey: string) =>
    following && openKey !== null && chatKey(state, sessionKey) === openKey && deps.isFocused()

  const announce = (sessionKey: string, turn: TurnNotice) => {
    if (closed) return
    const notice = describeNotice(state, sessionKey, turn)
    if (!notice) return
    if (notice.kind === 'reply' && !beingRead(sessionKey)) {
      dispatch({ type: 'unread-reply', sessionKey })
    }
    const shown = gateNotice(notice, {
      settings: deps.noticeSettings(),
      focused: deps.isFocused(),
      openKey,
    })
    if (shown) deps.notifier.show(shown)
  }

  /**
   * A group post that names members: each named bot gets it in its own main chat, in
   * mention order, so it answers with its one memory (spec 0018). The coordinator is
   * not asked, so nothing relays the answer. Every send carries the same post id.
   */
  async function sendDirectGroupPost(
    gateway: GatewayBridge,
    group: GroupPost,
    targets: readonly { agentId: string; sessionKey: string }[],
    files: OutgoingFile[],
    queueMode: SendInput['queueMode'],
  ): Promise<SendResult> {
    const postId = randomUUID()
    const text = withDirectGroupPreamble(group, group.members, postId, group.userText)
    const errors: string[] = []
    let firstRunId: string | null = null
    for (const target of targets) {
      try {
        const ack = await gateway.request('chat.send', {
          sessionKey: target.sessionKey,
          message: text,
          idempotencyKey: `${postId}:${target.agentId}`,
          ...(queueMode ? { queueMode } : {}),
          ...(files.length > 0 ? { attachments: files.map(toAttachment) } : {}),
        })
        const runId = readRunId(ack)
        if (!runId) {
          errors.push(`${target.agentId}: the Gateway did not start a run`)
          continue
        }
        firstRunId ??= runId
        dispatch({
          type: 'run-started',
          runId,
          sessionKey: target.sessionKey,
          at: deps.clock.now(),
        })
      } catch (error) {
        errors.push(`${target.agentId}: ${errorMessage(error)}`)
      }
    }
    if (errors.length > 0 || !firstRunId) {
      return { ok: false, error: errors.join('; ') || 'The Gateway did not start a run' }
    }
    return { ok: true, runId: firstRunId }
  }

  function feedTurn(sessionKey: string, signal: TurnSignal) {
    const before = turns.get(sessionKey) ?? IDLE
    const at = deps.clock.now()
    const { phase, notices } = reduceTurn(before, signal, at)
    if (phase.kind === 'idle') turns.delete(sessionKey)
    else turns.set(sessionKey, phase)
    if (phase.kind === 'settling' && (before.kind !== 'settling' || before.until !== phase.until)) {
      deps.clock.setTimeout(() => feedTurn(sessionKey, { type: 'tick' }), phase.until - at)
    }
    for (const notice of notices) announce(sessionKey, notice)
  }

  const noteNewest = (sessionKey: string, messages: readonly Message[]) => {
    if (messages.length === 0) return
    const timestamps = messages.map((message) => message.timestamp)
    const newest = Math.max(newestAt.get(sessionKey) ?? 0, ...timestamps)
    newestAt.set(sessionKey, newest)
  }

  type FetchedHistory = {
    messages: Message[]
    hasMore: boolean
    nextOffset: number | null
    replace: boolean
  }

  const fetchHistory = async (
    gateway: GatewayBridge,
    sessionKey: string,
    offset?: number,
  ): Promise<FetchedHistory> => {
    const raw = await gateway.request('chat.history', {
      sessionKey,
      limit: HISTORY_LIMIT,
      ...(offset !== undefined ? { offset } : {}),
    })
    const cursor = readHistoryCursor(raw, offset)
    return {
      messages: parseHistory(raw),
      hasMore: cursor.hasMore,
      nextOffset: cursor.nextOffset,
      replace: cursor.windowReset,
    }
  }

  /** Saves the cursor only when no newer tail read started while this page was in flight. */
  const rememberHistory = (sessionKey: string, generation: number, page: FetchedHistory) => {
    if ((historyGen.get(sessionKey) ?? 0) !== generation) return false
    historyCursor.set(sessionKey, { nextOffset: page.nextOffset, hasMore: page.hasMore })
    return true
  }

  /** The newest page. Bumps the generation so a page read that started earlier is discarded. */
  const history = async (gateway: GatewayBridge, sessionKey: string) => {
    const generation = (historyGen.get(sessionKey) ?? 0) + 1
    historyGen.set(sessionKey, generation)
    const page = await fetchHistory(gateway, sessionKey)
    if (rememberHistory(sessionKey, generation, page)) {
      noteNewest(sessionKey, page.messages)
      refreshSessionPreview(sessionKey, page.messages)
    }
    return page
  }

  const toHistory = (page: FetchedHistory): SessionHistory => ({
    messages: page.messages,
    hasMore: page.hasMore,
    ...(page.replace ? { replace: true } : {}),
  })

  async function loadOlderOnce(sessionKey: string): Promise<SessionHistory> {
    const gateway = live
    const generation = historyGen.get(sessionKey) ?? 0
    const saved = historyCursor.get(sessionKey)
    if (!gateway || !saved?.hasMore || saved.nextOffset == null) {
      return { messages: [], hasMore: false }
    }
    const page = await fetchHistory(gateway, sessionKey, saved.nextOffset)
    if (!rememberHistory(sessionKey, generation, page)) {
      return { messages: [], hasMore: historyCursor.get(sessionKey)?.hasMore === true }
    }
    return toHistory(page)
  }
  const refreshSessionPreview = (sessionKey: string, messages: Message[]) => {
    const record = findSession(state, sessionKey)
    if (!record) return
    const preview = sessionPreviewFromMessages(messages)
    if (preview === record.preview) return
    dispatch({
      type: 'session-changed',
      change: {
        kind: 'updated',
        key: sessionKey,
        agentId: record.agentId,
        fields: { preview },
      },
    })
  }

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

  /** Marks a chat read through its newest message, with the routine sessions shown in it. */
  const markRead = async (chat: string) => {
    const gateway = live
    if (!gateway) return
    const shown = [...state.sessions.values()].filter(
      (record) => record.key === chat || chatKey(state, record.key) === chat,
    )
    for (const { key } of shown) {
      dispatch({ type: 'session-read', sessionKey: key, through: newestAt.get(key) ?? null })
    }
    await Promise.all(
      shown
        .filter((record) => record.unread)
        .map(async ({ key }) => {
          try {
            await gateway.request('sessions.patch', { key, unread: false })
          } catch (error) {
            log(`mark read failed: ${errorMessage(error)}`)
          }
        }),
    )
  }

  const readControls = async (
    gateway: GatewayBridge,
    { agentId, sessionKey, refresh }: ControlsTarget,
  ) => {
    const [agents, models, described] = await Promise.all([
      gateway.request('agents.list', {}),
      // A failed list keeps the other controls working; the picker shows the error with Retry.
      gateway
        .request('models.list', refresh ? { agentId, refresh: true } : { agentId }, {
          timeoutMs: MODELS_LIST_TIMEOUT_MS,
        })
        .then(
          (raw): ModelsAnswer => ({ ok: true, raw }),
          (error: unknown): ModelsAnswer => {
            log(`models.list failed: ${errorMessage(error)}`)
            return { ok: false, error: formatGatewayError(error, 'models.list') }
          },
        ),
      sessionKey ? gateway.request('sessions.describe', { key: sessionKey }) : null,
    ])
    return parseControlsView(agents, agentId, models, described)
  }

  const refreshRoutines = async (gateway: GatewayBridge) => {
    const routines = parseRoutines(await gateway.request('cron.list', { includeDisabled: true }))
    dispatch({ type: 'routines-loaded', routines })
    return routines
  }

  const titledAgents = (agents: AgentProfile[]): AgentProfile[] =>
    agents.map((agent) => {
      const fallbackTitle = localTitles.get(agent.id)
      return !agent.title && fallbackTitle ? { ...agent, title: fallbackTitle } : agent
    })

  const loadIndex = (gateway: GatewayBridge) =>
    enqueueRoster(async () => {
      if (live !== gateway) return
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
      if (live !== gateway) return
      dispatch({
        type: 'index-loaded',
        agents: titledAgents(parseAgents(agents)),
        sessions: parseSessions(sessions),
        routines: parseRoutines(routines),
        at: deps.clock.now(),
      })
    })

  /**
   * Re-reads `agents.list` and pushes the sidebar only when the roster changed.
   * One read at a time; a change that arrives mid-read schedules a single follow-up.
   */
  const refreshAgents = (gateway: GatewayBridge): Promise<void> => {
    if (closed || live !== gateway) return Promise.resolve()
    if (rosterRefresh) {
      rosterRefreshAgain = true
      return rosterRefresh
    }
    const run = enqueueRoster(async () => {
      try {
        if (closed || live !== gateway) return
        rosterRefreshAgain = false
        const agents = titledAgents(parseAgents(await gateway.request('agents.list', {})))
        if (closed || live !== gateway) return
        if (sameAgentRoster(state.agents, agents)) return
        for (const id of [...localTitles.keys()]) {
          if (!agents.some((agent) => agent.id === id)) localTitles.delete(id)
        }
        dispatch({ type: 'agents-loaded', agents })
      } catch (error) {
        log(`agents.list refresh failed: ${errorMessage(error)}`)
      } finally {
        rosterRefresh = null
        if (rosterRefreshAgain && !closed && live === gateway) {
          rosterRefreshAgain = false
          void refreshAgents(gateway)
        }
      }
    })
    rosterRefresh = run
    return run
  }

  const scheduleRosterRefresh = (gateway: GatewayBridge) => {
    if (closed || live !== gateway) return
    cancelRosterDebounce?.()
    cancelRosterDebounce = deps.clock.setTimeout(() => {
      cancelRosterDebounce = null
      if (!closed && live === gateway) void refreshAgents(gateway)
    }, AGENT_ROSTER_DEBOUNCE_MS)
  }

  const refreshRosterNow = (gateway: GatewayBridge) => {
    cancelRosterDebounce?.()
    cancelRosterDebounce = null
    void refreshAgents(gateway)
  }

  const armRosterInterval = (gateway: GatewayBridge) => {
    cancelRosterInterval?.()
    cancelRosterInterval = deps.clock.setTimeout(() => {
      cancelRosterInterval = null
      if (closed || live !== gateway) return
      refreshRosterNow(gateway)
      armRosterInterval(gateway)
    }, AGENT_ROSTER_INTERVAL_MS)
  }

  const resolveRoutineSession = async (
    gateway: GatewayBridge,
    id: string,
  ): Promise<OpenRoutineResult> => {
    const routine = state.routines.find((row) => row.id === id)
    if (!routine) return { ok: false, error: `Unknown routine ${id}` }
    if (routine.sessionKey) return { ok: true, sessionKey: routine.sessionKey }

    try {
      const fromRuns = parseRoutineRunSessionKey(
        await gateway.request('cron.runs', { id, scope: 'job', limit: 1 }),
      )
      if (fromRuns) return { ok: true, sessionKey: fromRuns }
    } catch (error) {
      return { ok: false, error: formatGatewayError(error, 'cron.runs') }
    }

    const marker = `:cron:${id}`
    const matched = [...state.sessions.values()].find(
      (session) => session.key.includes(marker) || session.key.endsWith(`:${id}`),
    )
    if (matched) return { ok: true, sessionKey: matched.key }
    return { ok: false, error: 'No session yet for this routine' }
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
      const keys = [...new Set([...liveChats, ...briefings])]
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
        ...keys.map((key) =>
          subscribeMessages(gateway, key).catch((error: unknown) => {
            log(`subscribe failed: ${errorMessage(error)}`)
          }),
        ),
        ...parents.map((key) => loadSubagents(gateway, key)),
      ])
      // Replies sent while no subscription was live reach the renderer only through history.
      const backfill = first ? [...liveChats] : keys
      await Promise.all(
        backfill.map(async (key) => {
          try {
            const page = await history(gateway, key)
            deps.emit({
              type: 'backfill',
              sessionKey: key,
              messages: page.messages,
              hasMore: page.hasMore,
              ...(page.replace ? { replace: true } : {}),
            })
          } catch (error) {
            log(`backfill failed: ${errorMessage(error)}`)
          }
        }),
      )
    } catch (error) {
      log(`sync failed: ${errorMessage(error)}`)
    }
  }

  const onFrame = (frame: EventFrame) => {
    switch (frame.event) {
      // A saved config write (CLI `agents add`, another client). The payload has no roster.
      case 'config.changed':
        if (live) scheduleRosterRefresh(live)
        return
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
        if (openKey && beingRead(change.key)) void markRead(openKey)
        return
      }
      case 'session.message': {
        const parsed = parseSessionMessage(frame.payload)
        if (!parsed) return
        const { sessionKey } = parsed
        for (const message of parsed.messages) emitLiveMessage(sessionKey, message)
        // Live rows alone cannot rebuild a full turn preview; refresh from history when quiet
        // or after a visible assistant reply so snippets never stick on a cron prompt.
        const visibleAssistant = parsed.messages.some(
          (message) =>
            message.role === 'assistant' &&
            (!isSilentAssistantText(message.text) || message.attachments.length > 0),
        )
        if (visibleAssistant || isBriefingSession(sessionKey)) {
          const record = findSession(state, sessionKey)
          if (record && visibleAssistant) {
            const fromLive = sessionPreviewFromMessages(parsed.messages)
            if (fromLive && fromLive !== record.preview) {
              dispatch({
                type: 'session-changed',
                change: {
                  kind: 'updated',
                  key: sessionKey,
                  agentId: record.agentId,
                  fields: { preview: fromLive },
                },
              })
            }
          }
        }
        return
      }
      case 'chat': {
        const event = parseChatEvent(frame.payload)
        if (!event) return
        // After a final message-tool send the Gateway delivers nothing more from the
        // run, so its streamed text would only draft a second copy of the reply.
        if (finalDeliveryRuns.has(event.runId)) {
          if (event.state === 'delta') return
          finalDeliveryRuns.delete(event.runId)
        }
        dispatch({ type: 'chat', event, at: deps.clock.now() })
        // Chat events only update the streaming draft; delivery-mirror / message-tool
        // finals must also land in the transcript as ordinary assistant messages.
        if (event.state === 'final') {
          const promoted = promoteChatFinalMessage(event.message)
          if (promoted) {
            for (const message of parseMessage(promoted, event.sessionKey)) {
              emitLiveMessage(event.sessionKey, message)
            }
          }
        }
        return
      }
      case 'agent':
      case 'session.tool': {
        const agentFrame = parseAgentFrame(frame.payload)
        // Before dispatch, so this frame's own turn end sees the internal cause.
        if (agentFrame?.heartbeat) {
          feedTurn(agentFrame.sessionKey, { type: 'turn-started', cause: 'internal' })
        }
        if (agentFrame) dispatch({ type: 'agent', frame: agentFrame, at: deps.clock.now() })
        trackMessageToolDelivery(frame)
        return
      }
    }
  }
  const pendingMessageSends = new Map<
    string,
    { text: string; toolCallId: string | null; final: boolean; media: AttachmentInfo[] }
  >()
  const liveTurns = new Map<string, ReplyTurn>()
  const finalDeliveryRuns = new Set<string>()

  const emitLiveMessage = (sessionKey: string, message: Message) => {
    if (message.role === 'user') {
      liveTurns.set(sessionKey, new ReplyTurn())
    } else if (message.role === 'assistant' && !isSilentAssistantText(message.text)) {
      let turn = liveTurns.get(sessionKey)
      if (!turn) {
        turn = new ReplyTurn()
        liveTurns.set(sessionKey, turn)
      }
      if (!turn.admit(message.text, message.delivery ?? null)) return
    }
    deps.emit({ type: 'message', sessionKey, message })
    trackLiveMessage(sessionKey, message)
  }

  const trackLiveMessage = (sessionKey: string, message: Message) => {
    noteNewest(sessionKey, [message])
    if (message.role === 'user' || message.role === 'system') {
      feedTurn(sessionKey, {
        type: 'turn-started',
        ...(isSilentNoticeTrigger(message) ? { cause: 'internal' as const } : {}),
      })
    } else if (message.role === 'assistant' && !isWorkerSessionKey(sessionKey)) {
      // A Worker's notice is about its run ending, so its replies never shape one.
      const text =
        message.text.trim() || message.attachments.map((attachment) => attachment.name).join(', ')
      if (!isSilentAssistantText(text)) feedTurn(sessionKey, { type: 'reply', text })
    }
    if (openKey && beingRead(sessionKey)) void markRead(openKey)
  }

  const trackMessageToolDelivery = (frame: EventFrame) => {
    if (!isRecord(frame.payload)) return
    const sessionKey = str(frame.payload.sessionKey)
    const runId = str(frame.payload.runId)
    const data = isRecord(frame.payload.data) ? frame.payload.data : {}
    if (!sessionKey) return

    const toolName = str(data.name)
      ?.replace(/^mcp__.+?__/, '')
      .toLowerCase()
    const toolCallId = str(data.toolCallId)
    const args = data.args ?? data.arguments ?? data.input
    const argsText = readMessageToolSendText(args)
    if (
      (frame.event === 'session.tool' || frame.payload.stream === 'tool') &&
      toolName === 'message' &&
      argsText &&
      runId
    ) {
      pendingMessageSends.set(`${runId}:${toolCallId ?? 'message'}`, {
        text: argsText,
        toolCallId,
        final: isFinalMessageToolSend(args),
        media: readMessageToolMedia(args, sessionKey),
      })
    }

    if (data.phase !== 'result' && data.phase !== 'end') return
    if (toolName && toolName !== 'message') return

    const key = runId ? `${runId}:${toolCallId ?? 'message'}` : null
    const pending = key ? pendingMessageSends.get(key) : undefined
    if (key) pendingMessageSends.delete(key)

    const text =
      readSourceReplyFromToolData(data) ?? (data.isError === true ? null : (pending?.text ?? null))
    if (!text) return
    const final = pending?.final ?? true
    if (final && runId) finalDeliveryRuns.add(runId)
    for (const message of parseMessage(
      sourceReplyAssistantMessage({
        text,
        toolCallId: toolCallId ?? pending?.toolCallId,
        final,
        timestamp: deps.clock.now(),
      }),
    )) {
      const media = message.role === 'assistant' ? (pending?.media ?? []) : []
      emitLiveMessage(sessionKey, { ...message, attachments: [...message.attachments, ...media] })
    }
  }

  function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
  }

  function str(value: unknown): string | null {
    return typeof value === 'string' && value !== '' ? value : null
  }

  const readApprovedScopes = () => deps.approvedScopes?.() ?? null

  const clearUpgradeTimer = () => {
    cancelUpgrade?.()
    cancelUpgrade = null
  }

  const scheduleUpgradeRetry = () => {
    clearUpgradeTimer()
    if (closed || mode !== 'approved' || !pendingUpgrade) return
    cancelUpgrade = deps.clock.setTimeout(() => {
      cancelUpgrade = null
      requestScopeUpgrade()
    }, SCOPE_UPGRADE_RETRY_MS)
  }

  const dropBridge = () => {
    stopMemoryCleanup?.()
    stopMemoryCleanup = null
    stopRosterWatch()
    const stale = bridge
    bridge = null
    live = null
    scopes = []
    stale?.close().catch(() => undefined)
  }

  const retryLater = () => {
    dropBridge()
    cancelRetry = deps.clock.setTimeout(connect, backoffDelay(attempt++, random))
  }

  const fallBackToApproved = (requestId: string | null, approved: readonly string[]) => {
    pendingUpgrade = scopeUpgradeFrom(approved, requestId)
    mode = 'approved'
    attempt = 0
    log(
      `scope upgrade pending (request ${requestId ?? 'unknown'}); connecting with approved scopes`,
    )
    dropBridge()
    connect()
  }

  function requestScopeUpgrade() {
    if (closed || mode !== 'approved') return
    clearUpgradeTimer()
    mode = 'full'
    attempt = 0
    log('retrying full-scope connect for operator.admin')
    dropBridge()
    connect()
  }

  const onStatus = (gateway: GatewayBridge, status: BridgeStatus) => {
    if (status.kind === 'pairing-required') {
      const approved = readApprovedScopes()
      if (mode === 'full' && canFallBackToApprovedScopes(approved)) {
        // Skip the pairing empty state; reconnect with saved scopes instead.
        fallBackToApproved(status.pairing.requestId, approved)
        return
      }
      if (mode === 'approved') {
        // Approved scopes also need pairing (revoked token or first-time race).
        pendingUpgrade = null
        clearUpgradeTimer()
        mode = 'full'
      }
    }

    // Each retry while waiting for approval starts a new bridge; its start must not hide the approve hint.
    const retryStart = status.kind === 'idle' || status.kind === 'connecting'
    if (!(retryStart && state.connection.kind === 'pairing-required')) {
      dispatch({
        type: 'connection',
        connection: toConnection(
          status,
          deps.deviceId,
          status.kind === 'connected' && mode === 'approved' && pendingUpgrade
            ? pendingUpgrade
            : undefined,
        ),
      })
    }
    if (status.kind === 'connected') {
      live = gateway
      scopes = status.scopes
      attempt = 0
      if (mode === 'full') {
        pendingUpgrade = null
        clearUpgradeTimer()
      } else {
        scheduleUpgradeRetry()
      }
      ensureMemoryCleanupScheduler()
      armRosterInterval(gateway)
      void sync(gateway, connections++ === 0)
      return
    }
    stopMemoryCleanup?.()
    stopMemoryCleanup = null
    stopRosterWatch()
    live = null
    scopes = []
    if (status.kind === 'paused' || status.kind === 'pairing-required') retryLater()
  }

  function connect() {
    cancelRetry = null
    if (closed) return
    const approved = mode === 'approved' ? readApprovedScopes() : null
    if (mode === 'approved' && !approved?.length) {
      mode = 'full'
      pendingUpgrade = null
    }
    let gateway: GatewayBridge
    try {
      gateway = deps.createBridge(
        mode === 'approved' && approved?.length ? { scopes: approved } : undefined,
      )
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
      if (previous !== sessionKey) following = false
      if (sessionKey) liveChats.add(sessionKey)
      const gateway = live
      if (!sessionKey || !gateway) return { messages: [], hasMore: false }
      await subscribeMessages(gateway, sessionKey)
      const [page] = await Promise.all([
        history(gateway, sessionKey).then(async (loaded) => {
          await markRead(sessionKey)
          return loaded
        }),
        loadSubagents(gateway, sessionKey),
      ])
      return toHistory(page)
    },
    loadOlder(sessionKey) {
      const running = olderFlight.get(sessionKey)
      if (running) return running
      const job = loadOlderOnce(sessionKey).finally(() => {
        if (olderFlight.get(sessionKey) === job) olderFlight.delete(sessionKey)
      })
      olderFlight.set(sessionKey, job)
      return job
    },
    reading(sessionKey, atBottom) {
      if (sessionKey !== openKey) return
      following = atBottom
      if (beingRead(sessionKey)) void markRead(sessionKey)
    },
    windowFocused() {
      if (openKey && beingRead(openKey)) void markRead(openKey)
      if (live) refreshRosterNow(live)
    },
    async readSession(sessionKey) {
      const gateway = live
      if (!gateway) return { messages: [], hasMore: false }
      const [page] = await Promise.all([
        history(gateway, sessionKey),
        loadSubagents(gateway, sessionKey),
      ])
      return toHistory(page)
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
      let files = input.files
      if (input.replaceId) {
        try {
          const rewound = await gateway.request('sessions.rewind', {
            sessionKey: input.sessionKey,
            entryId: input.replaceId,
          })
          if (files.length === 0) files = parseRewindAttachments(rewound)
        } catch (error) {
          return { ok: false, error: `Couldn’t rewind the chat: ${errorMessage(error)}` }
        }
      }
      const group = input.group
      if (group && !input.replaceId && !input.replyToId) {
        const route = routeGroupPost(
          { sessionKey: input.sessionKey, memberIds: group.memberIds },
          group.members,
          group.userText,
        )
        if (route.kind === 'direct') {
          return sendDirectGroupPost(gateway, group, route.targets, files, input.queueMode)
        }
      }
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
          ...(input.replyToId ? { replyToId: input.replyToId } : {}),
          ...(input.queueMode ? { queueMode: input.queueMode } : {}),
          ...(files.length > 0 ? { attachments: files.map(toAttachment) } : {}),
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
    async react(input) {
      const gateway = live
      if (!gateway) return { ok: false, error: 'Not connected to the Gateway' }
      try {
        const result = await gateway.request('session.reactions.set', {
          sessionKey: input.sessionKey,
          messageId: input.messageId,
          emoji: input.emoji,
          ...(input.remove ? { remove: true } : {}),
        })
        return { ok: true, reactions: parseReactionSet(result) }
      } catch (error) {
        return { ok: false, error: errorMessage(error) }
      }
    },
    async listReactions(sessionKey) {
      const gateway = live
      if (!gateway) return {}
      try {
        return parseReactionList(await gateway.request('session.reactions.list', { sessionKey }))
      } catch (error) {
        log(`reactions unavailable: ${errorMessage(error)}`)
        return {}
      }
    },
    async listNodes() {
      if (!live) throw new Error('Not connected to the Gateway')
      return live.request('node.list', {})
    },
    async sendCompletionNotice(input) {
      const gateway = live
      if (!gateway) return { ok: false, error: 'Not connected to the Gateway' }
      try {
        const ack = await gateway.request('chat.send', {
          sessionKey: input.sessionKey,
          message: input.message,
          idempotencyKey: input.idempotencyKey,
        })
        const runId = readRunId(ack)
        if (runId) {
          dispatch({
            type: 'run-started',
            runId,
            sessionKey: input.sessionKey,
            at: deps.clock.now(),
          })
        }
        return { ok: true }
      } catch (error) {
        return { ok: false, error: errorMessage(error) }
      }
    },
    async loadMemory(agentId) {
      const gateway = live
      if (!gateway) return { error: 'Not connected to the Gateway' }
      if (!agentId) return { error: 'Select an agent to view memory.' }
      try {
        return await loadAgentMemory(gateway, agentId, scopes)
      } catch (error) {
        return { error: errorMessage(error) }
      }
    },
    async loadWorkers(input) {
      const gateway = live
      if (!gateway) {
        return {
          agentId: input.agentId,
          sessionKey: input.sessionKey ?? null,
          workers: [],
          gaps: [],
          fetchedAt: deps.clock.now(),
          error: 'Not connected to the Gateway',
        }
      }
      const nativeSubagents = subagents(state)
        .filter((row) => agentIdFromKey(row.parentSessionKey) === input.agentId)
        .map((row) => ({
          sessionKey: row.sessionKey,
          label: row.label,
          status:
            row.state === 'running'
              ? ('running' as const)
              : row.state === 'error' || row.state === 'aborted'
                ? ('failed' as const)
                : ('done' as const),
          startedAt: new Date(row.startedAt).toISOString(),
          ...(row.endedAt ? { updatedAt: new Date(row.endedAt).toISOString() } : {}),
          ...(row.activity ? { activity: row.activity } : {}),
          parentSessionKey: row.parentSessionKey,
          agentId: input.agentId,
        }))
      try {
        return await loadAgentWorkers(
          gateway,
          input,
          { subagents: nativeSubagents },
          deps.clock.now(),
        )
      } catch (error) {
        return {
          agentId: input.agentId,
          sessionKey: input.sessionKey ?? null,
          workers: [],
          gaps: [],
          fetchedAt: deps.clock.now(),
          error: errorMessage(error),
        }
      }
    },
    loadJobs(input) {
      return this.loadWorkers(input)
    },
    async steerWorker(input) {
      const gateway = live
      if (!gateway) return { ok: false as const, error: 'Not connected to the Gateway' }
      const worker = await findListedWorker(this, input)
      if (!worker) return { ok: false as const, error: 'Worker not found.' }
      const result = await enqueueWorkerControl(gateway, {
        agentId: input.agentId,
        worker,
        action: 'steer',
        text: input.text,
      })
      return result.ok ? { ok: true as const } : { ok: false as const, error: result.error }
    },
    stopWorker(input) {
      return controlListedWorker(this, input, 'stop')
    },
    releaseWorker(input) {
      return controlListedWorker(this, input, 'release')
    },
    rerunWorker(input) {
      return controlListedWorker(this, input, 'rerun')
    },
    async takeControlWorker(input) {
      if (!live) return { ok: false as const, error: 'Not connected to the Gateway' }
      const worker = await findListedWorker(this, input)
      if (!worker) return { ok: false as const, error: 'Worker not found.' }
      if (!worker.capabilities.includes('takeControl') || !worker.attach) {
        return { ok: false as const, error: 'This worker has no terminal to take control of.' }
      }
      return { ok: true as const, attach: worker.attach, where: worker.where }
    },
    async listMemoryByType(agentId, type) {
      const gateway = live
      if (!gateway) return { error: 'Not connected to the Gateway' }
      if (!agentId) return { error: 'Select an agent to view memory.' }
      try {
        return await listMemoryByType(gateway, agentId, type)
      } catch (error) {
        return { error: errorMessage(error) }
      }
    },
    async readMemory(agentId, name) {
      const gateway = live
      if (!gateway) return { error: 'Not connected to the Gateway' }
      if (!agentId) return { error: 'Select an agent to view memory.' }
      if (!name) return { error: 'Missing memory file name.' }
      return readMemoryFile(gateway, agentId, name)
    },
    async deleteMemoryItem(input) {
      const gateway = live
      if (!gateway) {
        return { ok: false, code: 'error', reason: 'Not connected to the Gateway' }
      }
      return deleteMemoryItem(gateway, input, scopes)
    },
    async deleteMemoryType(input) {
      const gateway = live
      if (!gateway) {
        return { ok: false, code: 'error', reason: 'Not connected to the Gateway' }
      }
      return deleteMemoryType(gateway, input, scopes)
    },
    async migrateMemory(agentId) {
      const gateway = live
      if (!gateway) return { error: 'Not connected to the Gateway' }
      if (!agentId) return { error: 'Select an agent to migrate memory.' }
      return migrateAgentMemory(gateway, agentId, scopes)
    },
    async assessMemoryLoading(agentId, activeTask = null) {
      const gateway = live
      if (!gateway) return { error: 'Not connected to the Gateway' }
      if (!agentId) return { error: 'Select an agent to assess memory loading.' }
      return assessAgentLoading(gateway, agentId, activeTask)
    },
    async saveMemory(input) {
      const gateway = live
      if (!gateway) {
        return { ok: false, code: 'error', reason: 'Not connected to the Gateway' }
      }
      const result = await saveAgentMemory(gateway, input, scopes)
      if (result.ok) {
        void checkMemorySizeOnWrite(gateway, input.agentId, {
          onAsk: (reason) => log(`memory size check ${input.agentId}: ${reason}`),
        }).catch((error) => log(`memory size check failed: ${errorMessage(error)}`))
      }
      return result
    },
    async listModelAccounts(agentId) {
      const methods =
        state.connection.kind === 'connected' ? state.connection.methods : ([] as string[])
      return listModelAccounts(live, scopes, methods, agentId)
    },
    async setModelApiKey(input) {
      if (!live) return { ok: false, error: 'Not connected to the Gateway' }
      return setApiKey(live, input)
    },
    async probeModelAccount(input) {
      if (!live) return { ok: false, error: 'Not connected to the Gateway' }
      return probeAccount(live, input)
    },
    async removeModelAccount(input) {
      if (!live) return { ok: false, error: 'Not connected to the Gateway' }
      return removeAccount(live, input)
    },
    async startModelLogin(input) {
      if (!live) return { ok: false, error: 'Not connected to the Gateway' }
      return startLogin(live, input)
    },
    async continueModelLogin(input) {
      if (!live) return { ok: false, error: 'Not connected to the Gateway' }
      return continueLogin(live, input)
    },
    async cancelModelLogin(sessionId) {
      if (!live || sessionId === '') return
      await cancelLogin(live, sessionId)
    },
    async setRoutineEnabled(id, enabled) {
      const gateway = live
      if (!gateway) return { ok: false, error: 'Not connected to the Gateway' }
      try {
        await gateway.request('cron.update', { id, patch: { enabled } })
        await refreshRoutines(gateway)
        return { ok: true }
      } catch (error) {
        return { ok: false, error: formatGatewayError(error, 'cron.update') }
      }
    },
    async updateRoutineSchedule(id, schedule) {
      const gateway = live
      if (!gateway) return { ok: false, error: 'Not connected to the Gateway' }
      const patch = routineSchedulePatch(schedule)
      if (!patch.ok) return { ok: false, error: patch.error }
      try {
        await gateway.request('cron.update', { id, patch: { schedule: patch.schedule } })
        await refreshRoutines(gateway)
        return { ok: true }
      } catch (error) {
        return { ok: false, error: formatGatewayError(error, 'cron.update') }
      }
    },
    async runRoutine(id) {
      const gateway = live
      if (!gateway) return { ok: false, error: 'Not connected to the Gateway' }
      try {
        await gateway.request('cron.run', { id, mode: 'force' })
        await refreshRoutines(gateway).catch((error: unknown) => {
          log(`routine refresh after run failed: ${errorMessage(error)}`)
        })
        return { ok: true }
      } catch (error) {
        return { ok: false, error: formatGatewayError(error, 'cron.run') }
      }
    },
    async openRoutineSession(id) {
      const gateway = live
      if (!gateway) return { ok: false, error: 'Not connected to the Gateway' }
      return resolveRoutineSession(gateway, id)
    },
    async createAgent(input) {
      const gateway = live
      if (!gateway) return { ok: false, error: 'Not connected to the Gateway' }
      const name = input.name.trim()
      if (!name) return { ok: false, error: 'Enter a name for the bot.' }
      const methods =
        state.connection.kind === 'connected' ? state.connection.methods : ([] as string[])
      if (methods.length > 0 && !methods.includes('agents.create')) {
        return { ok: false, error: 'This Gateway does not advertise agents.create.' }
      }
      if (!scopes.includes('operator.admin')) {
        return { ok: false, error: 'Creating a bot needs operator.admin on the Gateway.' }
      }
      const model = input.model?.trim() || null
      const title = input.title?.trim() || null
      const instructions = input.instructions?.trim() || null
      const emoji = input.emoji?.trim() || null
      try {
        const created = await gateway.request('agents.create', {
          name,
          ...(model ? { model } : {}),
          ...(emoji ? { emoji } : {}),
        })
        const agentId =
          isRecord(created) && typeof created.agentId === 'string' && created.agentId.trim() !== ''
            ? created.agentId.trim()
            : null
        if (!agentId) return { ok: false, error: 'The Gateway did not return a bot id.' }
        if (title) {
          localTitles.set(agentId, title)
          await gateway
            .request('agents.files.set', {
              agentId,
              name: 'IDENTITY.md',
              content: `# ${name}\n\n- **Name:** ${name}\n- **Theme:** ${title}\n`,
            })
            .catch((error: unknown) => {
              log(`agents.files.set IDENTITY.md failed: ${errorMessage(error)}`)
            })
        }
        if (instructions) {
          await gateway
            .request('agents.files.set', {
              agentId,
              name: 'AGENTS.md',
              content: `${instructions}\n`,
            })
            .catch((error: unknown) => {
              log(`agents.files.set AGENTS.md failed: ${errorMessage(error)}`)
            })
        }
        log(`created agent ${agentId}`)
        await loadIndex(gateway)
        return { ok: true, agentId }
      } catch (error) {
        return { ok: false, error: formatGatewayError(error, 'agents.create') }
      }
    },
    async deleteAgent(agentId) {
      const gateway = live
      if (!gateway) return { ok: false, error: 'Not connected to the Gateway' }
      if (!agentId.trim()) return { ok: false, error: 'Pick a bot to delete.' }
      const profile = state.agents.get(agentId)
      if (!profile) return { ok: false, error: 'Unknown bot.' }
      if (profile.isDefault) return { ok: false, error: 'The default bot cannot be deleted.' }
      if (!scopes.includes('operator.admin')) {
        return { ok: false, error: 'Deleting a bot needs operator.admin on the Gateway.' }
      }
      try {
        await gateway.request('agents.delete', { agentId })
        localTitles.delete(agentId)
        log(`deleted agent ${agentId}`)
        await loadIndex(gateway)
        return { ok: true }
      } catch (error) {
        return { ok: false, error: formatGatewayError(error, 'agents.delete') }
      }
    },
    async createGroupSession(input) {
      const gateway = live
      if (!gateway) return { ok: false, error: 'Not connected to the Gateway' }
      const methods =
        state.connection.kind === 'connected' ? state.connection.methods : ([] as string[])
      if (!methods.includes('sessions.create')) {
        return { ok: false, error: 'This Gateway does not advertise sessions.create.' }
      }
      try {
        await gateway.request('sessions.create', {
          key: input.sessionKey,
          agentId: input.agentId,
          label: input.label,
          displayName: input.label,
        })
        await loadIndex(gateway)
        return { ok: true, sessionKey: input.sessionKey }
      } catch (error) {
        return { ok: false, error: formatGatewayError(error, 'sessions.create') }
      }
    },
    async deleteGroupSession(sessionKey) {
      const gateway = live
      if (!gateway) return { ok: false, error: 'Not connected to the Gateway' }
      const methods =
        state.connection.kind === 'connected' ? state.connection.methods : ([] as string[])
      if (!methods.includes('sessions.delete')) {
        return { ok: false, error: 'This Gateway does not advertise sessions.delete.' }
      }
      try {
        await gateway.request('sessions.delete', { key: sessionKey })
        await loadIndex(gateway)
        return { ok: true }
      } catch (error) {
        return { ok: false, error: formatGatewayError(error, 'sessions.delete') }
      }
    },
    async setSessionLabel(sessionKey, label) {
      const gateway = live
      if (!gateway) return { ok: false, error: 'Not connected to the Gateway' }
      try {
        await gateway.request('sessions.patch', { key: sessionKey, label })
        await loadIndex(gateway)
        return { ok: true }
      } catch (error) {
        return { ok: false, error: formatGatewayError(error, 'sessions.patch') }
      }
    },
    async agentToAgentPolicy() {
      const methods =
        state.connection.kind === 'connected' ? state.connection.methods : ([] as string[])
      return fetchAgentToAgentPolicy(live, scopes, methods)
    },
    async enableAgentToAgent() {
      const methods =
        state.connection.kind === 'connected' ? state.connection.methods : ([] as string[])
      return enableAgentToAgentOnGateway(live, scopes, methods)
    },
    async modelChains() {
      const methods =
        state.connection.kind === 'connected' ? state.connection.methods : ([] as string[])
      return listModelChains(live, scopes, methods)
    },
    async saveModelChain(input) {
      const methods =
        state.connection.kind === 'connected' ? state.connection.methods : ([] as string[])
      const result = await saveModelChain(live, scopes, methods, input)
      // The bot list carries each bot's model, so reload it after a save.
      if (result.ok && live) await loadIndex(live).catch(() => undefined)
      return result
    },
    async accountCapabilities() {
      const defaultAgent = [...state.agents.values()].find((profile) => profile.isDefault)
      return fetchAccountCapabilities(live, defaultAgent?.id ?? null)
    },
    requestScopeUpgrade,
    reconnect() {
      if (closed) return
      cancelRetry?.()
      cancelRetry = null
      clearUpgradeTimer()
      mode = 'full'
      pendingUpgrade = null
      dropBridge()
      attempt = 0
      state = initialState
      openKey = null
      following = false
      turns.clear()
      newestAt.clear()
      liveChats.clear()
      messageKeys = new Set()
      deps.emit({ type: 'index', index: toIndex(state) })
      connect()
    },
    async close() {
      closed = true
      cancelRetry?.()
      clearUpgradeTimer()
      stopRosterWatch()
      const gateway = bridge
      bridge = null
      live = null
      scopes = []
      pendingUpgrade = null
      await gateway?.close()
    },
  }
}
