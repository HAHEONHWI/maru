import type { BridgeStatus, reduceReply } from '@chaeyn/maru-openclaw-bridge/core'
import type {
  AttachmentInfo,
  ConnectionState,
  Message,
  OutgoingFile,
  Routine,
  SendInput,
} from '../../shared/assistant'

export type ChatEvent = Parameters<typeof reduceReply>[1]

export type AgentProfile = { id: string; name: string; emoji: string | null; isDefault: boolean }

export type SessionRecord = {
  key: string
  agentId: string
  title: string | null
  preview: string
  updatedAt: number
  unread: boolean
  running: boolean
  attention: 'needs-user' | 'error' | null
  failed: boolean
}

export type SessionFields = Partial<Omit<SessionRecord, 'key' | 'agentId'>>

export type SessionChange =
  | { kind: 'removed'; key: string }
  | { kind: 'updated'; key: string; agentId: string | null; fields: SessionFields }

export type AgentFrame = {
  runId: string
  sessionKey: string
  agentId: string | null
  progress: string | null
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

export function agentIdFromKey(sessionKey: string): string | null {
  const [scope, agentId] = sessionKey.split(':')
  return scope === 'agent' && agentId ? agentId : null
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
        isDefault: id === defaultId,
      },
    ]
  })
}

const NEEDS_USER_ATTENTION = new Set(['hand', 'key', 'lock', 'flag'])

function readAttention(agentStatus: unknown): SessionRecord['attention'] {
  if (!isRecord(agentStatus)) return null
  if (agentStatus.attention === 'alert') return 'error'
  return NEEDS_USER_ATTENTION.has(String(agentStatus.attention)) ? 'needs-user' : null
}

function readSessionFields(row: Raw): SessionFields {
  const fields: SessionFields = {}
  const title = str(row.label) ?? str(row.displayName) ?? str(row.derivedTitle)
  if (title) fields.title = title
  if (typeof row.lastMessagePreview === 'string') fields.preview = row.lastMessagePreview
  const updatedAt = num(row.updatedAt)
  if (updatedAt !== null) fields.updatedAt = updatedAt
  if (typeof row.unread === 'boolean') fields.unread = row.unread
  const status = str(row.status)
  if (typeof row.hasActiveRun === 'boolean') fields.running = row.hasActiveRun
  else if (status) fields.running = status === 'running' || status === 'queued'
  if (status) fields.failed = status === 'failed' || status === 'timeout'
  if ('agentStatus' in row) fields.attention = readAttention(row.agentStatus)
  return fields
}

export function parseSessions(raw: unknown): SessionRecord[] {
  return rows(raw, 'sessions').flatMap((row): SessionRecord[] => {
    const key = str(row.key)
    const agentId = str(row.agentId) ?? (key ? agentIdFromKey(key) : null)
    if (!key || !agentId || row.archived === true) return []
    return [
      {
        key,
        agentId,
        title: null,
        preview: '',
        updatedAt: 0,
        unread: false,
        running: false,
        attention: null,
        failed: false,
        ...readSessionFields(row),
      },
    ]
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

export function parseRoutines(raw: unknown): Routine[] {
  return rows(raw, 'jobs').flatMap((job): Routine[] => {
    const id = str(job.id)
    if (!id) return []
    const state = isRecord(job.state) ? job.state : {}
    return [
      {
        id,
        name: str(job.displayName) ?? str(job.name) ?? id,
        agentId: str(job.agentId) ?? str(job.effectiveAgentId),
        enabled: job.enabled !== false,
        nextRunAt: num(job.nextRunAtMs) ?? num(state.nextRunAtMs),
        lastStatus: routineStatus(job.lastRunStatus ?? state.lastRunStatus),
      },
    ]
  })
}

const OCTET_STREAM = 'application/octet-stream'
const ATTACHMENT_BLOCKS = new Set(['image', 'file', 'document'])
const MEDIA_NOTE = /^\[media attached(?: \d+\/\d+)?: (.*)\]$/
const MEDIA_COUNT = /^\d+ files$/
const INLINED_FILE = /<file name="[^"]*"[^>]*>[\s\S]*?<\/file>/g

function readAttachment(block: Raw): AttachmentInfo {
  return {
    name: str(block.fileName) ?? str(block.name) ?? String(block.type),
    mimeType: str(block.mimeType) ?? str(block.mediaType) ?? str(block.contentType) ?? OCTET_STREAM,
    size: num(block.sizeBytes) ?? 0,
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
      size: 0,
    })
  }
  return kept.join('\n').trim()
}

export function parseMessage(raw: unknown, fallbackId: string | null = null): Message | null {
  if (!isRecord(raw)) return null
  const { role } = raw
  if (role !== 'user' && role !== 'assistant' && role !== 'system') return null
  const blocks = Array.isArray(raw.content) ? raw.content.filter(isRecord) : []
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
  const text = role === 'user' ? stripMediaNotes(content, media) : content
  const attachments = [
    ...blocks.filter((block) => ATTACHMENT_BLOCKS.has(String(block.type))).map(readAttachment),
    ...media.values(),
  ]
  if (text.trim() === '' && attachments.length === 0) return null
  const timestamp = num(raw.timestamp) ?? 0
  return {
    id: str(meta.id) ?? fallbackId ?? `${role}:${String(timestamp)}`,
    role,
    text,
    timestamp,
    attachments,
    error: raw.stopReason === 'error',
  }
}

export function parseHistory(raw: unknown): Message[] {
  return rows(raw, 'messages').flatMap((row) => parseMessage(row) ?? [])
}

export function parseSessionMessage(
  payload: unknown,
): { sessionKey: string; message: Message } | null {
  if (!isRecord(payload)) return null
  const sessionKey = str(payload.sessionKey)
  const message = parseMessage(payload.message, str(payload.messageId))
  return sessionKey && message ? { sessionKey, message } : null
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

export function parseAgentFrame(payload: unknown): AgentFrame | null {
  if (!isRecord(payload)) return null
  const runId = str(payload.runId)
  const sessionKey = str(payload.sessionKey)
  if (!runId || !sessionKey) return null
  const data = isRecord(payload.data) ? payload.data : {}
  const progress = payload.stream === 'item' && data.phase !== 'end' ? str(data.title) : null
  return { runId, sessionKey, agentId: str(payload.agentId), progress }
}

export function readRunId(ack: unknown): string | null {
  return isRecord(ack) ? str(ack.runId) : null
}

export function toConnection(status: BridgeStatus): ConnectionState {
  switch (status.kind) {
    case 'idle':
    case 'connecting':
      return { kind: 'connecting' }
    case 'connected':
      return { kind: 'connected', serverVersion: status.serverVersion }
    case 'reconnecting':
      return { kind: 'reconnecting', retryInMs: null }
    case 'pairing-required':
      return { kind: 'pairing-required', requestId: status.pairing.requestId }
    case 'paused':
      return { kind: 'unavailable', reason: status.detailCode ?? status.reason }
    case 'stopped':
      return { kind: 'unavailable', reason: 'stopped' }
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
  return files.every(isOutgoingFile) ? { sessionKey, text, files } : null
}
