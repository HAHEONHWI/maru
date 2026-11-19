import type { BridgeStatus, reduceReply } from '@chaeyn/maru-openclaw-bridge/core'
import { problemFromStatus } from '../connection/problem'
import { takeMediaDirectives } from './agentMedia'
import { isSilentAssistantText, projectChatHistory, readReplyDelivery } from './chatDisplay'
import { parseSessionSettings } from './controls'
import type {
  AttachmentInfo,
  ConnectionState,
  GroupPost,
  Message,
  MessageProvenance,
  SenderKind,
  OutgoingFile,
  ReactInput,
  ReactionSummary,
  ReplyRef,
  Routine,
  RunFailure,
  RunStep,
  ScopeUpgradePending,
  SendInput,
} from '../../shared/assistant'
import { isInternalPreviewText, sanitizeSessionPreviewText } from '../../shared/sessionPreview'
import type { RoutineScheduleKind } from '../../shared/routine-schedule'
import { formatSchedule } from './schedule'

export type ChatEvent = Parameters<typeof reduceReply>[1]

export type AgentProfile = {
  id: string
  name: string
  emoji: string | null
  /** Short role line; Gateway `identity.theme` when present. */
  title: string | null
  isDefault: boolean
}

export type RunOutcome = 'done' | 'error' | 'aborted'

export type SessionRecord = {
  key: string
  agentId: string
  parentKey: string | null
  title: string | null
  preview: string
  updatedAt: number
  unread: boolean
  running: boolean
  attention: 'needs-user' | 'error' | null
  outcome: RunOutcome | null
  model: string | null
  startedAt: number | null
  endedAt: number | null
  /** Replies that finished since the user last read the session. Maru's own count. */
  unreadReplies: number
  /** Timestamp of the newest message the user has read, or null before the first read. */
  readThrough: number | null
}

/** What a Gateway row can say about a session. The reading fields belong to Maru. */
export type SessionFields = Partial<
  Omit<SessionRecord, 'key' | 'agentId' | 'unreadReplies' | 'readThrough'>
>

export type SessionChange =
  | { kind: 'removed'; key: string }
  | { kind: 'updated'; key: string; agentId: string | null; fields: SessionFields }

export type StepUpdate = { id: string } & Partial<
  Pick<RunStep, 'tool' | 'title' | 'status' | 'input' | 'output'>
>

export type RunEnd = { outcome: RunOutcome; error: string | null; reply: string | null }

export type AgentSignal =
  | { kind: 'step'; step: StepUpdate }
  | { kind: 'model'; model: string }
  | { kind: 'end'; end: RunEnd }

export type AgentFrame = {
  runId: string
  sessionKey: string
  agentId: string | null
  parentKey: string | null
  signal: AgentSignal | null
  /** Set only when the Gateway marks the event as a heartbeat. */
  heartbeat?: boolean
}

type Raw = Record<string, unknown>

function isRecord(value: unknown): value is Raw {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function rows(value: unknown, field: string): Raw[] {
  return isRecord(value) && Array.isArray(value[field]) ? value[field].filter(isRecord) : []
}

function blocksOf(message: Raw): Raw[] {
  return Array.isArray(message.content) ? message.content.filter(isRecord) : []
}

export function agentIdFromKey(sessionKey: string): string | null {
  const [scope, agentId] = sessionKey.split(':')
  return scope === 'agent' && agentId ? agentId : null
}

export function sessionRecord(
  key: string,
  agentId: string,
  fields: SessionFields = {},
): SessionRecord {
  return {
    key,
    agentId,
    parentKey: null,
    title: null,
    preview: '',
    updatedAt: 0,
    unread: false,
    running: false,
    attention: null,
    outcome: null,
    model: null,
    startedAt: null,
    endedAt: null,
    unreadReplies: 0,
    readThrough: null,
    ...fields,
  }
}

export function parseAgents(raw: unknown): AgentProfile[] {
  const defaultId = isRecord(raw) ? str(raw.defaultId) : null
  return rows(raw, 'agents').flatMap((row): AgentProfile[] => {
    const id = str(row.id)
    if (!id) return []
    const identity = isRecord(row.identity) ? row.identity : {}
    return [
      {
        id,
        name: str(identity.name) ?? str(row.name) ?? id,
        emoji: str(identity.emoji),
        title: str(identity.theme),
        isDefault: id === defaultId,
      },
    ]
  })
}

const NEEDS_USER_ATTENTION = new Set(['hand', 'key', 'lock', 'flag'])

const ROW_OUTCOMES: Partial<Record<string, RunOutcome>> = {
  done: 'done',
  failed: 'error',
  timeout: 'error',
  killed: 'aborted',
  interrupted: 'aborted',
}

function readAttention(agentStatus: unknown): SessionRecord['attention'] {
  if (!isRecord(agentStatus)) return null
  if (agentStatus.attention === 'alert') return 'error'
  return NEEDS_USER_ATTENTION.has(String(agentStatus.attention)) ? 'needs-user' : null
}

function readSessionFields(row: Raw): SessionFields {
  const fields: SessionFields = {}
  const parentKey = str(row.spawnedBy) ?? str(row.parentSessionKey)
  if (parentKey) fields.parentKey = parentKey
  const title = str(row.label) ?? str(row.displayName) ?? str(row.derivedTitle)
  // Never put scheduler / automation prompts in the session title.
  if (title && !isInternalPreviewText(title)) fields.title = title
  if (typeof row.lastMessagePreview === 'string') {
    fields.preview = sanitizeSessionPreviewText(row.lastMessagePreview)
  }
  const updatedAt = num(row.updatedAt)
  if (updatedAt !== null) fields.updatedAt = updatedAt
  if (typeof row.unread === 'boolean') fields.unread = row.unread
  const status = str(row.status)
  if (typeof row.hasActiveRun === 'boolean') fields.running = row.hasActiveRun
  else if (status) fields.running = status === 'running' || status === 'queued'
  if (status) fields.outcome = ROW_OUTCOMES[status] ?? null
  if ('agentStatus' in row) fields.attention = readAttention(row.agentStatus)
  const model = str(row.model)
  if (model) fields.model = model
  if ('startedAt' in row) fields.startedAt = num(row.startedAt)
  const endedAt = num(row.endedAt) ?? (status && ROW_OUTCOMES[status] ? finishedAt(row) : null)
  if ('endedAt' in row || endedAt !== null) fields.endedAt = endedAt
  return fields
}

/** Finished rows can omit endedAt; without it a done child would count up from its start forever. */
function finishedAt(row: Raw): number | null {
  const startedAt = num(row.startedAt)
  const runtimeMs = num(row.runtimeMs)
  if (startedAt !== null && runtimeMs !== null) return startedAt + runtimeMs
  return num(row.updatedAt)
}

export function parseSessions(raw: unknown): SessionRecord[] {
  return rows(raw, 'sessions').flatMap((row): SessionRecord[] => {
    const key = str(row.key)
    const agentId = str(row.agentId) ?? (key ? agentIdFromKey(key) : null)
    if (!key || !agentId || row.archived === true) return []
    return [sessionRecord(key, agentId, readSessionFields(row))]
  })
}

export function parseSessionChange(payload: unknown): SessionChange | null {
  if (!isRecord(payload)) return null
  const key = str(payload.sessionKey)
  if (!key) return null
  if (payload.reason === 'delete' || payload.archived === true) return { kind: 'removed', key }
  const session = isRecord(payload.session) ? payload.session : {}
  return {
    kind: 'updated',
    key,
    agentId: str(payload.agentId) ?? str(session.agentId) ?? agentIdFromKey(key),
    fields: readSessionFields({ ...session, ...payload }),
  }
}

function routineStatus(value: unknown): Routine['lastStatus'] {
  return value === 'ok' || value === 'error' || value === 'skipped' ? value : null
}

function cronFields(schedule: unknown): { expr: string | null; tz: string | null } {
  if (!isRecord(schedule) || str(schedule.kind) !== 'cron') return { expr: null, tz: null }
  return { expr: str(schedule.expr), tz: str(schedule.tz) }
}

function scheduleKindOf(schedule: unknown): RoutineScheduleKind {
  const kind = isRecord(schedule) ? str(schedule.kind) : null
  return kind === 'cron' || kind === 'every' || kind === 'at' ? kind : 'other'
}

/** OpenClaw-managed jobs (the heartbeat, or ones the Gateway flags) stay read-only in Maru. */
function isSystemJob(job: Raw, id: string, name: string): boolean {
  if (job.system === true || job.builtin === true || job.managed === true) return true
  return /\bheartbeat\b/i.test(id) || /\bheartbeat\b/i.test(name)
}

export function parseRoutines(raw: unknown): Routine[] {
  return rows(raw, 'jobs').flatMap((job): Routine[] => {
    const id = str(job.id)
    if (!id) return []
    const state = isRecord(job.state) ? job.state : {}
    const cron = cronFields(job.schedule)
    const name = str(job.displayName) ?? str(job.name) ?? id
    const schedule = isRecord(job.schedule) ? job.schedule : {}
    const atMs = typeof schedule.at === 'string' ? Date.parse(schedule.at) : num(schedule.atMs)
    return [
      {
        id,
        name,
        agentId: str(job.agentId) ?? str(job.effectiveAgentId),
        enabled: job.enabled !== false,
        schedule: formatSchedule(job.schedule),
        cronExpr: cron.expr,
        tz: cron.tz,
        scheduleKind: scheduleKindOf(job.schedule),
        everyMs: num(schedule.everyMs),
        atMs: atMs !== null && Number.isFinite(atMs) ? atMs : null,
        system: isSystemJob(job, id, name),
        nextRunAt: num(job.nextRunAtMs) ?? num(state.nextRunAtMs),
        lastStatus: routineStatus(job.lastRunStatus ?? state.lastRunStatus),
        sessionKey: str(job.sessionKey) ?? str(state.sessionKey),
      },
    ]
  })
}

/** Pulls the newest run's session key from a `cron.runs` payload. */
export function parseRoutineRunSessionKey(raw: unknown): string | null {
  const entries = [...rows(raw, 'entries'), ...rows(raw, 'runs'), ...rows(raw, 'jobs')]
  for (const entry of entries) {
    const key = str(entry.sessionKey)
    if (key) return key
  }
  return str(isRecord(raw) ? raw.sessionKey : null)
}

const MISSING_SCOPE_IN_MESSAGE = /\bmissing scope:\s*([a-z0-9._-]+)/i

/**
 * Turns a Gateway rejection into a precise reason (missing method/scope), not a bare
 * "request failed". `MISSING_SCOPE` lives in `details.code` (top-level is usually
 * `FORBIDDEN`); older Gateways only put it in the message.
 */
export function formatGatewayError(error: unknown, method: string): string {
  const failure = gatewayFailure(error)
  if (failure) {
    const missing = missingScope(failure)
    if (missing) {
      const needs =
        missing.requiredScopes.length > 0 ? ` (requires ${missing.requiredScopes.join(', ')})` : ''
      return `Gateway denied ${method}: missing scope ${missing.missingScope}${needs}`
    }
    if (
      /unknown method|method not found|not (?:supported|available|implemented)/i.test(
        failure.message,
      ) ||
      (failure.code === 'INVALID_REQUEST' && /method/i.test(failure.message))
    ) {
      return `Gateway does not support ${method}: ${failure.message}`
    }
    return `Gateway rejected ${method} (${failure.code}): ${failure.message}`
  }
  const message = error instanceof Error ? error.message : String(error)
  if (/unknown method|method not found|not (?:supported|available|implemented)/i.test(message)) {
    return `Gateway does not support ${method}: ${message}`
  }
  return message
}

function missingScope(failure: {
  code: string
  message: string
  details?: unknown
}): { missingScope: string; requiredScopes: string[] } | null {
  const details = isRecord(failure.details) ? failure.details : null
  if (details && (details.code === 'MISSING_SCOPE' || failure.code === 'MISSING_SCOPE')) {
    const missing = str(details.missingScope)
    const required = Array.isArray(details.requiredScopes)
      ? details.requiredScopes.filter((scope): scope is string => typeof scope === 'string')
      : []
    if (missing) return { missingScope: missing, requiredScopes: required }
  }
  if (failure.code === 'FORBIDDEN' || failure.code === 'INVALID_REQUEST') {
    const fromMessage = failure.message.match(MISSING_SCOPE_IN_MESSAGE)?.[1]
    if (fromMessage) return { missingScope: fromMessage, requiredScopes: [fromMessage] }
  }
  return null
}

function gatewayFailure(
  error: unknown,
): { code: string; message: string; details?: unknown } | null {
  if (!isRecord(error)) return null
  const code =
    (typeof error.gatewayCode === 'string' && error.gatewayCode) ||
    (typeof error.code === 'string' && error.code) ||
    null
  const message = typeof error.message === 'string' ? error.message : null
  if (!code || !message) return null
  return { code, message, details: error.details }
}

export const TOOL_TEXT_LIMIT = 4096
const TOOL_TITLE_CHARS = 80
const TOOL_LABELS: Partial<Record<string, string>> = {
  sessions_spawn: 'Sub-agent',
  sessions_yield: 'Yield',
}
const TOOL_SUBJECT_FIELDS = ['command', 'label', 'path', 'file_path', 'query', 'url'] as const

function clip(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text
}

// MCP-routed tools arrive as mcp__<server>__<tool> in transcripts and tool events.
function toolName(raw: unknown): string {
  return (str(raw) ?? 'tool').replace(/^mcp__.+?__/, '')
}

function toolLabel(tool: string): string {
  return TOOL_LABELS[tool] ?? `${tool.charAt(0).toUpperCase()}${tool.slice(1).replaceAll('_', ' ')}`
}

function toolTitle(tool: string, args: unknown): string {
  const subject = isRecord(args)
    ? TOOL_SUBJECT_FIELDS.map((field) => str(args[field])).find((value) => value !== null)
    : null
  const line = subject?.split('\n')[0]?.trim()
  return line ? `${toolLabel(tool)} ${clip(line, TOOL_TITLE_CHARS)}` : toolLabel(tool)
}

function toolInput(args: unknown): string | null {
  if (args === undefined || args === null) return null
  const text =
    typeof args === 'string'
      ? args
      : ((isRecord(args) ? str(args.command) : null) ?? JSON.stringify(args, null, 2))
  return clip(text, TOOL_TEXT_LIMIT)
}

function toolOutput(content: unknown): string | null {
  if (content === undefined || content === null) return null
  const texts = Array.isArray(content)
    ? content
        .filter(isRecord)
        .flatMap((block) => (typeof block.text === 'string' ? [block.text] : []))
    : []
  const text =
    typeof content === 'string'
      ? content
      : texts.length > 0
        ? texts.join('\n')
        : JSON.stringify(content, null, 2)
  return clip(text, TOOL_TEXT_LIMIT)
}

const OCTET_STREAM = 'application/octet-stream'
const ATTACHMENT_BLOCKS = new Set(['image', 'file', 'document'])
const TOOL_CALL_BLOCKS = new Set(['toolCall', 'toolcall', 'tool_use'])
const TOOL_RESULT_BLOCKS = new Set(['toolResult', 'tool_result'])
const MEDIA_NOTE = /^\[media attached(?: \d+\/\d+)?: (.*)\]$/
const MEDIA_COUNT = /^\d+ files$/
const INLINED_FILE = /<file name="[^"]*"[^>]*>[\s\S]*?<\/file>/g

function isDisplayableUrl(value: string): boolean {
  return /^(https?:|data:|blob:)/i.test(value)
}

function dataUrlFromContent(mimeType: string, content: unknown): string | null {
  if (typeof content !== 'string' || content === '') return null
  if (content.startsWith('data:')) return content
  return `data:${mimeType};base64,${content}`
}

function readAttachment(block: Raw): AttachmentInfo {
  const mimeType =
    str(block.mimeType) ?? str(block.mediaType) ?? str(block.contentType) ?? OCTET_STREAM
  const alt = str(block.alt) ?? str(block.altText) ?? undefined
  const name = str(block.fileName) ?? str(block.name) ?? alt ?? String(block.type)
  const size = num(block.sizeBytes) ?? num(block.size) ?? 0
  const refCandidate =
    str(block.url) ?? str(block.path) ?? str(block.source) ?? str(block.uri) ?? null
  const fromContent = dataUrlFromContent(mimeType, block.content ?? block.data)
  const url =
    fromContent ?? (refCandidate && isDisplayableUrl(refCandidate) ? refCandidate : undefined)
  const ref = !url && refCandidate ? refCandidate : undefined
  return {
    name,
    mimeType,
    size,
    ...(url ? { url } : {}),
    ...(ref ? { ref } : {}),
    ...(alt ? { alt } : {}),
  }
}

function basename(ref: string): string {
  return ref.split('/').at(-1) || ref
}

function unquote(quoted: string): string {
  try {
    return JSON.parse(`"${quoted}"`) as string
  } catch {
    return quoted
  }
}

function readStoredMedia(meta: Raw): Map<string, AttachmentInfo> {
  const media = new Map<string, AttachmentInfo>()
  for (const entry of Array.isArray(meta.media) ? meta.media.filter(isRecord) : []) {
    const ref = str(entry.url) ?? str(entry.path)
    if (ref)
      media.set(ref, { ...readAttachment(entry), name: str(entry.fileName) ?? basename(ref) })
  }
  return media
}

// Transcripts store non-image files as media notes plus the extracted file body in the user text.
function stripMediaNotes(text: string, media: Map<string, AttachmentInfo>): string {
  const structured = new Set(media.keys())
  const kept: string[] = []
  for (const line of text.replace(INLINED_FILE, '').split('\n')) {
    const note = MEDIA_NOTE.exec(line.trim())?.[1]
    if (note === undefined) {
      kept.push(line)
      continue
    }
    const ref = note.split(/ \(| \| | "/)[0] ?? note
    if (MEDIA_COUNT.test(note) || structured.has(ref)) continue
    const quotedName = / "((?:[^"\\]|\\.)*)"$/.exec(note)?.[1]
    const previous = media.get(ref)
    media.set(ref, {
      name: quotedName ? unquote(quotedName) : (previous?.name ?? basename(ref)),
      mimeType: / \(([^)]+)\)/.exec(note)?.[1] ?? previous?.mimeType ?? OCTET_STREAM,
      size: previous?.size ?? 0,
      ...(previous?.url
        ? { url: previous.url }
        : isDisplayableUrl(ref)
          ? { url: ref }
          : { ref: previous?.ref ?? ref }),
      ...(previous?.alt ? { alt: previous.alt } : {}),
    })
  }
  return kept.join('\n').trim()
}

type ToolResult = { output: string | null; error: boolean }

function readToolResult(source: Raw): ToolResult {
  return {
    output: toolOutput(source.content),
    error: source.isError === true || source.is_error === true,
  }
}

// Results arrive as separate toolResult messages or as tool_result blocks next to the call.
function collectToolResults(messages: Raw[]): Map<string, ToolResult> {
  const results = new Map<string, ToolResult>()
  for (const message of messages) {
    const ownId =
      message.role === 'toolResult' ? (str(message.toolCallId) ?? str(message.tool_use_id)) : null
    if (ownId) results.set(ownId, readToolResult(message))
    for (const block of blocksOf(message)) {
      const id = str(block.tool_use_id) ?? str(block.toolCallId)
      if (TOOL_RESULT_BLOCKS.has(String(block.type)) && id) results.set(id, readToolResult(block))
    }
  }
  return results
}

function toolMessage(
  block: Raw,
  fallbackId: string,
  timestamp: number,
  results: ReadonlyMap<string, ToolResult>,
): Message {
  const callId = str(block.id) ?? str(block.toolCallId)
  const tool = toolName(block.name)
  const args = block.arguments ?? block.input
  const result = callId ? results.get(callId) : undefined
  return {
    id: callId ?? fallbackId,
    role: 'tool',
    text: '',
    timestamp,
    attachments: [],
    error: result?.error ?? false,
    tool: {
      tool,
      title: toolTitle(tool, args),
      input: toolInput(args),
      output: result?.output ?? null,
    },
  }
}

// One transcript entry becomes its text message followed by one tool message per tool call.
function parseMessages(
  raw: unknown,
  fallbackId: string | null,
  results: ReadonlyMap<string, ToolResult>,
  sessionKey: string | null,
): Message[] {
  if (!isRecord(raw)) return []
  const { role } = raw
  if (role !== 'user' && role !== 'assistant' && role !== 'system') return []
  const blocks = blocksOf(raw)
  const content =
    typeof raw.content === 'string'
      ? raw.content
      : blocks
          .flatMap((block) =>
            block.type === 'text' && typeof block.text === 'string' ? [block.text] : [],
          )
          .join('')
  const meta = isRecord(raw.__openclaw) ? raw.__openclaw : {}
  const media = readStoredMedia(meta)
  const directives = role === 'assistant' ? takeMediaDirectives(content, sessionKey) : null
  const text = role === 'user' ? stripMediaNotes(content, media) : (directives?.text ?? content)
  const attachments = [
    ...blocks.filter((block) => ATTACHMENT_BLOCKS.has(String(block.type))).map(readAttachment),
    ...media.values(),
    ...(directives?.attachments ?? []),
  ]
  const timestamp = num(raw.timestamp) ?? 0
  const id = str(meta.id) ?? fallbackId ?? `${role}:${String(timestamp)}`
  const tools = blocks
    .filter((block) => TOOL_CALL_BLOCKS.has(String(block.type)))
    .map((block, index) => toolMessage(block, `${id}:tool:${String(index)}`, timestamp, results))
  if (text.trim() === '' && attachments.length === 0) {
    // A failed model call saves an empty assistant entry; keep it so the chat can say so.
    const failure = role === 'assistant' ? readFailure(raw) : null
    if (!failure) return tools
    const failed: Message = { id, role, text: '', timestamp, attachments, error: true, tool: null }
    return [{ ...failed, failure }, ...tools]
  }
  const replyTo = readReplyRef(meta)
  const provenance = readProvenance(raw.provenance)
  const display = raw.display === false ? false : undefined
  const delivery = readReplyDelivery(raw)
  const senderIsOwner = typeof meta.senderIsOwner === 'boolean' ? meta.senderIsOwner : undefined
  const senderId = str(meta.senderId) ?? undefined
  const senderName = str(meta.senderName) ?? undefined
  const senderKind = readSenderKind(meta.senderIdentity)
  return [
    {
      id,
      role,
      text,
      timestamp,
      attachments,
      error: raw.stopReason === 'error',
      tool: null,
      ...(replyTo ? { replyTo } : {}),
      ...(provenance ? { provenance } : {}),
      ...(display === false ? { display } : {}),
      ...(delivery ? { delivery } : {}),
      ...(senderIsOwner !== undefined ? { senderIsOwner } : {}),
      ...(senderId ? { senderId } : {}),
      ...(senderName ? { senderName } : {}),
      ...(senderKind ? { senderKind } : {}),
    },
    ...tools,
  ]
}

/** The provider error on an assistant entry or `final` message with `stopReason: "error"`. */
export function readFailure(raw: unknown): RunFailure | null {
  if (!isRecord(raw) || raw.stopReason !== 'error') return null
  return {
    error: str(raw.errorMessage) ?? 'The model returned an error without details.',
    model: readModelRef(raw),
  }
}

/** `provider/model` from a message's `provider` and `model` fields. */
function readModelRef(raw: Raw): string | null {
  const model = str(raw.model)
  if (!model) return null
  const provider = str(raw.provider)
  return provider && !model.startsWith(`${provider}/`) ? `${provider}/${model}` : model
}

function isSenderKind(value: unknown): value is SenderKind {
  return value === 'bot' || value === 'human' || value === 'unknown'
}

function readSenderKind(identity: unknown): SenderKind | undefined {
  if (!isRecord(identity)) return undefined
  const type = identity.type
  if (type !== 'profile' && type !== 'remote' && type !== 'observation') return undefined
  return isSenderKind(identity.senderKind) ? identity.senderKind : undefined
}

/** Reads `replyToId` and `replyToPreview` that the Gateway stores on a user message it got with `replyToId`. */
function readReplyRef(meta: Raw): ReplyRef | null {
  const id = str(meta.replyToId)
  if (!id) return null
  const preview = isRecord(meta.replyToPreview) ? meta.replyToPreview : {}
  return { id, text: str(preview.text) ?? '', sender: str(preview.senderLabel) }
}

/** Reads OpenClaw `provenance` on a transcript message (cron / heartbeat / handoff). */
function readProvenance(value: unknown): MessageProvenance | undefined {
  if (!isRecord(value)) return undefined
  const kind = str(value.kind)
  if (!kind) return undefined
  const provenance: MessageProvenance = { kind }
  for (const key of [
    'sourceTool',
    'sourcePromptPrefix',
    'jobId',
    'runId',
    'sourceSessionKey',
    'sourceChannel',
    'originSessionId',
  ] as const) {
    const next = str(value[key])
    if (next) provenance[key] = next
  }
  if (value.sourceRole === 'subagent') provenance.sourceRole = 'subagent'
  return provenance
}

function readSummaries(value: unknown): ReactionSummary[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((row) => {
    if (!isRecord(row)) return []
    const emoji = str(row.emoji)
    const count = num(row.count)
    return emoji && count && count > 0 ? [{ emoji, count }] : []
  })
}

/** Reads a `session.reactions.set` result. */
export function parseReactionSet(raw: unknown): ReactionSummary[] {
  return isRecord(raw) ? readSummaries(raw.reactions) : []
}

/** Reads a `session.reactions.list` result: reactions per message id. */
export function parseReactionList(raw: unknown): Record<string, ReactionSummary[]> {
  const byMessage = isRecord(raw) && isRecord(raw.reactions) ? raw.reactions : {}
  return Object.fromEntries(
    Object.entries(byMessage).flatMap(([messageId, value]) => {
      const summaries = readSummaries(value)
      return summaries.length ? [[messageId, summaries]] : []
    }),
  )
}

export function parseMessage(raw: unknown, sessionKey: string | null = null): Message[] {
  return parseMessages(raw, null, collectToolResults(isRecord(raw) ? [raw] : []), sessionKey)
}

export function parseHistory(raw: unknown): Message[] {
  const projected = projectChatHistory(rows(raw, 'messages')).filter(isRecord)
  const results = collectToolResults(projected)
  // Silent control tokens stay in the Message[] so briefing quiet detection can
  // see them; the chat timeline hides them (see timeline.ts).
  const sessionKey = isRecord(raw) ? str(raw.sessionKey) : null
  return projected.flatMap((message) => parseMessages(message, null, results, sessionKey))
}

export function parseSessionMessage(
  payload: unknown,
): { sessionKey: string; messages: Message[] } | null {
  if (!isRecord(payload)) return null
  const sessionKey = str(payload.sessionKey)
  const raw = payload.message
  // A single live row cannot pair message-tool call+result; projectChatHistory still
  // keeps delivery-mirror assistants and drops silent-only rows when a mirror exists.
  const projected = projectChatHistory(isRecord(raw) ? [raw] : []).filter(isRecord)
  const messages = projected
    .flatMap((message) =>
      parseMessages(message, str(payload.messageId), collectToolResults([message]), sessionKey),
    )
    .filter(
      (message) =>
        message.role !== 'assistant' ||
        !isSilentAssistantText(message.text) ||
        message.attachments.length > 0,
    )
  return sessionKey && messages.length > 0 ? { sessionKey, messages } : null
}

export function parseChatEvent(payload: unknown): ChatEvent | null {
  if (
    !isRecord(payload) ||
    !str(payload.runId) ||
    !str(payload.sessionKey) ||
    typeof payload.seq !== 'number' ||
    typeof payload.state !== 'string'
  ) {
    return null
  }
  return payload as ChatEvent
}

const FAILED_ITEM_STATUSES = new Set(['failed', 'blocked'])

function itemSignal(data: Raw): AgentSignal | null {
  const id = str(data.toolCallId) ?? str(data.itemId)
  if (data.kind !== 'tool' || !id) return null
  const step: StepUpdate = {
    id,
    tool: toolName(data.name),
    status:
      data.phase !== 'end'
        ? 'running'
        : FAILED_ITEM_STATUSES.has(String(data.status))
          ? 'error'
          : 'done',
  }
  const title = str(data.title)
  if (title) step.title = title
  return { kind: 'step', step }
}

function toolSignal(data: Raw): AgentSignal | null {
  const id = str(data.toolCallId)
  if (!id) return null
  const step: StepUpdate = { id, tool: toolName(data.name) }
  const input = toolInput(data.args)
  if (input !== null) step.input = input
  if (data.phase === 'result') {
    step.output = toolOutput(data.result) ?? ''
    step.status = data.isError === true ? 'error' : 'done'
  }
  return { kind: 'step', step }
}

function lifecycleSignal(data: Raw): AgentSignal | null {
  if (data.phase === 'model') {
    const model = str(data.model)
    return model ? { kind: 'model', model } : null
  }
  // The model in use changes along the fallback chain; the last one tried is the one that failed.
  if (data.phase === 'fallback') {
    const model = readModelRef({ provider: data.activeProvider, model: data.activeModel })
    return model ? { kind: 'model', model } : null
  }
  if (data.phase === 'fallback_step') {
    const model =
      data.fallbackStepFinalOutcome === 'next_fallback'
        ? str(data.fallbackStepToModel)
        : data.fallbackStepFinalOutcome === 'chain_exhausted'
          ? str(data.fallbackStepFromModel)
          : null
    return model ? { kind: 'model', model } : null
  }
  if (data.phase !== 'finishing' && data.phase !== 'end' && data.phase !== 'error') return null
  const error =
    str(data.error) ?? (data.phase === 'error' || data.stopReason === 'error' ? 'Run failed' : null)
  const reply = isRecord(data.terminalReply) ? data.terminalReply : {}
  return {
    kind: 'end',
    end: {
      outcome: data.aborted === true ? 'aborted' : error ? 'error' : 'done',
      error,
      reply: reply.disposition === 'visible' ? str(reply.text) : null,
    },
  }
}

// Parses both `agent` frames and `session.tool` frames; they share one run envelope.
export function parseAgentFrame(payload: unknown): AgentFrame | null {
  if (!isRecord(payload)) return null
  const runId = str(payload.runId)
  const sessionKey = str(payload.sessionKey)
  if (!runId || !sessionKey) return null
  const data = isRecord(payload.data) ? payload.data : {}
  const signal =
    payload.stream === 'item'
      ? itemSignal(data)
      : payload.stream === 'tool'
        ? toolSignal(data)
        : payload.stream === 'lifecycle'
          ? lifecycleSignal(data)
          : null
  const frame: AgentFrame = {
    runId,
    sessionKey,
    agentId: str(payload.agentId),
    parentKey: str(payload.spawnedBy),
    signal,
  }
  if (payload.isHeartbeat === true) frame.heartbeat = true
  return frame
}

export function readRunId(ack: unknown): string | null {
  return isRecord(ack) ? str(ack.runId) : null
}

export function toConnection(
  status: BridgeStatus,
  deviceId: string,
  scopeUpgrade?: ScopeUpgradePending,
): ConnectionState {
  switch (status.kind) {
    case 'idle':
    case 'connecting':
      return { kind: 'connecting' }
    case 'connected':
      return {
        kind: 'connected',
        serverVersion: status.serverVersion,
        scopes: status.scopes,
        methods: status.methods,
        ...(scopeUpgrade ? { scopeUpgrade } : {}),
      }
    case 'reconnecting':
      return { kind: 'reconnecting', retryInMs: null, problem: problemFromStatus(status) }
    case 'pairing-required':
      return {
        kind: 'pairing-required',
        requestId: status.pairing.requestId,
        deviceId: status.pairing.deviceId ?? deviceId,
      }
    case 'paused':
    case 'stopped':
      return { kind: 'unavailable', problem: problemFromStatus(status) }
  }
}

function isOutgoingFile(value: unknown): value is OutgoingFile {
  return (
    isRecord(value) &&
    typeof value.name === 'string' &&
    typeof value.mimeType === 'string' &&
    value.data instanceof Uint8Array
  )
}

export function parseSendInput(raw: unknown): SendInput | null {
  if (!isRecord(raw)) return null
  const sessionKey = str(raw.sessionKey)
  const { text, files } = raw
  if (!sessionKey || typeof text !== 'string' || !Array.isArray(files)) return null
  if (!files.every(isOutgoingFile)) return null
  const replyToId = str(raw.replyToId)
  const replaceId = str(raw.replaceId)
  const newSession = raw.newSession === undefined ? undefined : parseSessionSettings(raw.newSession)
  if (newSession === null) return null
  const group = raw.group === undefined ? undefined : parseGroupPost(raw.group)
  if (group === null) return null
  return {
    sessionKey,
    text,
    files,
    ...(replyToId ? { replyToId } : {}),
    ...(replaceId ? { replaceId } : {}),
    ...(newSession ? { newSession } : {}),
    ...(group ? { group } : {}),
  }
}

export function parseGroupPost(raw: unknown): GroupPost | null {
  if (!isRecord(raw)) return null
  const id = str(raw.id)
  const name = str(raw.name)
  const coordinatorId = str(raw.coordinatorId)
  const { memberIds, members, userText } = raw
  if (!id || !name || !coordinatorId || typeof userText !== 'string') return null
  if (!Array.isArray(memberIds) || !memberIds.every((m) => typeof m === 'string')) return null
  if (!Array.isArray(members)) return null
  const named: GroupPost['members'] = []
  for (const member of members) {
    if (!isRecord(member)) return null
    const memberId = str(member.id)
    if (!memberId || typeof member.name !== 'string' || typeof member.displayName !== 'string') {
      return null
    }
    named.push({ id: memberId, name: member.name, displayName: member.displayName })
  }
  return { id, name, coordinatorId, memberIds: [...memberIds], members: named, userText }
}

/** Gateway reactions are one emoji grapheme of at most 32 code units. */
const MAX_EMOJI_LENGTH = 32

export function parseReactInput(raw: unknown): ReactInput | null {
  if (!isRecord(raw)) return null
  const sessionKey = str(raw.sessionKey)
  const messageId = str(raw.messageId)
  const emoji = str(raw.emoji)
  if (!sessionKey || !messageId || !emoji || emoji.length > MAX_EMOJI_LENGTH) return null
  if (typeof raw.remove !== 'boolean') return null
  return { sessionKey, messageId, emoji, remove: raw.remove }
}

/** Reads `editorAttachments` from a `sessions.rewind` result as files to send again. */
export function parseRewindAttachments(raw: unknown): OutgoingFile[] {
  const attachments =
    isRecord(raw) && Array.isArray(raw.editorAttachments) ? raw.editorAttachments : []
  return attachments.flatMap((attachment, index) => {
    if (!isRecord(attachment)) return []
    const mimeType = str(attachment.mimeType)
    const data = str(attachment.data)
    if (!mimeType || !data) return []
    const extension = mimeType.split('/')[1]?.split(/[;+]/)[0] ?? 'bin'
    return [
      {
        name: `attachment-${String(index + 1)}.${extension}`,
        mimeType,
        data: new Uint8Array(Buffer.from(data, 'base64')),
      },
    ]
  })
}
