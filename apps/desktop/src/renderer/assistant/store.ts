import type {
  ModelChainsView,
  SaveModelChainInput,
  SaveModelChainResult,
} from '../../shared/model-chains'
import {
  firstUnreadAfterSeq,
  isGatewayMessageId,
  isHistoricalMaruChat,
  isSilentAssistantText,
  mainSessionKey,
  type Agent,
  type GroupPost,
  type AssistantApi,
  type AssistantIndex,
  type AssistantPush,
  type ChatQueueMode,
  type CreateAgentInput,
  type CreateAgentResult,
  type DeleteAgentResult,
  type Message,
  type OpenRoutineResult,
  type OutgoingFile,
  type ReplyRef,
  type Routine,
  type RoutineActionResult,
  type RoutineDraftInput,
  type RoutineEditInput,
  type RoutineScheduleInput,
  type Run,
  type SendResult,
  type Session,
  type SessionHistory,
  type Subagent,
} from '../../shared/assistant'
import { asSessionHistory, prependOlderMessages } from './olderHistory'
import type { AccountCapabilities } from '../../shared/account-capabilities'
import {
  hasLeadingMidTurnReplies,
  mergeGroupThread,
  readDirectGroupMarker,
  stripGroupPreamble,
} from '../../shared/groupRouting'
import { parseGroupSessionKey } from '../../shared/groups'
import { agentAppearanceStore } from './agentAppearance'
import { withGroupPreamble } from './groupPreamble'
import { showToast } from './toasts'
import {
  followServerTeams,
  getBotGroup,
  getBotGroupBySessionKey,
  subscribeBotGroups,
} from './groups'
import {
  isServerTeam,
  mergeTeamThread,
  type SaveTeamInput,
  type TeamResult,
} from '../../shared/teams'
import type {
  ControlsTarget,
  ControlsView,
  PatchResult,
  SessionSettings,
  SettingsPatch,
} from '../../shared/session-settings'
import { PERMISSION_COPY } from '../../shared/session-settings'
import { isImageFile, mimeTypeOfFile } from './attachmentModel'
import { lastPrompt, promptFor, quoteMarkdown, truncateAt } from './messages'
import {
  createLocalReactionStore,
  LOCAL_ONLY_REASON,
  localEmojis,
  markLocalOnly,
  mergeReactions,
  toggleReaction,
  type LocalReactionStore,
  type ReactionView,
  type SessionReactions,
} from './reactions'
import {
  agentRoutineSessions,
  diffRoutineEvents,
  mergeConversationFeed,
  routineRunsFromSession,
  settingsChangeEvent,
  type ConversationItem,
  type LocalSystemEvent,
} from './conversationFeed'
import {
  buildTimeline,
  firstUnreadId,
  type Delivery,
  type GroupThread,
  type TimelineEntry,
  type TimelineItem,
} from './timeline'
import { clearAgentOrder, loadAgentOrder, saveAgentOrder } from './agentOrder'
import { clearHiddenAgent, isHidden, hideAgent } from './hiddenAgents'
import { runOptimisticMutation } from './optimisticMutation'
import {
  addPlaceholder,
  addRemovedAgent,
  clearPlaceholder,
  emptyOptimistic,
  isPending,
  makePlaceholderAgent,
  pendingAgentKey,
  pendingPlaceholderKey,
  pendingRoutineKey,
  projectIndex,
  reconcileOverlay,
  setRoutineOptimistic,
  type OptimisticOverlay,
} from './optimisticOverlay'
import { clearPinnedAgent, isPinned, pinAgent } from './pinnedAgents'

/** Where the NEW divider goes, frozen when an unread session is opened. */
export type UnreadMark =
  | { kind: 'none' }
  | { kind: 'pending'; lastReadAt: number | null; readSeq?: number }
  | { kind: 'at'; messageId: string }

/** A draft session has a minted key but does not exist on the Gateway until its first send succeeds. */
export type OpenSession =
  { kind: 'existing'; key: string; unread: UnreadMark } | { kind: 'draft'; key: string }

/**
 * A null agent session is a new empty chat. The bot's main conversation also shows its
 * routine result cards (spec 0018). Groups open a dedicated Gateway session owned by the
 * coordinator (phase 3).
 */
export type View =
  | { kind: 'agent'; agentId: string; session: OpenSession | null }
  | { kind: 'group'; groupId: string; coordinatorId: string; session: OpenSession }

export type RailTab = 'workers' | 'jobs' | 'memory' | 'activity' | 'runs'

/** Spec 0021 replaces Activity/Runs/Jobs with Workers; keep old ids as aliases when restoring state. */
export function normalizeRailTab(tab: string): RailTab {
  if (tab === 'activity' || tab === 'runs' || tab === 'jobs' || tab === 'workers') return 'workers'
  if (tab === 'memory') return 'memory'
  return 'workers'
}

/** The right rail. `child` is the subagent session open full-height in the rail. */
export type Rail = { open: boolean; tab: RailTab; child: string | null }

export type Transcript =
  | { status: 'loading' }
  | { status: 'ready'; messages: Message[] }
  | { status: 'failed'; error: string }

/** What the composer of a session is doing besides writing a new message. */
export type ComposeIntent =
  | { kind: 'reply'; sessionKey: string; reply: ReplyRef }
  | { kind: 'edit'; sessionKey: string; message: Message }

export type AssistantState = {
  index: AssistantIndex
  runs: Record<string, Run>
  /** sessionKey to the runId whose draft the conversation shows. */
  streaming: Record<string, string>
  /** Child sessions by their session key. */
  subagents: Record<string, Subagent>
  transcripts: Record<string, Transcript>
  /**
   * Chats with a `chat.history` read in flight, and the live rows that arrived
   * since the first of those reads started. The history response may predate
   * them, so they are merged on top of it instead of being overwritten.
   */
  historyReads: Record<string, { pending: number; live: Message[] }>
  /**
   * Whether a Gateway chat has an older page. Absent until a read reports
   * `hasMore`. `epoch` advances on each newest-page read so a page that was
   * already in flight is dropped instead of prepended onto the new tail.
   */
  historyPaging: Record<string, { older: 'more' | 'start' | 'loading'; epoch: number }>
  /**
   * Member main sessions currently loading older pages (at most 3) to locate
   * the group marker for leading mid-turn assistant replies.
   */
  memberMarkerSearch: Record<string, boolean>
  outbox: Record<string, TimelineEntry[]>
  view: View | null
  rail: Rail
  /** Reactions per session. */
  reactions: Record<string, SessionReactions>
  compose: ComposeIntent | null
  /**
   * Topic dividers from New chat (spec 0018): timestamps per session key.
   * Local only; not a Gateway session.
   */
  topicDividers: Record<string, number[]>
  /**
   * Maru-side system events (routine lifecycle, settings changes) merged into
   * each bot's main conversation. Not written to the Gateway transcript.
   */
  localEvents: LocalSystemEvent[]
  /** Bumps when appending local events so ids stay unique in-session. */
  localEventSeq: number
  /** In-flight Gateway mutation overlays (spec 0023). */
  optimistic: OptimisticOverlay
  rosterOrder: string[]
  chatActivity: Record<string, number>
}

export type LocalEvent =
  | { type: 'snapshot'; index: AssistantIndex; runs: Run[]; subagents: Subagent[] }
  | { type: 'snapshot-failed'; error: string }
  | { type: 'select-agent'; agentId: string }
  | { type: 'select-group'; groupId: string; coordinatorId: string; sessionKey: string }
  | { type: 'select-session'; sessionKey: string }
  | { type: 'new-topic'; agentId: string }
  | { type: 'rail-open'; open: boolean }
  | { type: 'rail-tab'; tab: RailTab }
  /** Opens a subagent in the rail, or goes back to the list with null. */
  | { type: 'select-subagent'; sessionKey: string | null }
  | { type: 'transcript'; sessionKey: string; transcript: Transcript; hasMore?: boolean }
  | { type: 'history-requested'; sessionKey: string }
  | { type: 'history-stale'; sessionKey: string }
  | {
      type: 'history'
      sessionKey: string
      transcript: Transcript
      hasMore?: boolean
      /** Preserves live messages strictly newer than the fetched tail on member refreshes. */
      keepNewerLive?: boolean
    }
  | { type: 'member-marker-search'; sessionKey: string; active: boolean }
  | { type: 'history-older-requested'; sessionKey: string }
  | {
      type: 'history-older'
      sessionKey: string
      messages: Message[]
      hasMore: boolean
      replace?: boolean
    }
  | { type: 'history-older-failed'; sessionKey: string }
  | { type: 'outbox-add'; sessionKey: string; message: Message }
  | { type: 'outbox-settled'; sessionKey: string; messageId: string; delivery: Delivery }
  | { type: 'reactions-loaded'; sessionKey: string; reactions: SessionReactions }
  | { type: 'reactions-set'; sessionKey: string; messageId: string; views: ReactionView[] }
  /** Starts a reply or an edit in the composer, or ends it with null. */
  | { type: 'compose'; intent: ComposeIntent | null }
  /** Drops a message and everything after it, mirroring `sessions.rewind`. */
  | { type: 'truncate'; sessionKey: string; messageId: string }
  /** Appends Maru-side system events into the conversation merge. */
  | { type: 'local-events'; events: LocalSystemEvent[] }
  /** Replaces the optimistic overlay (spec 0023). */
  | { type: 'optimistic'; optimistic: OptimisticOverlay }

export type StoreEvent = AssistantPush | LocalEvent

const MAX_FINISHED_RUNS = 50
const MAX_LOCAL_EVENTS = 200
const MAX_MEMBER_OLDER_PAGES = 3
const LIVE_DUPLICATE_WINDOW_MS = 10_000

export const initialState: AssistantState = {
  index: { connection: { kind: 'connecting' }, agents: [], sessions: [], routines: [] },
  runs: {},
  streaming: {},
  subagents: {},
  transcripts: {},
  historyReads: {},
  historyPaging: {},
  memberMarkerSearch: {},
  outbox: {},
  view: null,
  rail: { open: true, tab: 'workers', child: null },
  reactions: {},
  compose: null,
  topicDividers: {},
  localEvents: [],
  localEventSeq: 0,
  optimistic: emptyOptimistic,
  rosterOrder: [],
  chatActivity: {},
}

function byNewest(a: Session, b: Session): number {
  return b.updatedAt - a.updatedAt
}

function omit<T>(record: Record<string, T>, key: string): Record<string, T> {
  if (!(key in record)) return record
  return Object.fromEntries(Object.entries(record).filter(([candidate]) => candidate !== key))
}

/** Upserts by id; a delivered reply also replaces its live copy, which had a fallback id. */
function upsertMessages(existing: Message[], incoming: Message[]): Message[] {
  const byId = new Map(existing.map((message) => [message.id, message]))
  for (const message of incoming) {
    const callId = message.delivery?.toolCallId
    if (callId) {
      for (const [id, prior] of byId) {
        if (prior.delivery?.toolCallId === callId) byId.delete(id)
      }
    }
    byId.set(message.id, message)
  }
  return [...byId.values()].sort((a, b) => a.timestamp - b.timestamp)
}

function withLiveRows(state: AssistantState, sessionKey: string, rows: Message[]): AssistantState {
  const reads = state.historyReads[sessionKey]
  if (!reads) return state
  return {
    ...state,
    historyReads: {
      ...state.historyReads,
      [sessionKey]: { ...reads, live: [...reads.live, ...rows] },
    },
  }
}

/** Records a newest-page answer. `hasMore` omitted leaves paging unknown (no marker, no load). */
function withOlderPage(
  state: AssistantState,
  sessionKey: string,
  hasMore: boolean | undefined,
): AssistantState {
  if (hasMore === undefined) return state
  const current = state.historyPaging[sessionKey]
  return {
    ...state,
    historyPaging: {
      ...state.historyPaging,
      [sessionKey]: { older: hasMore ? 'more' : 'start', epoch: (current?.epoch ?? 0) + 1 },
    },
  }
}

/** Clears a finished older-page read without advancing the tail epoch. */
function settleOlderPage(
  state: AssistantState,
  sessionKey: string,
  hasMore: boolean,
): AssistantState {
  const current = state.historyPaging[sessionKey]
  if (!current) return state
  return {
    ...state,
    historyPaging: {
      ...state.historyPaging,
      [sessionKey]: { older: hasMore ? 'more' : 'start', epoch: current.epoch },
    },
  }
}

function dropMatchedOutbox(
  outbox: AssistantState['outbox'],
  sessionKey: string,
  userTexts: readonly string[],
): AssistantState['outbox'] {
  if (userTexts.length === 0) return outbox
  const pending = outbox[sessionKey]
  if (!pending?.length) return outbox
  const remaining = [...pending]
  for (const text of userTexts) {
    const match = remaining.findIndex(
      (entry) =>
        entry.delivery.state !== 'failed' && stripGroupPreamble(entry.message.text) === text,
    )
    if (match >= 0) remaining.splice(match, 1)
  }
  if (remaining.length === pending.length) return outbox
  return remaining.length ? { ...outbox, [sessionKey]: remaining } : omit(outbox, sessionKey)
}

/**
 * Drops optimistic user messages once a stored or direct copy appears, stripping
 * `[Maru group: …]` and `[Maru group direct: …]` preambles before comparing.
 * When `crossSession` is true, a direct group post landing on a member's `main`
 * session also clears the matching optimistic entry from that group's outbox.
 */
function reconcileOutbox(
  outbox: AssistantState['outbox'],
  sessionKey: string,
  incoming: Message[],
  options: { crossSession?: boolean; previousIds?: ReadonlySet<string> } = {},
): AssistantState['outbox'] {
  const userMessages = incoming.filter((message) => message.role === 'user')
  if (userMessages.length === 0) return outbox

  let next = dropMatchedOutbox(
    outbox,
    sessionKey,
    userMessages.map((message) => stripGroupPreamble(message.text)),
  )

  if (options.crossSession === false) return next

  const fresh = userMessages
    .filter((message) => !options.previousIds?.has(message.id))
    .map((message) => message.text)
  for (const outboxKey of Object.keys(next)) {
    const team = getBotGroupBySessionKey(outboxKey)
    if (!isServerTeam(team) || !team.memberIds.some((id) => mainSessionKey(id) === sessionKey)) {
      continue
    }
    next = dropMatchedOutbox(next, outboxKey, fresh)
  }

  const bySlug = new Map<string, string[]>()
  for (const message of userMessages) {
    if (options.previousIds?.has(message.id)) continue
    const marker = readDirectGroupMarker(message.text)
    if (!marker) continue
    const list = bySlug.get(marker.slug)
    if (list) list.push(marker.userText)
    else bySlug.set(marker.slug, [marker.userText])
  }
  if (bySlug.size === 0) return next

  for (const outboxKey of Object.keys(next)) {
    if (outboxKey === sessionKey) continue
    const slug = parseGroupSessionKey(outboxKey)?.slug
    if (!slug) continue
    const texts = bySlug.get(slug)
    if (texts) next = dropMatchedOutbox(next, outboxKey, texts)
  }
  return next
}

/** Keeps live messages strictly newer than a fetched tail when a refresh raced ahead of persistence. */
function mergeNewerLiveMessages(
  previous: readonly Message[],
  fetched: readonly Message[],
): Message[] {
  if (previous.length === 0) return [...fetched]
  const maxFetched = fetched.reduce(
    (max, message) => Math.max(max, message.timestamp),
    Number.NEGATIVE_INFINITY,
  )
  const kept = previous.filter(
    (message) =>
      message.timestamp > maxFetched &&
      !fetched.some(
        (candidate) =>
          candidate.id === message.id ||
          (candidate.role === message.role &&
            candidate.text === message.text &&
            Math.abs(candidate.timestamp - message.timestamp) <= LIVE_DUPLICATE_WINDOW_MS),
      ),
  )
  return kept.length > 0 ? upsertMessages([...fetched], kept) : [...fetched]
}

function pruneRuns(runs: Record<string, Run>): Record<string, Run> {
  const finished = Object.values(runs).filter((run) => run.state !== 'running')
  if (finished.length <= MAX_FINISHED_RUNS) return runs
  const stale = new Set(
    finished
      .sort((a, b) => (b.endedAt ?? b.startedAt) - (a.endedAt ?? a.startedAt))
      .slice(MAX_FINISHED_RUNS)
      .map((run) => run.runId),
  )
  return Object.fromEntries(Object.entries(runs).filter(([runId]) => !stale.has(runId)))
}

function applyRun(state: AssistantState, run: Run): AssistantState {
  const runs = pruneRuns({ ...state.runs, [run.runId]: run })
  let streaming = state.streaming
  if (run.state === 'running') streaming = { ...streaming, [run.sessionKey]: run.runId }
  else if (streaming[run.sessionKey] === run.runId) streaming = omit(streaming, run.sessionKey)
  return { ...state, runs, streaming }
}

function applySubagent(state: AssistantState, subagent: Subagent): AssistantState {
  return { ...state, subagents: { ...state.subagents, [subagent.sessionKey]: subagent } }
}

function resolveMark(mark: UnreadMark, transcript: Transcript | undefined): UnreadMark {
  if (mark.kind !== 'pending' || transcript?.status !== 'ready') return mark
  const messageId =
    mark.readSeq === undefined
      ? firstUnreadId(transcript.messages, mark.lastReadAt)
      : firstUnreadAfterSeq(transcript.messages, mark.readSeq)
  return messageId ? { kind: 'at', messageId } : { kind: 'none' }
}

function openExisting(state: AssistantState, session: Session): OpenSession {
  const mark: UnreadMark = !session.unread
    ? { kind: 'none' }
    : session.readSeq === undefined
      ? { kind: 'pending', lastReadAt: session.readThrough }
      : { kind: 'pending', lastReadAt: null, readSeq: session.readSeq }
  return {
    kind: 'existing',
    key: session.key,
    unread: resolveMark(mark, state.transcripts[session.key]),
  }
}

function openKnownSession(state: AssistantState, key: string): OpenSession {
  const session = state.index.sessions.find((candidate) => candidate.key === key)
  if (session) return openExisting(state, session)
  return { kind: 'existing', key, unread: { kind: 'none' } }
}

function agentView(state: AssistantState, agentId: string): View {
  return { kind: 'agent', agentId, session: openKnownSession(state, mainSessionKey(agentId)) }
}

function defaultView(state: AssistantState): View | null {
  const agent = state.index.agents.find((candidate) => candidate.isDefault) ?? state.index.agents[0]
  return agent ? agentView(state, agent.id) : null
}

function agentIdFromKey(sessionKey: string): string | null {
  return /^agent:([^:]+):/.exec(sessionKey)?.[1] ?? null
}

function groupView(
  state: AssistantState,
  groupId: string,
  coordinatorId: string,
  sessionKey: string,
): View {
  const session = state.index.sessions.find((candidate) => candidate.key === sessionKey)
  return {
    kind: 'group',
    groupId,
    coordinatorId,
    session: session
      ? openExisting(state, session)
      : { kind: 'existing', key: sessionKey, unread: { kind: 'none' } },
  }
}

function sessionView(state: AssistantState, sessionKey: string): View | null {
  const session = state.index.sessions.find((candidate) => candidate.key === sessionKey)
  if (session?.briefing) return agentView(state, session.agentId)
  if (session) {
    return { kind: 'agent', agentId: session.agentId, session: openExisting(state, session) }
  }
  const agentId = agentIdFromKey(sessionKey)
  if (!agentId) return state.view
  return {
    kind: 'agent',
    agentId,
    session: { kind: 'existing', key: sessionKey, unread: { kind: 'none' } },
  }
}

function appendLocalEvents(
  state: AssistantState,
  events: readonly LocalSystemEvent[],
): AssistantState {
  if (events.length === 0) return state
  const localEvents = [...state.localEvents, ...events].slice(-MAX_LOCAL_EVENTS)
  return { ...state, localEvents }
}

function nextRosterOrder(previous: readonly string[], agents: readonly { id: string }[]): string[] {
  if (previous.length === 0) return agents.map((agent) => agent.id)
  const incoming = new Set(agents.map((agent) => agent.id))
  const kept = previous.filter((id) => incoming.has(id))
  const seen = new Set(kept)
  for (const agent of agents) {
    if (seen.has(agent.id)) continue
    kept.push(agent.id)
    seen.add(agent.id)
  }
  return kept
}

function isSidebarChat(message: Message): boolean {
  if (message.display === false) return false
  if (message.provenance?.kind === 'internal_system') return false
  if (message.role === 'user') return true
  if (message.role !== 'assistant') return false
  if (message.attachments.length > 0) return true
  return !isSilentAssistantText(message.text)
}

function noteChatActivity(
  state: AssistantState,
  sessionKey: string,
  message: Message,
): AssistantState {
  const agentId = agentIdFromKey(sessionKey)
  if (!agentId || sessionKey !== mainSessionKey(agentId) || !isSidebarChat(message)) return state
  const activity = state.chatActivity ?? {}
  const previous = activity[agentId] ?? 0
  if (message.timestamp <= previous) return state
  return { ...state, chatActivity: { ...activity, [agentId]: message.timestamp } }
}

function withRoutineDiffs(state: AssistantState, nextIndex: AssistantIndex): AssistantState {
  // Skip the first cron.list snapshot so reconnect does not spam "Routine created".
  if (state.index.routines.length === 0) {
    return { ...state, index: nextIndex }
  }
  const at = Date.now()
  const seq = state.localEventSeq + 1
  const gateway = (routine: Routine) => routine.backend !== 'maru-server'
  const events = diffRoutineEvents(
    state.index.routines.filter(gateway),
    nextIndex.routines.filter(gateway),
    at,
    `idx-${String(seq)}`,
  )
  return appendLocalEvents({ ...state, index: nextIndex, localEventSeq: seq }, events)
}

function withLoading(
  transcripts: AssistantState['transcripts'],
  sessionKey: string,
): AssistantState['transcripts'] {
  return transcripts[sessionKey]
    ? transcripts
    : { ...transcripts, [sessionKey]: { status: 'loading' } }
}

/** The rail only shows a child while its parent is the open session. */
function withView(state: AssistantState, view: View | null): AssistantState {
  let { transcripts, rail } = state
  const entering = view?.session
  if (entering?.kind === 'draft' && !transcripts[entering.key]) {
    transcripts = { ...transcripts, [entering.key]: { status: 'ready', messages: [] } }
  } else if (entering) {
    transcripts = withLoading(transcripts, entering.key)
  }
  const child = rail.child ? state.subagents[rail.child] : undefined
  if (rail.child && child?.parentSessionKey !== entering?.key) rail = { ...rail, child: null }
  const compose = state.compose?.sessionKey === entering?.key ? state.compose : null
  return { ...state, view, transcripts, rail, compose }
}

function selectSubagent(state: AssistantState, sessionKey: string | null): AssistantState {
  // Subagents live under Activity in M2; the conversation still opens full-height in the rail.
  const rail: Rail = { open: true, tab: 'workers', child: sessionKey }
  const parent = sessionKey ? state.subagents[sessionKey]?.parentSessionKey : undefined
  const viewed =
    parent && parent !== openSessionKey(state) ? withView(state, sessionView(state, parent)) : state
  return {
    ...viewed,
    rail,
    transcripts: sessionKey ? withLoading(viewed.transcripts, sessionKey) : viewed.transcripts,
  }
}

function mapViewSession(
  view: View | null,
  map: (session: OpenSession) => OpenSession,
): View | null {
  if (!view?.session) return view
  const session = map(view.session)
  return session === view.session ? view : { ...view, session }
}

function indexWithConnection(state: AssistantState, error: string): AssistantIndex {
  return {
    ...state.index,
    connection: { kind: 'unavailable', problem: { code: 'app-error', detail: error } },
  }
}

/** Effective index after optimistic overlays (spec 0023). */
export function selectIndex(state: AssistantState): AssistantIndex {
  return projectIndex(state.index, state.optimistic ?? emptyOptimistic)
}

function viewAgentId(view: View | null): string | null {
  if (!view) return null
  if (view.kind === 'agent') return view.agentId
  if (view.kind === 'group') return view.coordinatorId
  return null
}

/** Drop the open conversation when its bot is optimistically gone. */
function withOptimisticView(state: AssistantState, optimistic: OptimisticOverlay): AssistantState {
  const next = { ...state, optimistic }
  const projected = projectIndex(state.index, optimistic)
  const agentId = viewAgentId(next.view)
  const stale =
    next.view !== null &&
    (projected.agents.length === 0 ||
      (agentId !== null &&
        !projected.agents.some((agent) => agent.id === agentId) &&
        !agentId.startsWith('pending:')))
  if (next.view && !stale) return next
  const fallback = {
    ...next,
    index: state.index,
    optimistic,
  }
  return withView(fallback, defaultView({ ...fallback, index: projected }))
}

export function applyPush(state: AssistantState, event: StoreEvent): AssistantState {
  switch (event.type) {
    case 'index': {
      const optimistic = reconcileOverlay(state.optimistic, event.index)
      const rosterOrder = nextRosterOrder(state.rosterOrder ?? [], event.index.agents)
      const next = withRoutineDiffs({ ...state, optimistic, rosterOrder }, event.index)
      const projected = projectIndex(event.index, optimistic)
      const agentId = viewAgentId(next.view)
      const stale =
        next.view !== null &&
        (projected.agents.length === 0 ||
          (agentId !== null && !projected.agents.some((agent) => agent.id === agentId)))
      return next.view && !stale ? next : withView(next, defaultView({ ...next, index: projected }))
    }
    case 'optimistic':
      return withOptimisticView(state, event.optimistic)
    case 'snapshot': {
      const indexed = applyPush(state, { type: 'index', index: event.index })
      return event.subagents.reduce(applySubagent, event.runs.reduce(applyRun, indexed))
    }
    case 'snapshot-failed':
      return { ...state, index: indexWithConnection(state, event.error) }
    case 'run':
      return applyRun(state, event.run)
    case 'subagent':
      return applySubagent(state, event.subagent)
    case 'message': {
      const noted = noteChatActivity(state, event.sessionKey, event.message)
      const transcript = noted.transcripts[event.sessionKey]
      const transcripts =
        transcript?.status === 'ready'
          ? {
              ...noted.transcripts,
              [event.sessionKey]: {
                status: 'ready' as const,
                messages: upsertMessages(transcript.messages, [event.message]),
              },
            }
          : noted.transcripts
      return {
        ...withLiveRows(noted, event.sessionKey, [event.message]),
        transcripts,
        outbox: reconcileOutbox(noted.outbox, event.sessionKey, [event.message], {
          crossSession: transcript?.status === 'ready',
        }),
        streaming:
          event.message.role === 'assistant'
            ? omit(noted.streaming, event.sessionKey)
            : noted.streaming,
      }
    }
    case 'backfill': {
      const transcript = state.transcripts[event.sessionKey]
      const base = withLiveRows(state, event.sessionKey, event.messages)
      if (transcript?.status !== 'ready') {
        return withOlderPage(base, event.sessionKey, event.hasMore)
      }
      const previousIds = new Set(transcript.messages.map((message) => message.id))
      const reads = base.historyReads[event.sessionKey]
      const messages = event.replace
        ? upsertMessages(event.messages, reads?.live ?? [])
        : upsertMessages(transcript.messages, event.messages)
      return withOlderPage(
        {
          ...base,
          transcripts: {
            ...state.transcripts,
            [event.sessionKey]: { status: 'ready', messages },
          },
          outbox: reconcileOutbox(state.outbox, event.sessionKey, event.messages, { previousIds }),
        },
        event.sessionKey,
        event.hasMore,
      )
    }
    case 'open-session':
    case 'select-session':
      return withView(state, sessionView(state, event.sessionKey))
    case 'select-agent':
      return withView(state, agentView(state, event.agentId))
    case 'select-group':
      return withView(state, groupView(state, event.groupId, event.coordinatorId, event.sessionKey))
    case 'new-topic': {
      // When already in a group, keep the group view and only stamp a topic divider.
      const next =
        state.view?.kind === 'group' ? state : withView(state, agentView(state, event.agentId))
      const key = openSessionKey(next)
      if (!key) return next
      const stamp = Date.now()
      const prior = next.topicDividers[key] ?? []
      if (prior.at(-1) === stamp) return next
      return {
        ...next,
        topicDividers: { ...next.topicDividers, [key]: [...prior, stamp] },
      }
    }
    case 'local-events':
      return appendLocalEvents(
        { ...state, localEventSeq: state.localEventSeq + event.events.length },
        event.events,
      )
    case 'rail-open':
      return { ...state, rail: { ...state.rail, open: event.open } }
    case 'rail-tab':
      return { ...state, rail: { ...state.rail, open: true, tab: normalizeRailTab(event.tab) } }
    case 'select-subagent':
      return selectSubagent(state, event.sessionKey)
    case 'history-requested': {
      const reads = state.historyReads[event.sessionKey] ?? { pending: 0, live: [] }
      return {
        ...state,
        historyReads: {
          ...state.historyReads,
          [event.sessionKey]: { ...reads, pending: reads.pending + 1 },
        },
      }
    }
    case 'history-stale': {
      const reads = state.historyReads[event.sessionKey]
      if (!reads) return state
      const historyReads =
        reads.pending > 1
          ? { ...state.historyReads, [event.sessionKey]: { ...reads, pending: reads.pending - 1 } }
          : omit(state.historyReads, event.sessionKey)
      return { ...state, historyReads }
    }
    case 'history': {
      const reads = state.historyReads[event.sessionKey]
      const historyReads =
        reads && reads.pending > 1
          ? { ...state.historyReads, [event.sessionKey]: { ...reads, pending: reads.pending - 1 } }
          : omit(state.historyReads, event.sessionKey)
      const previous = state.transcripts[event.sessionKey]
      let transcript: Transcript = event.transcript
      if (event.transcript.status === 'ready') {
        let messages = reads
          ? upsertMessages(event.transcript.messages, reads.live)
          : event.transcript.messages
        if (event.keepNewerLive && previous?.status === 'ready') {
          messages = mergeNewerLiveMessages(previous.messages, messages)
        }
        transcript = { status: 'ready', messages }
      }
      const next = applyPush(
        { ...state, historyReads },
        { type: 'transcript', sessionKey: event.sessionKey, transcript },
      )
      return withOlderPage(next, event.sessionKey, event.hasMore)
    }
    case 'member-marker-search': {
      const current = state.memberMarkerSearch[event.sessionKey] === true
      if (current === event.active) return state
      return {
        ...state,
        memberMarkerSearch: event.active
          ? { ...state.memberMarkerSearch, [event.sessionKey]: true }
          : omit(state.memberMarkerSearch, event.sessionKey),
      }
    }
    case 'history-older-requested': {
      const paging = state.historyPaging[event.sessionKey]
      if (paging?.older !== 'more') return state
      return {
        ...state,
        historyPaging: {
          ...state.historyPaging,
          [event.sessionKey]: { ...paging, older: 'loading' },
        },
      }
    }
    case 'history-older': {
      const paging = state.historyPaging[event.sessionKey]
      if (paging?.older !== 'loading') return state
      const transcript = state.transcripts[event.sessionKey]
      let next = state
      if (transcript?.status === 'ready') {
        const reads = state.historyReads[event.sessionKey]
        const messages = event.replace
          ? upsertMessages(event.messages, reads?.live ?? [])
          : prependOlderMessages(transcript.messages, event.messages)
        if (messages !== transcript.messages) {
          next = {
            ...state,
            transcripts: {
              ...state.transcripts,
              [event.sessionKey]: { status: 'ready', messages },
            },
          }
        }
      }
      return settleOlderPage(next, event.sessionKey, event.hasMore)
    }
    case 'history-older-failed': {
      const paging = state.historyPaging[event.sessionKey]
      if (paging?.older !== 'loading') return state
      return {
        ...state,
        historyPaging: {
          ...state.historyPaging,
          [event.sessionKey]: { ...paging, older: 'more' },
        },
      }
    }
    case 'transcript': {
      const previous = state.transcripts[event.sessionKey]
      const previousIds =
        previous?.status === 'ready'
          ? new Set(previous.messages.map((message) => message.id))
          : undefined
      const transcript =
        event.transcript.status === 'failed' && previous?.status === 'ready'
          ? previous
          : event.transcript
      const transcripts = { ...state.transcripts, [event.sessionKey]: transcript }
      const view = mapViewSession(state.view, (session) =>
        session.kind === 'existing' && session.key === event.sessionKey
          ? { ...session, unread: resolveMark(session.unread, transcript) }
          : session,
      )
      const outbox =
        transcript.status === 'ready'
          ? reconcileOutbox(state.outbox, event.sessionKey, transcript.messages, { previousIds })
          : state.outbox
      return withOlderPage({ ...state, transcripts, view, outbox }, event.sessionKey, event.hasMore)
    }
    case 'outbox-add': {
      const entry: TimelineEntry = { message: event.message, delivery: { state: 'sending' } }
      const outbox = {
        ...state.outbox,
        [event.sessionKey]: [...(state.outbox[event.sessionKey] ?? []), entry],
      }
      const view =
        state.view?.kind === 'agent' && state.view.session === null
          ? { ...state.view, session: { kind: 'draft' as const, key: event.sessionKey } }
          : state.view
      return withView({ ...state, outbox }, view)
    }
    case 'reactions': {
      const previous = state.reactions[event.sessionKey]?.[event.messageId] ?? []
      return applyPush(state, {
        type: 'reactions-set',
        sessionKey: event.sessionKey,
        messageId: event.messageId,
        views: mergeReactions(
          event.reactions,
          previous,
          localEmojis(previous),
          'Saved on this device only.',
        ),
      })
    }
    case 'reactions-loaded':
      return { ...state, reactions: { ...state.reactions, [event.sessionKey]: event.reactions } }
    case 'reactions-set': {
      const others = omit(state.reactions[event.sessionKey] ?? {}, event.messageId)
      const session = event.views.length ? { ...others, [event.messageId]: event.views } : others
      return { ...state, reactions: { ...state.reactions, [event.sessionKey]: session } }
    }
    case 'compose':
      return { ...state, compose: event.intent }
    case 'truncate': {
      const transcript = state.transcripts[event.sessionKey]
      if (transcript?.status !== 'ready') return state
      const messages = truncateAt(transcript.messages, event.messageId)
      if (messages === transcript.messages) return state
      return {
        ...state,
        transcripts: { ...state.transcripts, [event.sessionKey]: { status: 'ready', messages } },
      }
    }
    case 'outbox-settled': {
      const pending = state.outbox[event.sessionKey]
      const outbox = pending
        ? {
            ...state.outbox,
            [event.sessionKey]: pending.map((entry) =>
              entry.message.id === event.messageId ? { ...entry, delivery: event.delivery } : entry,
            ),
          }
        : state.outbox
      const view =
        event.delivery.state === 'delivered'
          ? mapViewSession(state.view, (session) =>
              session.kind === 'draft' && session.key === event.sessionKey
                ? { kind: 'existing', key: session.key, unread: { kind: 'none' } }
                : session,
            )
          : state.view
      return { ...state, outbox, view }
    }
  }
}

export function openSessionKey(state: AssistantState): string | null {
  return state.view?.session?.key ?? null
}

/** The bot whose main conversation is open: its routine cards are on screen. */
function openMainAgent(state: AssistantState): string | null {
  const view = state.view
  return view?.kind === 'agent' && view.session?.key === mainSessionKey(view.agentId)
    ? view.agentId
    : null
}

/** Unread replies a badge counts for a session: none for what the open chat already shows. */
function unreadShown(state: AssistantState, sessions: readonly Session[]): number {
  const open = openSessionKey(state)
  const mainAgent = openMainAgent(state)
  const shown = (session: Session) =>
    session.key === open || (session.briefing && session.agentId === mainAgent)
  return sessions.reduce((sum, session) => sum + (shown(session) ? 0 : session.unreadCount), 0)
}

export function selectAgents(state: AssistantState): Agent[] {
  const index = selectIndex(state)
  const activity = state.chatActivity ?? {}
  const order = state.rosterOrder ?? []
  const rank = new Map(order.map((id, index) => [id, index]))
  const placed = (id: string) => rank.get(id) ?? (order.length === 0 ? 0 : order.length)
  const agents = index.agents.map((agent) => ({
    ...agent,
    unread: unreadShown(
      state,
      index.sessions.filter(
        (session) => session.agentId === agent.id && !isHistoricalMaruChat(session.key),
      ),
    ),
  }))
  return agents.sort((a, b) => {
    const byActivity = (activity[b.id] ?? 0) - (activity[a.id] ?? 0)
    if (byActivity !== 0) return byActivity
    const byDefault = Number(b.isDefault) - Number(a.isDefault)
    if (byDefault !== 0) return byDefault
    return placed(a.id) - placed(b.id)
  })
}

export function selectAgentPending(state: AssistantState, agentId: string): boolean {
  const overlay = state.optimistic ?? emptyOptimistic
  return (
    isPending(overlay, pendingAgentKey(agentId)) ||
    isPending(overlay, pendingPlaceholderKey(agentId))
  )
}

export function selectRoutinePending(state: AssistantState, routineId: string): boolean {
  return isPending(state.optimistic ?? emptyOptimistic, pendingRoutineKey(routineId))
}

export function selectAgentSessions(state: AssistantState, agentId: string): Session[] {
  return selectIndex(state)
    .sessions.filter(
      (session) =>
        session.agentId === agentId && !session.briefing && !isHistoricalMaruChat(session.key),
    )
    .sort(byNewest)
}

export function selectCurrentAgent(state: AssistantState): Agent | null {
  const view = state.view
  if (!view) return null
  const agentId =
    view.kind === 'group' ? view.coordinatorId : view.kind === 'agent' ? view.agentId : null
  if (!agentId) return null
  return selectIndex(state).agents.find((agent) => agent.id === agentId) ?? null
}

export function selectRoutines(state: AssistantState): Routine[] {
  return selectIndex(state).routines
}

export function selectActiveRun(state: AssistantState, sessionKey: string | null): Run | null {
  if (!sessionKey) return null
  const runId = state.streaming[sessionKey]
  return runId ? (state.runs[runId] ?? null) : null
}

function selectSessionRuns(state: AssistantState, sessionKey: string): Run[] {
  return Object.values(state.runs).filter((run) => run.sessionKey === sessionKey)
}

/** Subagents a session started, oldest first. */
export function selectSubagents(state: AssistantState, parentKey: string | null): Subagent[] {
  if (!parentKey) return []
  return Object.values(state.subagents)
    .filter((subagent) => subagent.parentSessionKey === parentKey)
    .sort((a, b) => a.startedAt - b.startedAt)
}

/** Subagents under the given agent's sessions, running ones first, then newest. */
export function selectRecentSubagents(state: AssistantState, agentId: string | null): Subagent[] {
  return Object.values(state.subagents)
    .filter((subagent) => agentId === null || agentIdFromKey(subagent.parentSessionKey) === agentId)
    .sort(
      (a, b) =>
        Number(b.state === 'running') - Number(a.state === 'running') || b.startedAt - a.startedAt,
    )
}

export function selectOpenSubagent(state: AssistantState): Subagent | null {
  const key = state.rail.child
  return key ? (state.subagents[key] ?? null) : null
}

export function selectRunningSubagentCount(
  state: AssistantState,
  parentKey: string | null,
): number {
  return selectSubagents(state, parentKey).filter((subagent) => subagent.state === 'running').length
}

export function selectTranscript(state: AssistantState): Transcript | null {
  const key = openSessionKey(state)
  return key ? (state.transcripts[key] ?? null) : null
}

function runsForGroup(
  state: AssistantState,
  sessionKey: string,
  memberIds: readonly string[] | undefined,
): Run[] {
  const sessionRuns = selectSessionRuns(state, sessionKey)
  if (!memberIds || memberIds.length === 0) return sessionRuns
  const members = new Set(memberIds)
  const seen = new Set(sessionRuns.map((run) => run.runId))
  const extra = Object.values(state.runs).filter((run) => {
    if (run.state !== 'running' || seen.has(run.runId)) return false
    const agentId = run.agentId || agentIdFromKey(run.sessionKey)
    return !!agentId && members.has(agentId) && run.sessionKey === mainSessionKey(agentId)
  })
  return extra.length === 0 ? sessionRuns : [...sessionRuns, ...extra]
}

function subagentsForGroup(
  state: AssistantState,
  sessionKey: string,
  memberIds: readonly string[] | undefined,
): Subagent[] {
  const parents = new Set([sessionKey])
  for (const memberId of memberIds ?? []) parents.add(mainSessionKey(memberId))
  return Object.values(state.subagents)
    .filter((subagent) => parents.has(subagent.parentSessionKey))
    .sort((a, b) => a.startedAt - b.startedAt)
}

function groupTimelineFor(
  state: AssistantState,
  groupId: string,
  coordinatorId: string,
  sessionKey: string,
  unreadId: string | null,
  now: number,
): TimelineItem[] {
  const storedGroup = getBotGroup(groupId)
  const memberIds = storedGroup?.memberIds
  const groupTranscript = state.transcripts[sessionKey]
  const groupMessages = groupTranscript?.status === 'ready' ? groupTranscript.messages : []
  const memberMessages: Record<string, readonly Message[]> = {}
  const includeOrphanReplies = new Set<string>()
  for (const memberId of memberIds ?? []) {
    const memberKey = mainSessionKey(memberId)
    const transcript = state.transcripts[memberKey]
    if (transcript?.status === 'ready') memberMessages[memberId] = transcript.messages
    if (!state.memberMarkerSearch[memberKey]) includeOrphanReplies.add(memberId)
  }
  const merged = isServerTeam(storedGroup)
    ? mergeTeamThread({
        team: { sessionKey, coordinatorId, memberIds: memberIds ?? [] },
        members: state.index.agents.map((agent) => ({ id: agent.id, name: agent.name })),
        teamMessages: groupMessages,
        memberMessages,
      })
    : mergeGroupThread({
        group: {
          id: groupId,
          sessionKey,
          coordinatorId,
          memberIds: memberIds ?? [],
        },
        groupMessages,
        memberMessages,
        includeOrphanReplies,
      })
  const delivered: TimelineEntry[] = merged.map((entry) => ({
    message: entry.message,
    delivery: { state: 'delivered' },
    speakerAgentId: entry.speakerAgentId,
    source: entry.source,
    sessionKey: entry.sessionKey,
    ...(entry.postId ? { postId: entry.postId } : {}),
  }))
  const thread: GroupThread = { coordinatorId, coordinatorSessionKey: sessionKey }
  return buildTimeline({
    entries: [...delivered, ...(state.outbox[sessionKey] ?? [])],
    firstUnreadId: unreadId,
    runs: runsForGroup(state, sessionKey, memberIds),
    draft: selectActiveRun(state, sessionKey),
    subagents: subagentsForGroup(state, sessionKey, memberIds),
    now,
    topicAt: state.topicDividers[sessionKey] ?? [],
    group: thread,
  })
}

function timelineFor(
  state: AssistantState,
  sessionKey: string,
  unreadId: string | null,
  now: number,
): TimelineItem[] {
  const transcript = state.transcripts[sessionKey]
  const delivered: TimelineEntry[] =
    transcript?.status === 'ready'
      ? transcript.messages.map((message) => ({ message, delivery: { state: 'delivered' } }))
      : []
  return buildTimeline({
    entries: [...delivered, ...(state.outbox[sessionKey] ?? [])],
    firstUnreadId: unreadId,
    runs: selectSessionRuns(state, sessionKey),
    draft: selectActiveRun(state, sessionKey),
    subagents: selectSubagents(state, sessionKey),
    now,
    topicAt: state.topicDividers[sessionKey] ?? [],
    group: null,
  })
}

function collectRoutineRuns(state: AssistantState, agentId: string) {
  const sessions = agentRoutineSessions(state.index.sessions, agentId)
  return sessions.flatMap((session) => {
    const transcript = state.transcripts[session.key]
    if (transcript?.status !== 'ready') return []
    return routineRunsFromSession({
      messages: transcript.messages,
      routines: state.index.routines,
      sessionTitle: session.title,
    })
  })
}

export function selectSessionTimeline(
  state: AssistantState,
  sessionKey: string,
  now: number,
): TimelineItem[] {
  return timelineFor(state, sessionKey, null, now)
}

/** A bot conversation with its local system events and, on its main chat, its routine cards. */
export function selectTimeline(state: AssistantState, now: number): ConversationItem[] {
  const view = state.view
  const session = view?.session
  if (!view || !session) return []
  const unreadId =
    session.kind === 'existing' && session.unread.kind === 'at' ? session.unread.messageId : null
  if (view.kind === 'group') {
    return groupTimelineFor(state, view.groupId, view.coordinatorId, session.key, unreadId, now)
  }
  return mergeConversationFeed({
    mainItems: timelineFor(state, session.key, unreadId, now),
    routineRuns: openMainAgent(state) ? collectRoutineRuns(state, view.agentId) : [],
    localEvents: state.localEvents.filter((event) => event.agentId === view.agentId),
    now,
  })
}

const NO_TEAMS: TeamResult = { ok: false, error: 'Maru Server teams need the desktop app.' }

const NO_ROUTINES: RoutineActionResult = {
  ok: false,
  error: 'Maru Server routines need the desktop app.',
}

export type AssistantStore = {
  getState(): AssistantState
  subscribe(listener: () => void): () => void
  dispatch(event: LocalEvent): void
  start(): () => void
  /** Sends to `sessionKey`, or to the open conversation when it is omitted. */
  send(text: string, files: File[], sessionKey?: string, options?: SendOptions): Promise<void>
  /** Asks again for the reply `messageId`: rewinds to its question and sends it again. */
  regenerate(messageId: string): Promise<void>
  /** Resends the open chat's newest prompt after its turn failed, replacing the failed turn. */
  retryLastTurn(): Promise<void>
  /** Runs a failed Maru Server turn of the open chat again with `conversation.retry`. */
  retryTurn(turnId: string): Promise<void>
  /** Adds the user's `emoji` reaction to a message in the open conversation, or removes it. */
  react(messageId: string, emoji: string): Promise<void>
  controls(target: ControlsTarget): Promise<ControlsView>
  patchSession(sessionKey: string, patch: SettingsPatch): Promise<PatchResult>
  /** Stops the run in `sessionKey`, or in the open conversation when it is omitted. */
  abort(sessionKey?: string): Promise<void>
  /** Reads a child session's transcript (a Worker's own conversation) without opening it. */
  loadTranscript(sessionKey: string): void
  /** Prepends the previous page of a Gateway chat that reported `hasMore`. */
  loadOlder(sessionKey: string): void
  /** Reports whether the open chat's thread is at the bottom, where new replies count as read. */
  reading(sessionKey: string, atBottom: boolean): void
  setRoutineEnabled(id: string, enabled: boolean): Promise<RoutineActionResult>
  updateRoutineSchedule(id: string, schedule: RoutineScheduleInput): Promise<RoutineActionResult>
  runRoutine(id: string): Promise<RoutineActionResult>
  openRoutineSession(id: string): Promise<OpenRoutineResult>
  createRoutine(input: RoutineDraftInput): Promise<RoutineActionResult>
  editRoutine(input: RoutineEditInput): Promise<RoutineActionResult>
  deleteRoutine(id: string): Promise<RoutineActionResult>
  createAgent(input: CreateAgentInput): Promise<CreateAgentResult>
  deleteAgent(agentId: string): Promise<DeleteAgentResult>
  createGroupSession: AssistantApi['createGroupSession']
  deleteGroupSession: AssistantApi['deleteGroupSession']
  setSessionLabel: AssistantApi['setSessionLabel']
  createTeam(input: SaveTeamInput): Promise<TeamResult>
  updateTeam(input: SaveTeamInput): Promise<TeamResult>
  deleteTeam(id: string): Promise<TeamResult>
  agentToAgentPolicy: AssistantApi['agentToAgentPolicy']
  enableAgentToAgent: AssistantApi['enableAgentToAgent']
  accountCapabilities(): Promise<AccountCapabilities>
  modelChains(): Promise<ModelChainsView>
  saveModelChain(input: SaveModelChainInput): Promise<SaveModelChainResult>
  /** Retries a full-scope connect while running on approved scopes. */
  requestScopeUpgrade(): Promise<void>
}

export type SendOptions = {
  /** The message this one replies to. */
  replyTo?: ReplyRef
  /** A user message this one replaces (Edit and Regenerate). */
  replaceId?: string
  /** Attachments to show on the optimistic message when the Gateway re-sends the old ones. */
  attachments?: Message['attachments']
  /** Forwarded to Gateway `chat.send` (Send now uses `interrupt`). */
  queueMode?: ChatQueueMode
  /** Overrides for a new chat. Applied only when this send starts the chat. */
  newSession?: SessionSettings
}

function browserStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    return null
  }
}

/** Strips Electron's "Error invoking remote method 'x': Error:" wrapper from IPC rejections. */
function errorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return message.replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, '')
}

async function toOutgoing(file: File): Promise<OutgoingFile> {
  return {
    name: file.name,
    mimeType: mimeTypeOfFile(file),
    data: new Uint8Array(await file.arrayBuffer()),
  }
}

/** Which session the main process should stream, or null to stop streaming. */
function subscribedKey(state: AssistantState): string | null {
  const session = state.view?.session
  return session?.kind === 'existing' ? session.key : null
}

export function createAssistantStore(
  api: AssistantApi,
  localReactions: LocalReactionStore = createLocalReactionStore(browserStorage()),
): AssistantStore {
  let state = initialState
  let localIds = 0
  const listeners = new Set<() => void>()

  function loadReactions(sessionKey: string): void {
    api.listReactions(sessionKey).then(
      (summaries) => {
        const local = localReactions.read(sessionKey)
        const previous = state.reactions[sessionKey] ?? {}
        const ids = new Set([...Object.keys(summaries), ...Object.keys(local)])
        const reactions: SessionReactions = {}
        for (const id of ids) {
          const views = mergeReactions(
            summaries[id] ?? [],
            previous[id] ?? [],
            local[id] ?? [],
            'Saved on this device only.',
          )
          if (views.length) reactions[id] = views
        }
        dispatch({ type: 'reactions-loaded', sessionKey, reactions })
      },
      () => undefined,
    )
  }

  function load(sessionKey: string | null): void {
    if (sessionKey) dispatch({ type: 'history-requested', sessionKey })
    api.openSession(sessionKey).then(
      (result) => {
        if (!sessionKey) return
        const page = asSessionHistory(result)
        dispatch({
          type: 'history',
          sessionKey,
          transcript: { status: 'ready', messages: page.messages },
          ...(page.hasMore === undefined ? {} : { hasMore: page.hasMore }),
        })
        loadReactions(sessionKey)
      },
      (error: unknown) => {
        if (sessionKey) {
          const transcript: Transcript = { status: 'failed', error: errorText(error) }
          dispatch({ type: 'history', sessionKey, transcript })
        }
      },
    )
  }

  function loadChild(sessionKey: string): void {
    api.readSession(sessionKey).then(
      (result) => {
        const page = asSessionHistory(result)
        dispatch({
          type: 'transcript',
          sessionKey,
          transcript: { status: 'ready', messages: page.messages },
          ...(page.hasMore === undefined ? {} : { hasMore: page.hasMore }),
        })
      },
      (error: unknown) => {
        const transcript: Transcript = { status: 'failed', error: errorText(error) }
        dispatch({ type: 'transcript', sessionKey, transcript })
      },
    )
  }

  function loadOlder(sessionKey: string): void {
    if (!api.loadOlder) return
    const paging = state.historyPaging[sessionKey]
    if (paging?.older !== 'more') return
    const epoch = paging.epoch
    dispatch({ type: 'history-older-requested', sessionKey })
    api.loadOlder(sessionKey).then(
      (result) => {
        const current = state.historyPaging[sessionKey]
        if (!current || current.epoch !== epoch || current.older !== 'loading') return
        const page = asSessionHistory(result)
        dispatch({
          type: 'history-older',
          sessionKey,
          messages: page.messages,
          hasMore: page.hasMore === true,
          ...(page.replace ? { replace: true } : {}),
        })
      },
      () => {
        const current = state.historyPaging[sessionKey]
        if (!current || current.epoch !== epoch || current.older !== 'loading') return
        dispatch({ type: 'history-older-failed', sessionKey })
      },
    )
  }

  function openGroupId(current: AssistantState): string | null {
    return current.view?.kind === 'group' ? current.view.groupId : null
  }

  function openGroupMemberKeys(current: AssistantState): string[] {
    if (current.view?.kind !== 'group') return []
    const group = getBotGroup(current.view.groupId)
    if (!group) return []
    return group.memberIds.map(mainSessionKey)
  }

  const memberReadSeq = new Map<string, number>()

  async function seekMemberMarker(sessionKey: string, epoch: number): Promise<void> {
    if (!api.loadOlder) return
    let pages = 0
    while (pages < MAX_MEMBER_OLDER_PAGES) {
      if (!openGroupMemberKeys(state).includes(sessionKey)) break
      const paging = state.historyPaging[sessionKey]
      const transcript = state.transcripts[sessionKey]
      if (!paging || paging.epoch !== epoch || paging.older !== 'more') break
      if (transcript?.status !== 'ready' || !hasLeadingMidTurnReplies(transcript.messages)) break
      const beforeCount = transcript.messages.length
      pages += 1
      dispatch({ type: 'history-older-requested', sessionKey })
      let result: SessionHistory
      try {
        result = await api.loadOlder(sessionKey)
      } catch {
        const current = state.historyPaging[sessionKey]
        if (current && current.epoch === epoch && current.older === 'loading') {
          dispatch({ type: 'history-older-failed', sessionKey })
        }
        break
      }
      const current = state.historyPaging[sessionKey]
      if (!current || current.epoch !== epoch || current.older !== 'loading') break
      const page = asSessionHistory(result)
      dispatch({
        type: 'history-older',
        sessionKey,
        messages: page.messages,
        hasMore: page.hasMore === true,
        ...(page.replace ? { replace: true } : {}),
      })
      if (page.replace) break
      const after = state.transcripts[sessionKey]
      const afterCount = after?.status === 'ready' ? after.messages.length : beforeCount
      if (afterCount <= beforeCount) break
    }
    if (state.memberMarkerSearch[sessionKey] && state.historyPaging[sessionKey]?.epoch === epoch) {
      dispatch({ type: 'member-marker-search', sessionKey, active: false })
    }
  }

  function loadMember(sessionKey: string): void {
    const seq = (memberReadSeq.get(sessionKey) ?? 0) + 1
    memberReadSeq.set(sessionKey, seq)
    dispatch({ type: 'history-requested', sessionKey })
    api.readSession(sessionKey).then(
      (result) => {
        if (memberReadSeq.get(sessionKey) !== seq) {
          dispatch({ type: 'history-stale', sessionKey })
          return
        }
        const page = asSessionHistory(result)
        const reads = state.historyReads[sessionKey]
        const combined = reads ? upsertMessages(page.messages, reads.live) : page.messages
        const needsOlder =
          !!api.loadOlder &&
          page.hasMore === true &&
          openGroupMemberKeys(state).includes(sessionKey) &&
          hasLeadingMidTurnReplies(combined)
        if (needsOlder) {
          dispatch({ type: 'member-marker-search', sessionKey, active: true })
        } else if (state.memberMarkerSearch[sessionKey]) {
          dispatch({ type: 'member-marker-search', sessionKey, active: false })
        }
        dispatch({
          type: 'history',
          sessionKey,
          transcript: { status: 'ready', messages: page.messages },
          ...(page.hasMore === undefined ? {} : { hasMore: page.hasMore }),
          keepNewerLive: true,
        })
        if (needsOlder) {
          const epoch = state.historyPaging[sessionKey]?.epoch
          if (epoch !== undefined) void seekMemberMarker(sessionKey, epoch)
        }
      },
      (error: unknown) => {
        if (memberReadSeq.get(sessionKey) !== seq) {
          dispatch({ type: 'history-stale', sessionKey })
          return
        }
        if (state.memberMarkerSearch[sessionKey]) {
          dispatch({ type: 'member-marker-search', sessionKey, active: false })
        }
        const transcript: Transcript = { status: 'failed', error: errorText(error) }
        dispatch({ type: 'history', sessionKey, transcript })
      },
    )
  }

  function refreshGroupMembers(onlyMissing = false): void {
    for (const memberKey of openGroupMemberKeys(state)) {
      if (onlyMissing && state.transcripts[memberKey]) continue
      loadMember(memberKey)
    }
  }

  function ensureRoutineTranscripts(agentId: string): void {
    for (const session of agentRoutineSessions(state.index.sessions, agentId)) {
      if (state.transcripts[session.key]) continue
      loadChild(session.key)
    }
  }

  function dispatch(event: StoreEvent): void {
    const previous = state
    state = applyPush(state, event)
    if (state === previous) return
    if (state.index !== previous.index) followServerTeams(state.index.serverTeams ?? [])
    for (const listener of listeners) listener()
    const nextKey = subscribedKey(state)
    if (nextKey !== subscribedKey(previous)) load(nextKey)
    const child = state.rail.child
    if (child && child !== previous.rail.child) loadChild(child)
    const mainAgent = openMainAgent(state)
    if (
      mainAgent &&
      (mainAgent !== openMainAgent(previous) || event.type === 'index' || event.type === 'snapshot')
    ) {
      ensureRoutineTranscripts(mainAgent)
    }
    const groupId = openGroupId(state)
    if (groupId) {
      const reconnected =
        previous.index.connection.kind !== 'connected' &&
        state.index.connection.kind === 'connected'
      if (groupId !== openGroupId(previous) || event.type === 'snapshot' || reconnected) {
        refreshGroupMembers()
      } else {
        const memberKeys = openGroupMemberKeys(state)
        if (event.type === 'run' && memberKeys.includes(event.run.sessionKey)) {
          const prevRun = previous.runs[event.run.runId]
          const started = prevRun?.state !== 'running' && event.run.state === 'running'
          const ended = (prevRun?.state === 'running' || !prevRun) && event.run.state !== 'running'
          if (started || ended) loadMember(event.run.sessionKey)
        } else if (event.type === 'index') {
          for (const memberKey of memberKeys) {
            const nextSession = state.index.sessions.find((session) => session.key === memberKey)
            if (!nextSession) continue
            const prevSession = previous.index.sessions.find((session) => session.key === memberKey)
            const changed =
              !state.transcripts[memberKey] ||
              (prevSession !== undefined &&
                (nextSession.updatedAt !== prevSession.updatedAt ||
                  nextSession.preview !== prevSession.preview ||
                  (prevSession.running && !nextSession.running)))
            if (changed) loadMember(memberKey)
          }
        } else if (event.type === 'message' && memberKeys.includes(event.sessionKey)) {
          const transcript = state.transcripts[event.sessionKey]
          if (transcript?.status !== 'ready') {
            if (!state.historyReads[event.sessionKey]) loadMember(event.sessionKey)
          } else if (
            api.loadOlder &&
            !state.memberMarkerSearch[event.sessionKey] &&
            state.historyPaging[event.sessionKey]?.older === 'more' &&
            hasLeadingMidTurnReplies(transcript.messages)
          ) {
            const epoch = state.historyPaging[event.sessionKey]?.epoch
            if (epoch !== undefined) void seekMemberMarker(event.sessionKey, epoch)
          } else if (event.message.role === 'assistant' && !state.historyReads[event.sessionKey]) {
            const lastUser = transcript.messages.findLast((row) => row.role === 'user')
            const direct = lastUser ? readDirectGroupMarker(lastUser.text) : null
            if (lastUser && direct?.slug !== groupId) loadMember(event.sessionKey)
          }
        }
      }
    }
  }

  const store: AssistantStore = {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    dispatch,
    start() {
      const unsubscribe = api.subscribe(dispatch)
      const unsubscribeGroups = subscribeBotGroups(() => {
        if (openGroupId(state)) refreshGroupMembers(true)
      })
      api.snapshot().then(
        ({ index, runs, subagents }) => dispatch({ type: 'snapshot', index, runs, subagents }),
        (error: unknown) => dispatch({ type: 'snapshot-failed', error: errorText(error) }),
      )
      return () => {
        unsubscribe()
        unsubscribeGroups()
      }
    },
    controls: (target) => api.controls(target),
    loadTranscript: (sessionKey) => loadChild(sessionKey),
    loadOlder,
    reading(sessionKey, atBottom) {
      api.reading?.(sessionKey, atBottom).catch(() => undefined)
    },
    async patchSession(sessionKey, patch) {
      const result = await api.patchSession(sessionKey, patch)
      if (result.ok) {
        const agentId = agentIdFromKey(sessionKey)
        if (agentId) {
          const notice = settingsPatchNotice(agentId, patch)
          if (notice) {
            const id = `settings-${String(state.localEventSeq + 1)}`
            dispatch({
              type: 'local-events',
              events: [settingsChangeEvent(notice, Date.now(), id)],
            })
          }
        }
      }
      return result
    },
    async send(text, files, target, options = {}) {
      const view = state.view
      if (!view) return
      const sessionKey =
        target ?? view.session?.key ?? (view.kind === 'agent' ? mainSessionKey(view.agentId) : null)
      if (!sessionKey) return
      const known = state.index.sessions.some((session) => session.key === sessionKey)
      const startsChat = !target && !known && view.kind === 'agent'
      const { replyTo, replaceId } = options
      // The Gateway hands the agent the quoted text for a linked reply. A message it cannot
      // look up gets the quote inline instead.
      const linked = replyTo && isGatewayMessageId(replyTo.id) ? replyTo.id : undefined
      const outgoing = replyTo && !linked ? `${quoteMarkdown(replyTo)}${text}` : text
      // Optimistic UI shows the user's words; the Gateway gets the group preamble.
      // Main sends a post that names members to those bots instead (spec 0018).
      let gatewayText = outgoing
      let groupPost: GroupPost | undefined
      if (view.kind === 'group' && !target) {
        const group = getBotGroup(view.groupId)
        if (group && !isServerTeam(group)) {
          const displayName = (id: string, fallback: string) => {
            const agent = state.index.agents.find((candidate) => candidate.id === id)
            return agentAppearanceStore.resolve(id, agent?.name ?? fallback).displayName
          }
          gatewayText = withGroupPreamble(group, state.index.agents, outgoing, displayName)
          groupPost = {
            id: group.id,
            name: group.name,
            coordinatorId: group.coordinatorId,
            memberIds: group.memberIds,
            members: group.memberIds.map((id) => {
              const name = state.index.agents.find((agent) => agent.id === id)?.name ?? id
              return { id, name, displayName: displayName(id, name) }
            }),
            userText: outgoing,
          }
        }
      }
      const message: Message = {
        id: `local-${++localIds}`,
        role: 'user',
        text: outgoing,
        timestamp: Date.now(),
        attachments:
          options.attachments ??
          files.map((file) => ({
            name: file.name,
            mimeType: mimeTypeOfFile(file),
            size: file.size,
            ...(isImageFile(file) ? { url: URL.createObjectURL(file) } : {}),
          })),
        error: false,
        tool: null,
        ...(linked && replyTo ? { replyTo } : {}),
      }
      if (state.compose?.sessionKey === sessionKey) dispatch({ type: 'compose', intent: null })
      if (replaceId) dispatch({ type: 'truncate', sessionKey, messageId: replaceId })
      dispatch({ type: 'outbox-add', sessionKey, message })
      let delivery: Delivery
      try {
        const result = await api.send({
          sessionKey,
          text: gatewayText,
          files: await Promise.all(files.map(toOutgoing)),
          ...(linked ? { replyToId: linked } : {}),
          ...(replaceId ? { replaceId } : {}),
          ...(options.queueMode ? { queueMode: options.queueMode } : {}),
          ...(startsChat && options.newSession ? { newSession: options.newSession } : {}),
          ...(groupPost ? { group: groupPost } : {}),
        })
        delivery = result.ok ? { state: 'delivered' } : { state: 'failed', error: result.error }
      } catch (error) {
        delivery = { state: 'failed', error: errorText(error) }
      }
      dispatch({ type: 'outbox-settled', sessionKey, messageId: message.id, delivery })
      // A failed rewind left the Gateway's chat as it was, so show it again.
      if (replaceId && delivery.state === 'failed') load(sessionKey)
    },
    async regenerate(messageId) {
      const sessionKey = openSessionKey(state)
      const transcript = sessionKey ? state.transcripts[sessionKey] : undefined
      if (!sessionKey || transcript?.status !== 'ready') return
      const prompt = promptFor(transcript.messages, messageId)
      if (!prompt || !isGatewayMessageId(prompt.id)) return
      await store.send(prompt.text, [], sessionKey, {
        replaceId: prompt.id,
        attachments: prompt.attachments,
        ...(prompt.replyTo ? { replyTo: prompt.replyTo } : {}),
      })
    },
    async retryLastTurn() {
      const sessionKey = openSessionKey(state)
      const transcript = sessionKey ? state.transcripts[sessionKey] : undefined
      if (!sessionKey || transcript?.status !== 'ready') return
      const prompt = lastPrompt(transcript.messages)
      if (!prompt) return
      // Rewinding to the prompt drops the failed turn, so the retry does not repeat the question.
      await store.send(prompt.text, [], sessionKey, {
        ...(isGatewayMessageId(prompt.id) ? { replaceId: prompt.id } : {}),
        attachments: prompt.attachments,
        ...(prompt.replyTo ? { replyTo: prompt.replyTo } : {}),
      })
    },
    async retryTurn(turnId) {
      const sessionKey = openSessionKey(state)
      if (!sessionKey || !api.retryTurn) return
      const result = await api
        .retryTurn(sessionKey, turnId)
        .catch((error: unknown): SendResult => ({ ok: false, error: errorText(error) }))
      if (!result.ok) showToast(`Couldn’t retry: ${result.error}`)
    },
    async react(messageId, emoji) {
      const sessionKey = openSessionKey(state)
      if (!sessionKey) return
      const current = state.reactions[sessionKey]?.[messageId] ?? []
      const { views, remove } = toggleReaction(current, emoji)
      dispatch({ type: 'reactions-set', sessionKey, messageId, views })
      const wasLocal = current.some((view) => view.emoji === emoji && view.localOnly !== null)
      const agentId = agentIdFromKey(sessionKey)
      const refuser = state.index.agents.some(
        (agent) => agent.id === agentId && agent.backend === 'maru-server',
      )
        ? 'Maru Server'
        : 'The Gateway'
      let reason: string | null = null
      if (wasLocal || !isGatewayMessageId(messageId)) {
        reason = wasLocal ? 'Saved on this device only.' : LOCAL_ONLY_REASON
      } else {
        try {
          const result = await api.react({ sessionKey, messageId, emoji, remove })
          if (result.ok) {
            const latest = state.reactions[sessionKey]?.[messageId] ?? views
            const local = localEmojis(latest).filter((candidate) => candidate !== emoji)
            const merged = mergeReactions(
              result.reactions,
              latest,
              local,
              'Saved on this device only.',
            )
            dispatch({ type: 'reactions-set', sessionKey, messageId, views: merged })
            return
          }
          reason = `${refuser} didn’t take it: ${result.error}`
        } catch (error) {
          reason = `${refuser} didn’t take it: ${errorText(error)}`
        }
        // The reaction still stands on the Gateway, so show it again.
        if (remove) {
          dispatch({ type: 'reactions-set', sessionKey, messageId, views: current })
          return
        }
      }
      const latest = state.reactions[sessionKey]?.[messageId] ?? views
      const next = remove ? latest : markLocalOnly(latest, emoji, reason)
      localReactions.write(sessionKey, messageId, localEmojis(next))
      if (!remove) dispatch({ type: 'reactions-set', sessionKey, messageId, views: next })
    },
    async abort(target) {
      const sessionKey = target ?? openSessionKey(state)
      if (sessionKey) await api.abort(sessionKey)
    },
    async setRoutineEnabled(id, enabled) {
      const snapshot = state.optimistic
      let error = "Couldn't update routine"
      const ok = await runOptimisticMutation({
        failureLabel: "Couldn't update routine",
        apply() {
          dispatch({
            type: 'optimistic',
            optimistic: setRoutineOptimistic(state.optimistic, id, enabled),
          })
          return snapshot
        },
        rollback(previous) {
          dispatch({ type: 'optimistic', optimistic: previous })
        },
        commit: async () => {
          const result = await api.setRoutineEnabled(id, enabled)
          if (!result.ok) error = result.error
          return result
        },
      })
      // Keep the flip until the next routines index matches (reconcileOverlay).
      return ok ? { ok: true as const } : { ok: false as const, error }
    },
    async updateRoutineSchedule(id, schedule) {
      const result = await api.updateRoutineSchedule(id, schedule)
      return result
    },
    async runRoutine(id) {
      const routine = selectIndex(state).routines.find((row) => row.id === id)
      let error = "Couldn't run routine"
      const ok = await runOptimisticMutation({
        failureLabel: routine ? `Couldn't run ${routine.name}` : "Couldn't run routine",
        apply() {
          return null
        },
        rollback() {
          // Run-now has no local roster patch; toast covers failure.
        },
        commit: async () => {
          const result = await api.runRoutine(id)
          if (!result.ok) error = result.error
          return result
        },
      })
      return ok ? { ok: true as const } : { ok: false as const, error }
    },
    async openRoutineSession(id) {
      const result = await api.openRoutineSession(id)
      if (!result.ok) return result
      const routine = selectIndex(state).routines.find((row) => row.id === id)
      const agentId = routine?.agentId ?? agentIdFromKey(result.sessionKey)
      if (agentId) {
        dispatch({ type: 'select-agent', agentId })
        return { ok: true, sessionKey: mainSessionKey(agentId) }
      }
      dispatch({ type: 'select-session', sessionKey: result.sessionKey })
      return result
    },
    async createRoutine(input) {
      return api.createRoutine ? api.createRoutine(input) : NO_ROUTINES
    },
    async editRoutine(input) {
      return api.editRoutine ? api.editRoutine(input) : NO_ROUTINES
    },
    async deleteRoutine(id) {
      return api.deleteRoutine ? api.deleteRoutine(id) : NO_ROUTINES
    },
    async createAgent(input) {
      const create = api.createAgent
      if (!create) {
        return { ok: false as const, error: 'Creating bots is unavailable.' }
      }
      const name = input.name.trim()
      const serverId = state.index.serverPaired ? crypto.randomUUID() : null
      const placeholderId = serverId ?? `pending:${String(++localIds)}`
      const placeholder = makePlaceholderAgent(placeholderId, name, input.title ?? null)
      const snapshot = state.optimistic
      let createdId: string | null = null
      let error = `Couldn't create ${name || 'bot'}`
      const ok = await runOptimisticMutation({
        failureLabel: `Couldn't create ${name || 'bot'}`,
        apply() {
          dispatch({
            type: 'optimistic',
            optimistic: addPlaceholder(state.optimistic, placeholder),
          })
          return snapshot
        },
        rollback(previous) {
          dispatch({ type: 'optimistic', optimistic: previous })
        },
        commit: async () => {
          const result = await create(serverId ? { ...input, id: serverId } : input)
          if (!result.ok) {
            error = result.error
            return result
          }
          createdId = result.agentId
          return { ok: true as const }
        },
      })
      if (!serverId || !ok) {
        dispatch({
          type: 'optimistic',
          optimistic: clearPlaceholder(state.optimistic, placeholderId),
        })
      }
      if (!ok || !createdId) return { ok: false as const, error }
      return { ok: true as const, agentId: createdId }
    },
    async deleteAgent(agentId) {
      const agent = state.index.agents.find((row) => row.id === agentId)
      const name = agent?.name ?? agentId
      const wasPinned = isPinned(agentId)
      const wasHidden = isHidden(agentId)
      const previousOrder = loadAgentOrder()
      const appearance = agentAppearanceStore.getMap()[agentId] ?? null
      const snapshot = {
        optimistic: state.optimistic,
        pinned: wasPinned,
        hidden: wasHidden,
        order: previousOrder,
        appearance,
      }
      let error = `Couldn't delete ${name}`
      const ok = await runOptimisticMutation({
        failureLabel: `Couldn't delete ${name}`,
        apply() {
          clearPinnedAgent(agentId)
          clearHiddenAgent(agentId)
          clearAgentOrder(agentId)
          void agentAppearanceStore.set(agentId, null)
          dispatch({
            type: 'optimistic',
            optimistic: addRemovedAgent(state.optimistic, agentId),
          })
          return snapshot
        },
        rollback(previous) {
          if (previous.pinned) pinAgent(agentId)
          if (previous.hidden) hideAgent(agentId)
          saveAgentOrder(previous.order)
          void agentAppearanceStore.set(agentId, previous.appearance)
          dispatch({ type: 'optimistic', optimistic: previous.optimistic })
        },
        commit: async () => {
          const result = await api.deleteAgent(agentId)
          if (!result.ok) error = result.error
          return result
        },
      })
      // Keep the removal until agents.list confirms (reconcileOverlay).
      return ok ? { ok: true as const } : { ok: false as const, error }
    },
    createGroupSession: (input) => api.createGroupSession(input),
    deleteGroupSession: (sessionKey) => api.deleteGroupSession(sessionKey),
    setSessionLabel: (sessionKey, label) => api.setSessionLabel(sessionKey, label),
    createTeam: (input) => api.createTeam?.(input) ?? Promise.resolve(NO_TEAMS),
    updateTeam: (input) => api.updateTeam?.(input) ?? Promise.resolve(NO_TEAMS),
    deleteTeam: (id) => api.deleteTeam?.(id) ?? Promise.resolve(NO_TEAMS),
    agentToAgentPolicy: () => api.agentToAgentPolicy(),
    enableAgentToAgent: () => api.enableAgentToAgent(),
    accountCapabilities: () => {
      if (api.accountCapabilities) return api.accountCapabilities()
      const missing = { ok: false, error: 'Shared tools and skills need the desktop app.' } as const
      return Promise.resolve({ tools: missing, skills: missing })
    },
    modelChains: () =>
      api.modelChains
        ? api.modelChains()
        : Promise.resolve({ ok: false, error: 'Model fallbacks need the desktop app.' } as const),
    saveModelChain: (input) =>
      api.saveModelChain
        ? api.saveModelChain(input)
        : Promise.resolve({ ok: false, error: 'Model fallbacks need the desktop app.' } as const),
    requestScopeUpgrade: () => api.requestScopeUpgrade(),
  }
  return store
}

function settingsPatchNotice(
  agentId: string,
  patch: SettingsPatch,
): { agentId: string; label: string; rawText: string } | null {
  const parts: string[] = []
  if (patch.model !== undefined) {
    parts.push(patch.model ? `Model set to ${patch.model}` : 'Model reset to agent default')
  }
  if (patch.thinkingLevel !== undefined) {
    parts.push(
      patch.thinkingLevel
        ? `Reasoning set to ${patch.thinkingLevel}`
        : 'Reasoning reset to agent default',
    )
  }
  if (patch.permissionMode !== undefined) {
    const mode = patch.permissionMode
    parts.push(
      mode
        ? `Permission set to ${PERMISSION_COPY[mode].label}`
        : 'Permission reset to agent default',
    )
  }
  if (parts.length === 0) return null
  return {
    agentId,
    label: `Settings changed · ${parts[0] ?? 'Updated'}`,
    rawText: parts.join('. '),
  }
}
