import type { AccountCapabilities } from './account-capabilities'
import type { ModelChainsView, SaveModelChainInput, SaveModelChainResult } from './model-chains'
import type {
  AgentToAgentPolicyResult,
  CreateGroupSessionInput,
  CreateGroupSessionResult,
  DeleteGroupSessionResult,
  EnableAgentToAgentResult,
} from './groups'
import type { MaruServerStatus } from './connection'
import type { ConnectionProblem } from './problems'
import type { RoutineScheduleKind } from './routine-schedule'
import type { SaveTeamInput, ServerTeam, TeamResult } from './teams'
import type {
  ControlsTarget,
  ControlsView,
  PatchResult,
  SessionSettings,
  SettingsPatch,
} from './session-settings'

export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024

const BRIEFING_KEY_MARKERS = [':briefing', ':cron:'] as const

export function isBriefingSession(sessionKey: string): boolean {
  return BRIEFING_KEY_MARKERS.some((marker) => sessionKey.includes(marker))
}

/** Pending scope upgrade while connected on previously approved scopes. */
export type ScopeUpgradePending = {
  requestId: string | null
  missingScopes: readonly string[]
}

export type ConnectionState =
  | { kind: 'connecting' }
  | {
      kind: 'connected'
      serverVersion: string
      scopes: readonly string[]
      /** Methods the Gateway advertised when it accepted the connection. */
      methods: readonly string[]
      /**
       * Set when Maru connected with saved scopes after a full-scope connect
       * got pairing-required (usually missing `operator.admin`).
       */
      scopeUpgrade?: ScopeUpgradePending
    }
  | { kind: 'reconnecting'; retryInMs: number | null; problem: ConnectionProblem }
  | { kind: 'pairing-required'; requestId: string | null; deviceId: string }
  | { kind: 'unavailable'; problem: ConnectionProblem }

/** Presence on a bot avatar (spec 0018). Mapped from session / run / approval signals. */
export type AgentStatus = 'idle' | 'thinking' | 'working' | 'waiting' | 'blocked' | 'done'

export type Agent = {
  id: string
  name: string
  emoji: string | null
  /** Short role line from Gateway identity.theme (or null). */
  title: string | null
  isDefault: boolean
  status: AgentStatus
  unread: number
  /** Current action for hover / accessible name when the bot is busy. */
  activity: string | null
  /**
   * Set for a bot on a paired Maru Server; absent for a Gateway bot. A bot belongs to exactly one
   * backend until phase 4 of spec 0027 removes the Gateway.
   */
  backend?: 'maru-server'
}

/** Canonical one-conversation-per-bot session key (spec 0018). */
export function mainSessionKey(agentId: string): string {
  return `agent:${agentId}:main`
}

/** Older Maru-minted chat keys (`agent:<id>:maru-…`); hidden from the roster UI. */
export function isHistoricalMaruChat(sessionKey: string): boolean {
  return /^agent:[^:]+:maru-/.test(sessionKey)
}

export type Session = {
  key: string
  agentId: string
  title: string
  preview: string
  updatedAt: number
  unread: boolean
  /** Replies the user has not read: at least 1 while `unread`, 0 otherwise. */
  unreadCount: number
  /** Timestamp of the newest message the user has read. The NEW divider sits after it. */
  readThrough: number | null
  readSeq?: number
  running: boolean
  briefing: boolean
}

export type Routine = {
  id: string
  name: string
  agentId: string | null
  enabled: boolean
  /** Human-readable schedule, e.g. "Weekdays at 8:15 AM". */
  schedule: string
  /** Raw cron expression when the Gateway schedule is `kind: "cron"`. */
  cronExpr: string | null
  /** Timezone from the cron schedule object, when present. */
  tz: string | null
  /** Gateway schedule kind. Missing means `cron` when `cronExpr` is set, else `other`. */
  scheduleKind?: RoutineScheduleKind
  /** Interval in milliseconds when the schedule is `kind: "every"`. */
  everyMs?: number | null
  /** Run time (epoch ms) when the schedule is a one-shot `kind: "at"`. */
  atMs?: number | null
  /** Heartbeat and other OpenClaw-managed jobs: shown, never edited from Maru. */
  system?: boolean
  nextRunAt: number | null
  lastStatus: 'ok' | 'error' | 'skipped' | null
  /** Last or sticky session for this job, when the Gateway reported one. */
  sessionKey: string | null
  backend?: 'maru-server'
  prompt?: string
  weekly?: { days: number[]; times: RoutineClockTime[] }
}

export type RoutineClockTime = { hour: number; minute: number }

/** A weekly cron (days + clock times), a repeating interval, or a one-shot time. */
export type RoutineScheduleInput =
  | { kind?: 'cron'; days: number[]; times: RoutineClockTime[] }
  | { kind: 'every'; everyMs: number }
  | { kind: 'at'; atMs: number }

export type RoutineActionResult = { ok: true } | { ok: false; error: string }

export type RoutineDraftInput = {
  agentId: string
  name: string
  prompt: string
  schedule: RoutineScheduleInput
}

export type RoutineEditInput = {
  id: string
  name: string
  prompt: string
  schedule: RoutineScheduleInput
}

export type RoutineCard = {
  routine: string | null
  name: string
  error: boolean
  steps: RunStep[]
}

export type ConnectReason = 'install' | 'sign-in' | 'permission'

export type ConnectCard = {
  plugin: string | null
  connector: string | null
  label: string | null
  reason: ConnectReason
  connected: boolean
}

export type DraftState = 'pending' | 'allowed' | 'denied' | 'expired'

export type DraftPreview =
  | {
      form: 'mapped'
      to: string | null
      subject: string | null
      body: string | null
      attachments: string[]
    }
  | { form: 'table'; rows: { name: string; value: string }[] }

export type DraftCard = {
  approval: string
  state: DraftState
  address: string
  tool: string | null
  review: string | null
  expiresAt: number
  preview: DraftPreview
}

export type OpenRoutineResult = { ok: true; sessionKey: string } | { ok: false; error: string }

export type AssistantIndex = {
  connection: ConnectionState
  agents: Agent[]
  sessions: Session[]
  routines: Routine[]
  serverPaired?: boolean
  serverTeams?: ServerTeam[]
  server?: MaruServerStatus
}

export type RunState = 'running' | 'done' | 'error' | 'aborted'

export type StepStatus = 'running' | 'done' | 'error'

export type RunStep = {
  id: string
  tool: string
  title: string
  status: StepStatus
  startedAt: number
  endedAt: number | null
  input: string | null
  output: string | null
}

export type Run = {
  runId: string
  sessionKey: string
  agentId: string
  state: RunState
  startedAt: number
  endedAt: number | null
  progress: string | null
  draft: string
  error: string | null
  /** For a failed run, the `provider/model` it was on when it failed, when the Gateway said. */
  failedModel?: string | null
  steps: RunStep[]
}

/** One model tried for a Maru Server turn, in chain order. */
export type RunAttempt = {
  account: string
  accountLabel: string
  model: string
  outcome: 'answered' | 'failed' | 'skipped'
  error: string | null
}

/**
 * A turn the model could not answer: the provider's error and the model that gave it. A Maru
 * Server turn adds the models it tried and its id, which `conversation.retry` takes.
 */
export type RunFailure = {
  error: string
  model: string | null
  attempts?: RunAttempt[]
  turnId?: string
}

export type Subagent = {
  sessionKey: string
  parentSessionKey: string
  label: string
  model: string | null
  activity: string | null
  state: RunState
  startedAt: number
  endedAt: number | null
}

export type AttachmentInfo = {
  name: string
  mimeType: string
  size: number
  /** Browser-loadable preview when the protocol exposes one (`http(s)`, `data:`, `blob:`). */
  url?: string
  /** Non-loadable protocol ref such as `media://…`, kept for chips when no `url` exists. */
  ref?: string
  /** Absolute path on this machine when the desktop knows one (composer pick, `file://`). */
  localPath?: string
  alt?: string
}

export type ToolCall = { tool: string; title: string; input: string | null; output: string | null }

/** The message a user message replies to, as the Gateway stored it (`replyToId` and its preview). */
export type ReplyRef = { id: string; text: string; sender: string | null }

export type SenderKind = 'bot' | 'human' | 'unknown'

/**
 * OpenClaw input provenance on a transcript user message. Scheduler and heartbeat
 * turns use `kind: "internal_system"` with a cron/heartbeat `sourceTool`. Routed
 * inter-session prompts use `kind: "inter_session"` (optionally with `sourceRole`).
 */
export type MessageProvenance = {
  kind: string
  sourceTool?: string
  sourcePromptPrefix?: string
  jobId?: string
  runId?: string
  sourceSessionKey?: string
  sourceChannel?: string
  originSessionId?: string
  /** Present when the sender is a child subagent coordinating with its parent. */
  sourceRole?: 'subagent'
}

export type Message = {
  id: string
  role: 'user' | 'assistant' | 'system' | 'tool'
  text: string
  timestamp: number
  attachments: AttachmentInfo[]
  error: boolean
  tool: ToolCall | null
  replyTo?: ReplyRef
  /** Gateway input provenance when the transcript entry carries it. */
  provenance?: MessageProvenance
  /**
   * Gateway `display: false` marks host-generated execution inputs. Maru shows
   * those as compact system events instead of user bubbles. Omitted means a
   * normal visible message.
   */
  display?: boolean
  /** Set on a reply the bot delivered with the message tool. */
  delivery?: ReplyDelivery
  /** Set on an assistant entry the model failed to produce (`stopReason: "error"`, no text). */
  failure?: RunFailure
  /** Optional group origin metadata when a turn in `main` came from a group chat. */
  fromGroup?: string | { id?: string; name?: string }
  /**
   * Gateway `__openclaw.senderIsOwner`. Absent on older transcripts, which stay
   * owner bubbles. `false` is someone else.
   */
  senderIsOwner?: boolean
  senderId?: string
  senderName?: string
  senderKind?: SenderKind
  /** Explicit group display name when carried on a message from a group chat. */
  groupName?: string
  seq?: number
  card?: RoutineCard
  connect?: ConnectCard
  draft?: DraftCard
}

export function firstUnreadAfterSeq(messages: readonly Message[], readSeq: number): string | null {
  const index = messages.findIndex(
    (message) => message.role === 'assistant' && message.seq !== undefined && message.seq > readSeq,
  )
  return index > 0 ? (messages[index]?.id ?? null) : null
}

/**
 * One message-tool delivery. The Gateway can show it as a live tool result, a
 * delivery-mirror row, and a reloaded transcript row; `toolCallId` ties those copies
 * together. `final: false` is a progress send, so the turn's own final text still shows.
 */
export type ReplyDelivery = { toolCallId: string | null; final: boolean }

const SYNTHETIC_ID = /^(?:local-\d+|(?:user|assistant|system|tool):\d+)$|:tool:/

/**
 * True when the id names a transcript entry on the Gateway, so it can be the target of
 * `replyToId`, `sessions.rewind`, or a reaction. Optimistic and fallback ids cannot.
 */
export function isGatewayMessageId(id: string): boolean {
  return !SYNTHETIC_ID.test(id)
}

/**
 * True when this user turn is the owner's. Missing sender facts stay the owner,
 * so older transcripts do not change. `senderIsOwner: false` or a bot sender is not.
 */
export function isOwnerUserTurn(
  message: Pick<Message, 'role' | 'senderIsOwner' | 'senderKind'>,
): boolean {
  if (message.role !== 'user') return false
  if (message.senderIsOwner === false) return false
  if (message.senderIsOwner !== true && message.senderKind === 'bot') return false
  return true
}

/** Name on a user bubble. A turn that is not the owner's never says You. */
export function userBubbleName(
  message: Pick<Message, 'role' | 'senderIsOwner' | 'senderKind' | 'senderId' | 'senderName'>,
): string {
  if (isOwnerUserTurn(message)) return 'You'
  const name = message.senderName?.trim()
  if (name) return name
  const id = message.senderId?.trim()
  if (id) return id
  return message.senderKind === 'bot' ? 'Bot' : 'Sender'
}

/** OpenClaw silent / skip tokens that must not appear as chat bubbles. */
const SILENT_OUTPUT_TOKENS = new Set(['NO_REPLY', 'HEARTBEAT_OK', 'ANNOUNCE_SKIP', 'REPLY_SKIP'])

const SILENT_PHRASES = new Set(['visible reply sent.'])

/** True for empty text and Gateway control acks such as NO_REPLY. */
export function isSilentAssistantText(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed) return true
  if (SILENT_OUTPUT_TOKENS.has(trimmed.toUpperCase())) return true
  return SILENT_PHRASES.has(trimmed.toLowerCase())
}

export type OutgoingFile = { name: string; mimeType: string; data: Uint8Array }

/** OpenClaw `chat.send` queueMode when a run is already active. */
export type ChatQueueMode = 'steer' | 'followup' | 'collect' | 'interrupt'

export type SendInput = {
  sessionKey: string
  text: string
  files: OutgoingFile[]
  /** Gateway message id this message replies to. The Gateway shows the agent its text. */
  replyToId?: string
  /**
   * Gateway id of a user message to replace. The session rewinds to just before it, then the
   * new text is sent. With no files, the replaced message's attachments are sent again.
   */
  replaceId?: string
  /** When set, forwarded to Gateway `chat.send` (e.g. interrupt for Send now). */
  queueMode?: ChatQueueMode
  /** Set on the first send of a new chat: the Gateway creates it with these overrides. */
  newSession?: SessionSettings
  /**
   * Set on a new post in a group thread (spec 0018). `text` is then the coordinator's
   * version; a post that names members goes to their main chats with `userText` instead.
   */
  group?: GroupPost
}

/** A group post as the renderer knows it: Maru-local membership plus display names. */
export type GroupPost = {
  id: string
  name: string
  coordinatorId: string
  memberIds: string[]
  members: { id: string; name: string; displayName: string }[]
  /** The user's words without the coordinator preamble. */
  userText: string
}

/** `mine` is set when the backend knows whether the user is among the reactors. */
export type ReactionSummary = { emoji: string; count: number; mine?: boolean }

export type ReactInput = { sessionKey: string; messageId: string; emoji: string; remove: boolean }

export type ReactResult = { ok: true; reactions: ReactionSummary[] } | { ok: false; error: string }

export type SendResult = { ok: true; runId: string } | { ok: false; error: string }

/**
 * One page of a chat transcript. `hasMore` is false when this page reached the
 * start of the conversation. `replace` is a Gateway `windowReset`: the page is
 * a new tail, not rows to prepend.
 */
export type SessionHistory = {
  messages: Message[]
  hasMore: boolean
  replace?: boolean
}

export type AssistantPush =
  | { type: 'index'; index: AssistantIndex }
  | { type: 'run'; run: Run }
  | { type: 'subagent'; subagent: Subagent }
  | { type: 'message'; sessionKey: string; message: Message }
  | {
      type: 'backfill'
      sessionKey: string
      messages: Message[]
      hasMore?: boolean
      /** Gateway `windowReset`: this page replaces the transcript instead of merging. */
      replace?: boolean
    }
  | { type: 'open-session'; sessionKey: string }
  | { type: 'reactions'; sessionKey: string; messageId: string; reactions: ReactionSummary[] }

export type CreateAgentInput = {
  id?: string
  name: string
  title?: string | null
  model?: string | null
  instructions?: string | null
  emoji?: string | null
}

export type CreateAgentResult = { ok: true; agentId: string } | { ok: false; error: string }

export type DeleteAgentResult = { ok: true } | { ok: false; error: string }

export interface AssistantApi {
  snapshot(): Promise<{ index: AssistantIndex; runs: Run[]; subagents: Subagent[] }>
  /**
   * A `SessionHistory` reports whether an older page exists. A bare `Message[]`
   * (fake mode and older callers) does not, and the thread does not page it.
   */
  openSession(sessionKey: string | null): Promise<Message[] | SessionHistory>
  readSession(sessionKey: string): Promise<Message[] | SessionHistory>
  /** The previous page of a chat whose newest page reported `hasMore`. */
  loadOlder?(sessionKey: string): Promise<SessionHistory>
  /**
   * Tells the main process whether the open chat's thread is at the bottom. While it is and the
   * window is focused, new replies count as read.
   */
  reading?(sessionKey: string, atBottom: boolean): Promise<void>
  send(input: SendInput): Promise<SendResult>
  abort(sessionKey: string): Promise<void>
  /** Models, the chat's overrides, and the agent's defaults. A null session key reads a new chat. */
  controls(target: ControlsTarget): Promise<ControlsView>
  patchSession(sessionKey: string, patch: SettingsPatch): Promise<PatchResult>
  /** Runs a failed Maru Server turn again with `conversation.retry`. */
  retryTurn?(sessionKey: string, turnId: string): Promise<SendResult>
  /** Adds or removes the user's reaction on a message through `session.reactions.set`. */
  react(input: ReactInput): Promise<ReactResult>
  /** Reactions per message id, from `session.reactions.list`. Empty when the Gateway has none. */
  listReactions(sessionKey: string): Promise<Record<string, ReactionSummary[]>>
  setRoutineEnabled(id: string, enabled: boolean): Promise<RoutineActionResult>
  updateRoutineSchedule(id: string, schedule: RoutineScheduleInput): Promise<RoutineActionResult>
  runRoutine(id: string): Promise<RoutineActionResult>
  openRoutineSession(id: string): Promise<OpenRoutineResult>
  createRoutine?(input: RoutineDraftInput): Promise<RoutineActionResult>
  editRoutine?(input: RoutineEditInput): Promise<RoutineActionResult>
  deleteRoutine?(id: string): Promise<RoutineActionResult>
  /**
   * Creates a Gateway agent via `agents.create` (`operator.admin`) and writes
   * optional `IDENTITY.md` / `AGENTS.md` files.
   */
  createAgent?(input: CreateAgentInput): Promise<CreateAgentResult>
  /**
   * Removes a Gateway agent via `agents.delete` (`operator.admin`).
   * Refuses the default bot; the UI also blocks delete without confirmation.
   */
  deleteAgent(agentId: string): Promise<DeleteAgentResult>
  /**
   * Creates a Gateway session for a bot group (`sessions.create` with label).
   * Member lists stay in Maru local metadata (spec 0018 phase 3).
   */
  createGroupSession(input: CreateGroupSessionInput): Promise<CreateGroupSessionResult>
  /** Deletes a group session via `sessions.delete` after local confirm. */
  deleteGroupSession(sessionKey: string): Promise<DeleteGroupSessionResult>
  /** Renames a session label (`sessions.patch`) — used when renaming a group. */
  setSessionLabel(
    sessionKey: string,
    label: string,
  ): Promise<{ ok: true } | { ok: false; error: string }>
  createTeam?(input: SaveTeamInput): Promise<TeamResult>
  updateTeam?(input: SaveTeamInput): Promise<TeamResult>
  deleteTeam?(id: string): Promise<TeamResult>
  /** Reads `tools.agentToAgent` from Gateway `config.get` (defaults enabled). */
  agentToAgentPolicy(): Promise<AgentToAgentPolicyResult>
  /**
   * Enables cross-agent messaging with `config.patch` after an explicit UI confirm.
   * Never called without that dialog.
   */
  enableAgentToAgent(): Promise<EnableAgentToAgentResult>
  /** Tools (`tools.catalog`) and skills (`skills.status`) shared by every bot. Never rejects. */
  accountCapabilities?(): Promise<AccountCapabilities>
  /** Each bot's primary model and ordered fallbacks, from `agents.list`. Never rejects. */
  modelChains?(): Promise<ModelChainsView>
  /** Saves one bot's chain with `config.patch` (`operator.admin`), only when the user saves. */
  saveModelChain?(input: SaveModelChainInput): Promise<SaveModelChainResult>
  /** Retries a full-scope connect while running on approved scopes (scope upgrade). */
  requestScopeUpgrade(): Promise<void>
  subscribe(listener: (push: AssistantPush) => void): () => void
}

export const ASSISTANT_CHANNELS = {
  snapshot: 'assistant:snapshot',
  openSession: 'assistant:open-session',
  readSession: 'assistant:read-session',
  loadOlder: 'assistant:load-older',
  reading: 'assistant:reading',
  send: 'assistant:send',
  abort: 'assistant:abort',
  retryTurn: 'assistant:retry-turn',
  controls: 'assistant:controls',
  patchSession: 'assistant:patch-session',
  react: 'assistant:react',
  listReactions: 'assistant:list-reactions',
  setRoutineEnabled: 'assistant:set-routine-enabled',
  updateRoutineSchedule: 'assistant:update-routine-schedule',
  runRoutine: 'assistant:run-routine',
  openRoutineSession: 'assistant:open-routine-session',
  createRoutine: 'assistant:create-routine',
  editRoutine: 'assistant:edit-routine',
  deleteRoutine: 'assistant:delete-routine',
  createAgent: 'assistant:create-agent',
  deleteAgent: 'assistant:delete-agent',
  createGroupSession: 'assistant:create-group-session',
  deleteGroupSession: 'assistant:delete-group-session',
  setSessionLabel: 'assistant:set-session-label',
  createTeam: 'assistant:create-team',
  updateTeam: 'assistant:update-team',
  deleteTeam: 'assistant:delete-team',
  agentToAgentPolicy: 'assistant:agent-to-agent-policy',
  enableAgentToAgent: 'assistant:enable-agent-to-agent',
  accountCapabilities: 'assistant:account-capabilities',
  modelChains: 'assistant:model-chains',
  saveModelChain: 'assistant:save-model-chain',
  requestScopeUpgrade: 'assistant:request-scope-upgrade',
  push: 'assistant:push',
} as const
