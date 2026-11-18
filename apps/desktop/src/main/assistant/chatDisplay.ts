/**
 * Client-side chat display projection for Gateway message-tool deliveries.
 *
 * OpenClaw records a "sent to this conversation" reply as an assistant transcript
 * row with provider "openclaw" / model "delivery-mirror", and/or leaves the text in
 * a routeless message(action=send) tool call that ends the turn with NO_REPLY.
 * Maru maps history and live events without the Gateway's Control UI projection, so
 * this module promotes those deliveries into normal assistant replies, shows each
 * delivery once per turn (see ReplyTurn), and hides silent control tokens. For CLI
 * agents it shows each run's Gateway final row and keeps only the tool calls of the
 * rows the Gateway imports from the CLI session (see importedTextToHide).
 */

import { isSilentAssistantText, type ReplyDelivery } from '../../shared/assistant'

export { isSilentAssistantText }

type Raw = Record<string, unknown>

function isRecord(value: unknown): value is Raw {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

const DELIVERY_MIRROR_MODEL = 'delivery-mirror'
const OPENCLAW_PROVIDER = 'openclaw'

const ROUTE_FIELDS = [
  'target',
  'targets',
  'to',
  'recipient',
  'recipients',
  'chatId',
  'chat_id',
  'channelId',
  'channel_id',
  'conversationId',
  'conversation_id',
  'threadId',
  'thread_id',
  'roomId',
  'room_id',
  'groupId',
  'group_id',
] as const

const TEXT_FIELDS = ['message', 'text', 'content', 'body', 'caption'] as const

export function isDeliveryMirrorAssistant(message: Raw): boolean {
  if (message.role !== 'assistant') return false
  if (message.provider === OPENCLAW_PROVIDER && message.model === DELIVERY_MIRROR_MODEL) {
    return true
  }
  return isRecord(message.openclawDeliveryMirror)
}

export function isMessageToolMirrorAssistant(message: Raw): boolean {
  return message.role === 'assistant' && message.openclawMessageToolMirror !== undefined
}

/** OpenClaw's normalisation of a tool call id inside a message-tool idempotency key. */
function callIdKey(toolCallId: string): string {
  return toolCallId.replace(/[^A-Za-z0-9._:-]+/gu, '_')
}

/**
 * Reads the tool call id from `<runId>:message-tool:<fingerprint>:<operationId>`.
 * OpenClaw falls back to a per-process counter when the call had no id, and a
 * counter repeats across runs, so a numeric operation id is not an identity.
 */
function idempotencyCallId(value: unknown): string | null {
  const key = str(value)
  const marker = ':message-tool:'
  const at = key?.indexOf(marker) ?? -1
  if (!key || at < 0) return null
  const rest = key.slice(at + marker.length)
  const operation = rest.slice(rest.indexOf(':') + 1)
  return rest.includes(':') && operation && !/^\d+$/.test(operation) ? operation : null
}

/** Reads which message-tool delivery a mirror row shows, or null for any other row. */
export function readReplyDelivery(message: Raw): ReplyDelivery | null {
  if (!isDeliveryMirrorAssistant(message) && !isMessageToolMirrorAssistant(message)) return null
  const marker = isRecord(message.openclawDeliveryMirror)
    ? message.openclawDeliveryMirror
    : isRecord(message.openclawMessageToolMirror)
      ? message.openclawMessageToolMirror
      : {}
  const callId = str(marker.toolCallId)
  return {
    toolCallId: callId ? callIdKey(callId) : idempotencyCallId(message.idempotencyKey),
    final: marker.final !== false,
  }
}

/** Compares copies of one reply that differ only in whitespace or markdown markers. */
function replyTextKey(text: string): string {
  return text
    .replace(/[*_`~#>]/g, '')
    .replace(/^\s*[-+]\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * The replies one user turn already showed. A delivered reply can reach Maru as a
 * live tool result, a delivery-mirror row, a promoted chat final, and again on
 * reload, so each copy is matched by tool call id, then by normalised text. After a
 * final send the Gateway delivers nothing else from the run, so later plain text
 * (often the agent restating the reply) stays hidden; a progress send does not.
 */
export class ReplyTurn {
  private readonly calls = new Set<string>()
  private readonly texts = new Set<string>()
  private finalDelivered = false

  get shown(): boolean {
    return this.texts.size > 0 || this.calls.size > 0
  }

  /** Records the reply and returns false when it repeats one this turn already showed. */
  admit(text: string, delivery: ReplyDelivery | null): boolean {
    const key = replyTextKey(text)
    if (!delivery) {
      if (!key) return true
      if (this.finalDelivered || this.texts.has(key)) return false
      this.texts.add(key)
      return true
    }
    const seen =
      (delivery.toolCallId !== null && this.calls.has(delivery.toolCallId)) ||
      (key !== '' && this.texts.has(key))
    if (delivery.toolCallId) this.calls.add(delivery.toolCallId)
    if (key) this.texts.add(key)
    if (delivery.final) this.finalDelivered = true
    return !seen
  }
}

function assistantText(message: Raw): string {
  if (typeof message.content === 'string') return message.content
  if (typeof message.text === 'string') return message.text
  if (!Array.isArray(message.content)) return ''
  return message.content
    .filter(isRecord)
    .flatMap((block) =>
      block.type === 'text' && typeof block.text === 'string' ? [block.text] : [],
    )
    .join('')
}

function normalizeToolType(value: unknown): string | null {
  const raw = str(value)?.toLowerCase()
  return raw ? raw.replace(/_/g, '') : null
}

function toolBlockName(block: Raw): string | null {
  const direct = str(block.name) ?? str(block.toolName) ?? str(block.tool_name) ?? str(block.tool)
  if (direct) return direct.replace(/^mcp__.+?__/, '')
  const fn = isRecord(block.function) ? block.function : null
  return fn ? (str(fn.name)?.replace(/^mcp__.+?__/, '') ?? null) : null
}

function toolBlockCallId(block: Raw): string | null {
  return str(block.id) ?? str(block.toolCallId) ?? str(block.tool_call_id) ?? str(block.callId)
}

function readJsonRecord(value: unknown): Raw | null {
  if (isRecord(value)) return value
  if (typeof value !== 'string') return null
  try {
    const parsed: unknown = JSON.parse(value)
    return isRecord(parsed) ? parsed : null
  } catch {
    return null
  }
}

function toolBlockArgs(block: Raw): Raw {
  for (const key of ['arguments', 'input', 'args', 'params'] as const) {
    const args = readJsonRecord(block[key])
    if (args) return args
  }
  const fn = isRecord(block.function) ? block.function : null
  return fn ? (readJsonRecord(fn.arguments) ?? {}) : {}
}

function hasNonEmpty(value: unknown): boolean {
  if (typeof value === 'string') return value.trim().length > 0
  if (Array.isArray(value)) return value.some(hasNonEmpty)
  if (!value || typeof value !== 'object') return value != null
  return Object.values(value as Raw).some(hasNonEmpty)
}

function hasExplicitRoute(args: Raw): boolean {
  return ROUTE_FIELDS.some((field) => hasNonEmpty(args[field]))
}

function isDryRun(args: Raw): boolean {
  if (args.dryRun === true || args.dry_run === true) return true
  const status = str(args.deliveryStatus) ?? str(args.delivery_status) ?? str(args.status)
  return status?.toLowerCase() === 'dry_run'
}

export function readMessageToolSendText(args: unknown): string | null {
  const record = readJsonRecord(args) ?? (isRecord(args) ? args : null)
  if (!record) return null
  if (str(record.action)?.toLowerCase() !== 'send') return null
  if (isDryRun(record) || hasExplicitRoute(record)) return null
  for (const field of TEXT_FIELDS) {
    const value = record[field]
    if (typeof value === 'string' && value.trim()) return value
  }
  return null
}

/** A send is final unless it says `final: false` (a progress update; OpenClaw #200470). */
export function isFinalMessageToolSend(args: unknown): boolean {
  return readJsonRecord(args)?.final !== false
}

type PendingSend = {
  toolCallId: string | null
  text: string
  final: boolean
  anchor: Raw
  succeeded: boolean
}

function extractPendingSends(message: Raw): PendingSend[] {
  if (message.role !== 'assistant' || !Array.isArray(message.content)) return []
  const pending: PendingSend[] = []
  for (const block of message.content) {
    if (!isRecord(block)) continue
    const type = normalizeToolType(block.type)
    if (type !== 'toolcall' && type !== 'tooluse') continue
    if (toolBlockName(block)?.toLowerCase() !== 'message') continue
    const args = toolBlockArgs(block)
    const text = readMessageToolSendText(args)
    if (!text) continue
    pending.push({
      toolCallId: toolBlockCallId(block),
      text,
      final: isFinalMessageToolSend(args),
      anchor: message,
      succeeded: false,
    })
  }
  return pending
}

function resultCallId(message: Raw): string | null {
  return (
    str(message.toolCallId) ??
    str(message.tool_call_id) ??
    str(message.callId) ??
    str(message.call_id) ??
    str(message.id)
  )
}

function resultToolName(message: Raw): string | null {
  const name =
    str(message.toolName) ?? str(message.tool_name) ?? str(message.name) ?? str(message.tool)
  return name ? name.replace(/^mcp__.+?__/, '').toLowerCase() : null
}

function readOk(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value
  const record = readJsonRecord(value)
  if (record && typeof record.ok === 'boolean') return record.ok
  if (Array.isArray(value)) {
    for (const block of value) {
      const nested = readOk(block)
      if (nested !== undefined) return nested
      if (isRecord(block)) {
        if (typeof block.text === 'string') {
          const fromText = readOk(block.text)
          if (fromText !== undefined) return fromText
        }
        if (typeof block.content === 'string') {
          const fromContent = readOk(block.content)
          if (fromContent !== undefined) return fromContent
        }
      }
    }
  }
  return undefined
}

function isSuccessfulMessageToolResult(message: Raw, pending: PendingSend): boolean {
  const role = typeof message.role === 'string' ? message.role.toLowerCase().replace(/_/g, '') : ''
  const toolName = resultToolName(message)
  if (role !== 'toolresult' && role !== 'tool' && role !== 'function' && toolName !== 'message') {
    return false
  }
  if (toolName && toolName !== 'message') return false
  if (message.isError === true || message.is_error === true) return false
  const ok =
    readOk(message.result) ??
    readOk(message.output) ??
    readOk(message.content) ??
    readOk(message.text)
  if (ok === false) return false
  if (pending.toolCallId) return resultCallId(message) === pending.toolCallId
  return true
}

function hasToolCalls(message: Raw): boolean {
  return (
    Array.isArray(message.content) &&
    message.content.some((block) => {
      if (!isRecord(block)) return false
      const type = normalizeToolType(block.type)
      return type === 'toolcall' || type === 'tooluse'
    })
  )
}

function buildMirror(pending: PendingSend, completion: Raw): Raw {
  const meta = isRecord(completion.__openclaw)
    ? completion.__openclaw
    : isRecord(pending.anchor.__openclaw)
      ? pending.anchor.__openclaw
      : null
  const timestamp = completion.timestamp ?? pending.anchor.timestamp
  return {
    role: 'assistant',
    content: [{ type: 'text', text: pending.text }],
    ...(typeof timestamp === 'number' ? { timestamp } : {}),
    openclawMessageToolMirror: {
      toolName: 'message',
      ...(pending.toolCallId ? { toolCallId: pending.toolCallId } : {}),
      ...(pending.final ? {} : { final: false }),
    },
    ...(meta ? { __openclaw: { ...meta } } : {}),
  }
}

function isSilentOnlyAssistant(message: Raw): boolean {
  if (message.role !== 'assistant') return false
  if (isDeliveryMirrorAssistant(message) || isMessageToolMirrorAssistant(message)) return false
  if (hasToolCalls(message)) return false
  return isSilentAssistantText(assistantText(message))
}

/**
 * OpenClaw's rule: a row merged in from a CLI session file carries import ids but no
 * transcript position. A Gateway row the import only enriched keeps its position.
 */
function isImportedRow(message: Raw): boolean {
  const meta = isRecord(message.__openclaw) ? message.__openclaw : {}
  if (isRecord(meta.transcriptPosition)) return false
  return Boolean(str(meta.importedFrom) ?? str(meta.cliSessionId) ?? str(meta.externalId))
}

/** The Gateway's final row of a CLI run; its text joins every text block of the run. */
function isCliRunFinal(message: Raw): boolean {
  return message.role === 'assistant' && message.api === 'cli' && !isImportedRow(message)
}

/**
 * Imported assistant rows whose text the chat must not show: all of a run's imported
 * text when the run's final row follows, else all but the run's last imported text.
 * An imported row that ends its turn closes the run, so the next run's rows and final
 * row never cover it.
 */
function importedTextToHide(rows: Raw[]): Set<Raw> {
  const hidden = new Set<Raw>()
  let texts: Raw[] = []
  let ended = false
  const close = (covered: boolean) => {
    for (const row of covered ? texts : texts.slice(0, -1)) hidden.add(row)
    texts = []
    ended = false
  }
  for (const row of rows) {
    if (isCliRunFinal(row)) close(true)
    else if (row.role === 'user' && !isImportedRow(row)) close(false)
    else if (row.role === 'assistant' && isImportedRow(row)) {
      if (ended) close(false)
      if (assistantText(row).trim()) texts.push(row)
      ended = row.stopReason === 'end_turn' || row.stopReason === 'stop'
    }
  }
  close(false)
  return hidden
}

/** Keeps a row's tool calls for the Worked for steps, or null when it holds only text. */
function withoutText(message: Raw): Raw | null {
  if (!Array.isArray(message.content)) return null
  const content = message.content.filter((block) => !isRecord(block) || block.type !== 'text')
  return content.length > 0 ? { ...message, content } : null
}

/**
 * Promotes message-tool deliveries and delivery-mirror rows into visible assistant
 * messages, drops silent control acks, and shows each delivered reply once per turn.
 */
export function projectChatHistory(messages: unknown[]): unknown[] {
  const rows = messages.filter(isRecord)
  if (rows.length === 0) return messages

  const hiddenText = importedTextToHide(rows)
  const next: Raw[] = []
  let pending: PendingSend[] = []
  let turn = new ReplyTurn()

  const pushMirror = (item: PendingSend, completion: Raw) => {
    const mirror = buildMirror(item, completion)
    if (turn.admit(item.text, readReplyDelivery(mirror))) next.push(mirror)
  }

  const flushSucceeded = () => {
    for (const item of pending) {
      if (item.succeeded) pushMirror(item, item.anchor)
    }
    pending = []
  }

  for (const row of rows) {
    const record = hiddenText.has(row) ? withoutText(row) : row
    if (!record) continue
    if (record.role === 'user' && !isImportedRow(record)) {
      pending = []
      turn = new ReplyTurn()
      next.push(record)
      continue
    }

    const sends = extractPendingSends(record)
    if (sends.length > 0) pending.push(...sends)

    for (const item of pending) {
      if (!item.succeeded && isSuccessfulMessageToolResult(record, item)) {
        item.succeeded = true
        item.anchor = record
      }
    }

    const delivery = readReplyDelivery(record)
    if (delivery) {
      const text = assistantText(record)
      if (isSilentAssistantText(text)) continue
      // The Gateway persists the mirror before the tool result, so it settles the send.
      pending = pending.filter((item) =>
        delivery.toolCallId && item.toolCallId
          ? callIdKey(item.toolCallId) !== delivery.toolCallId
          : replyTextKey(item.text) !== replyTextKey(text),
      )
      if (turn.admit(text, delivery)) next.push(record)
      continue
    }

    if (isSilentOnlyAssistant(record)) {
      const before = next.length
      flushSucceeded()
      // Drop NO_REPLY when this turn already has a visible assistant reply (mirror
      // or ordinary text). Keep a lone silent row for briefing quiet detection.
      if (next.length === before && !turn.shown) next.push(record)
      continue
    }

    if (record.role === 'assistant' && !hasToolCalls(record)) {
      if (!turn.admit(assistantText(record), null)) continue
    }

    next.push(record)
  }

  flushSucceeded()
  return next
}

/** Reads a source-reply payload from a live message-tool result frame. */
export function readSourceReplyFromToolData(data: Raw): string | null {
  const details = isRecord(data.details) ? data.details : null
  if (details) {
    const sourceReply = details.sourceReply
    if (
      typeof sourceReply === 'string' &&
      sourceReply.trim() &&
      !isSilentAssistantText(sourceReply)
    ) {
      return sourceReply
    }
    if (isRecord(sourceReply)) {
      for (const field of TEXT_FIELDS) {
        const value = sourceReply[field]
        if (typeof value === 'string' && value.trim() && !isSilentAssistantText(value)) {
          return value
        }
      }
    }
    if (details.sourceReplySink != null || details.sourceReplyRoute != null) {
      for (const field of TEXT_FIELDS) {
        const value = details[field]
        if (typeof value === 'string' && value.trim() && !isSilentAssistantText(value)) {
          return value
        }
      }
    }
  }
  const fromArgs = readMessageToolSendText(data.args ?? data.arguments ?? data.input)
  if (fromArgs && !isSilentAssistantText(fromArgs)) return fromArgs
  return null
}

/**
 * When a live chat final carries a delivery-mirror or message-tool mirror, return it
 * for persistence into the transcript (chat events alone only update the streaming draft).
 */
export function promoteChatFinalMessage(message: unknown): Raw | null {
  if (!isRecord(message) || message.role !== 'assistant') return null
  const text = assistantText(message)
  if (isSilentAssistantText(text)) return null
  if (
    isDeliveryMirrorAssistant(message) ||
    isMessageToolMirrorAssistant(message) ||
    (message.provider === OPENCLAW_PROVIDER && message.model === DELIVERY_MIRROR_MODEL)
  ) {
    return message
  }
  return null
}

/** Builds a synthetic assistant row for a live message-tool source reply. */
export function sourceReplyAssistantMessage(input: {
  text: string
  toolCallId?: string | null
  final?: boolean
  timestamp?: number
  messageId?: string | null
}): Raw {
  return {
    role: 'assistant',
    content: [{ type: 'text', text: input.text }],
    timestamp: input.timestamp ?? Date.now(),
    openclawMessageToolMirror: {
      toolName: 'message',
      ...(input.toolCallId ? { toolCallId: input.toolCallId } : {}),
      ...(input.final === false ? { final: false } : {}),
    },
    ...(input.messageId ? { __openclaw: { id: input.messageId } } : {}),
  }
}
