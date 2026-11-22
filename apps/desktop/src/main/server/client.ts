import {
  helloSignedText,
  parseJson,
  parseServerFrame,
  PROTOCOL_VERSION,
  type Bot,
  type Conversation,
  type ErrorCode,
  type EventFrame,
  type MethodName,
  type Params,
  type ResponseFrame,
  type Result,
} from '@chaeyn/maru-protocol'
import { WebSocket, type RawData } from 'ws'
import type { MaruServerRefusal, MaruServerStatus } from '../../shared/connection'
import { backoffDelay } from '../connection/backoff'

/** What the roster needs from a Maru Server: its bots and their conversations. */
export type ServerRoster = {
  readonly bots: readonly Bot[]
  readonly conversations: readonly Conversation[]
}

export const EMPTY_ROSTER: ServerRoster = { bots: [], conversations: [] }

/** The server closes a revoked device's open connections with this code (spec 0027 §2.4). */
export const CLOSE_REVOKED = 4403

/** Two missed 25-second server pings and some slack: the socket is dead, as after a sleep. */
export const SILENCE_MS = 60_000

export class MaruServerCallError extends Error {
  readonly code: ErrorCode
  constructor(code: ErrorCode, message: string) {
    super(message)
    this.code = code
  }
}

export type MaruServerClientOptions = {
  url: string
  /** The id the server gave this device at pairing. */
  device: string
  sign: (text: string) => string
  /** Cloudflare Access headers for the upgrade, read at each connect. */
  headers: () => Record<string, string> | undefined
  onStatus: (status: MaruServerStatus) => void
  onRoster: (roster: ServerRoster) => void
  onEvent?: (frame: EventFrame) => void
  log?: (message: string) => void
  /** Wait before reconnect attempt `attempt` (0-based). */
  delay?: (attempt: number) => number
  silenceMs?: number
}

export type MaruServerClient = {
  status(): MaruServerStatus
  roster(): ServerRoster
  call<M extends MethodName>(
    method: M,
    params: Params<M>,
    answered?: (result: Result<M>) => void,
  ): Promise<Result<M>>
  /** Drop the socket and connect again now, as after the computer wakes. */
  wake(): void
  stop(): void
}

type Phase =
  | { kind: 'opening'; socket: WebSocket }
  | { kind: 'hello'; socket: WebSocket }
  | { kind: 'live'; socket: WebSocket }
  | { kind: 'waiting'; retryInMs: number; reason: string; timer: ReturnType<typeof setTimeout> }
  | { kind: 'refused'; code: MaruServerRefusal; reason: string }
  | { kind: 'stopped' }

/** Answered synchronously in frame order, so a response and the events after it apply in order. */
type Pending = {
  method: MethodName
  answer: (frame: ResponseFrame) => void
}

const REFUSALS: Record<MaruServerRefusal, string> = {
  unauthorized: 'The server does not know this device. Pair it again.',
  revoked: 'This device was revoked on the server. Pair it again to reconnect.',
  version_mismatch: 'Maru and the server speak different protocol versions. Update the older one.',
}

function isRefusal(code: ErrorCode): code is MaruServerRefusal {
  return Object.hasOwn(REFUSALS, code)
}

function textOf(data: RawData): string {
  if (Buffer.isBuffer(data)) return data.toString('utf8')
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8')
  return Buffer.from(data).toString('utf8')
}

/**
 * One connection to a Maru Server: `challenge`, a signed `hello`, then events.
 * It reconnects with backoff and resumes from the last applied `seq`, so a
 * dropped socket loses no events and the client keeps no de-duplication logic.
 */
export function connectMaruServer(options: MaruServerClientOptions): MaruServerClient {
  const delay = options.delay ?? ((attempt: number) => backoffDelay(attempt, Math.random))
  const silenceMs = options.silenceMs ?? SILENCE_MS
  const pending = new Map<number, Pending>()
  const bots = new Map<string, Bot>()
  const conversations = new Map<string, Conversation>()
  let phase: Phase = { kind: 'stopped' }
  let attempt = 0
  let nextId = 1
  let lastSeq: number | null = null
  let lastError: string | null = null
  let silence: ReturnType<typeof setTimeout> | undefined

  const status = (): MaruServerStatus => {
    switch (phase.kind) {
      case 'opening':
      case 'hello':
        return { kind: 'connecting' }
      case 'live':
        return { kind: 'connected' }
      case 'waiting':
        return { kind: 'reconnecting', retryInMs: phase.retryInMs, reason: phase.reason }
      case 'refused':
        return { kind: 'refused', code: phase.code, reason: phase.reason }
      case 'stopped':
        return { kind: 'off' }
    }
  }

  const enter = (next: Phase) => {
    const before = status()
    phase = next
    const after = status()
    if (JSON.stringify(before) !== JSON.stringify(after)) options.onStatus(after)
  }

  const roster = (): ServerRoster => ({
    bots: [...bots.values()],
    conversations: [...conversations.values()],
  })

  const currentSocket = (): WebSocket | null =>
    phase.kind === 'opening' || phase.kind === 'hello' || phase.kind === 'live'
      ? phase.socket
      : null

  /** Call after leaving the socket's phase, so a pending hello or bot.list sees a stale socket. */
  const failPending = (message: string) => {
    for (const [id, call] of pending) {
      pending.delete(id)
      call.answer({ id, ok: false, error: { code: 'unavailable', message } })
    }
  }

  const send = (
    socket: WebSocket,
    method: MethodName,
    params: object,
    answer: (frame: ResponseFrame) => void,
  ) => {
    const id = nextId
    nextId += 1
    pending.set(id, { method, answer })
    socket.send(JSON.stringify({ id, method, params }))
  }

  const listen = () => {
    clearTimeout(silence)
    const socket = currentSocket()
    if (!socket) return
    silence = setTimeout(() => {
      if (currentSocket() === socket) drop(socket, 'the server stopped answering')
    }, silenceMs)
  }

  const scheduleReconnect = (reason: string) => {
    clearTimeout(silence)
    const retryInMs = delay(attempt)
    attempt += 1
    const timer = setTimeout(open, retryInMs)
    enter({ kind: 'waiting', retryInMs, reason, timer })
  }

  /** Give up on this socket and try again after the backoff. */
  function drop(socket: WebSocket, reason: string) {
    if (currentSocket() !== socket) return
    options.log?.(`connection dropped: ${reason}`)
    scheduleReconnect(reason)
    failPending(reason)
    socket.terminate()
  }

  const refuse = (code: MaruServerRefusal) => {
    clearTimeout(silence)
    const socket = currentSocket()
    enter({ kind: 'refused', code, reason: REFUSALS[code] })
    failPending(REFUSALS[code])
    socket?.terminate()
  }

  const replaceRoster = (result: Result<'bot.list'>) => {
    bots.clear()
    conversations.clear()
    for (const bot of result.bots) bots.set(bot.id, bot)
    for (const conversation of result.conversations)
      conversations.set(conversation.id, conversation)
    options.onRoster(roster())
  }

  const readRoster = (socket: WebSocket) => {
    send(socket, 'bot.list', {}, (frame) => {
      if (currentSocket() !== socket) return
      if (frame.ok) replaceRoster(frame.result as Result<'bot.list'>)
      else drop(socket, `bot.list failed: ${frame.error.message}`)
    })
  }

  const apply = (socket: WebSocket, frame: EventFrame) => {
    switch (frame.event) {
      case 'challenge':
      case 'message.delta':
        return
      case 'reset':
        lastSeq = frame.seq
        readRoster(socket)
        return
      case 'bot':
        if (frame.data.change === 'upsert') bots.set(frame.data.bot.id, frame.data.bot)
        else {
          bots.delete(frame.data.id)
          for (const [id, conversation] of conversations) {
            if (conversation.bot === frame.data.id) conversations.delete(id)
          }
        }
        options.onRoster(roster())
        break
      case 'conversation':
        conversations.set(frame.data.id, frame.data)
        options.onRoster(roster())
        break
      case 'read': {
        const conversation = conversations.get(frame.data.conversation)
        if (conversation) {
          conversations.set(conversation.id, {
            ...conversation,
            readSeq: frame.data.readSeq,
            unread: frame.data.unread,
          })
          options.onRoster(roster())
        }
        break
      }
      default:
        break
    }
    lastSeq = frame.seq
  }

  const hello = (socket: WebSocket, nonce: string) => {
    enter({ kind: 'hello', socket })
    const signature = options.sign(helloSignedText(nonce))
    const params: Params<'hello'> = {
      protocol: PROTOCOL_VERSION,
      device: options.device,
      signature,
      lastSeq,
    }
    send(socket, 'hello', params, (frame) => {
      if (currentSocket() !== socket) return
      if (!frame.ok) {
        if (isRefusal(frame.error.code)) refuse(frame.error.code)
        else drop(socket, `hello failed: ${frame.error.message}`)
        return
      }
      attempt = 0
      lastError = null
      enter({ kind: 'live', socket })
      if (lastSeq === null) {
        lastSeq = (frame.result as Result<'hello'>).eventSeq
        readRoster(socket)
      }
    })
  }

  const receive = (socket: WebSocket, data: RawData) => {
    if (currentSocket() !== socket) return
    listen()
    const json = parseJson(textOf(data))
    const parsed = json.ok
      ? parseServerFrame(json.value, (id) => pending.get(id)?.method)
      : { ok: false as const, issues: json.issues }
    if (!parsed.ok) {
      const issue = parsed.issues[0]
      drop(
        socket,
        `the server sent a frame Maru cannot read (${issue ? `${issue.path} ${issue.message}` : 'unknown'})`,
      )
      return
    }
    const frame = parsed.value
    if (frame.kind === 'response') {
      const call = pending.get(frame.frame.id)
      pending.delete(frame.frame.id)
      call?.answer(frame.frame)
      return
    }
    if (frame.frame.event === 'challenge') {
      if (phase.kind === 'opening') hello(socket, frame.frame.data.nonce)
      return
    }
    if (phase.kind === 'live') {
      apply(socket, frame.frame)
      options.onEvent?.(frame.frame)
    }
  }

  function open() {
    const socket = new WebSocket(options.url, { headers: options.headers() })
    enter({ kind: 'opening', socket })
    listen()
    socket.on('message', (data) => receive(socket, data))
    socket.on('ping', () => {
      if (currentSocket() === socket) listen()
    })
    socket.on('error', (error) => {
      lastError = error.message
    })
    socket.on('close', (code, reason) => {
      if (currentSocket() !== socket) return
      if (code === CLOSE_REVOKED) {
        refuse('revoked')
        return
      }
      const why =
        reason.length > 0 ? reason.toString('utf8') : (lastError ?? `closed (${String(code)})`)
      drop(socket, why)
    })
  }

  open()

  return {
    status,
    roster,
    async call(method, params, answered) {
      const socket = phase.kind === 'live' ? phase.socket : null
      if (!socket) throw new MaruServerCallError('unavailable', 'Maru Server is not connected')
      const frame = await new Promise<ResponseFrame>((resolve) => {
        send(socket, method, params, (response) => {
          if (response.ok) answered?.(response.result as Result<typeof method>)
          resolve(response)
        })
      })
      if (!frame.ok) throw new MaruServerCallError(frame.error.code, frame.error.message)
      if (method === 'bot.create') {
        const bot = frame.result as Result<'bot.create'>
        const created = params as Params<'bot.create'>
        let changed = !bots.has(bot.id)
        if (changed) bots.set(bot.id, bot)
        const conversationId = created.conversation
        if (
          conversationId &&
          !conversations.has(conversationId) &&
          ![...conversations.values()].some((row) => row.bot === bot.id && row.kind === 'main')
        ) {
          conversations.set(conversationId, {
            id: conversationId,
            bot: bot.id,
            kind: 'main',
            title: null,
            model: null,
            effort: null,
            permission: null,
            lastSeq: 0,
            readSeq: 0,
            unread: 0,
            lastAt: null,
            preview: null,
          })
          changed = true
        }
        if (changed) options.onRoster(roster())
      }
      if (method === 'team.delete' && conversations.delete((params as Params<'team.delete'>).id)) {
        options.onRoster(roster())
      }
      return frame.result as Result<typeof method>
    },
    wake() {
      if (phase.kind === 'refused' || phase.kind === 'stopped') return
      const old = currentSocket()
      if (phase.kind === 'waiting') clearTimeout(phase.timer)
      attempt = 0
      open()
      failPending('reconnecting after wake')
      old?.terminate()
    },
    stop() {
      clearTimeout(silence)
      const socket = currentSocket()
      if (phase.kind === 'waiting') clearTimeout(phase.timer)
      enter({ kind: 'stopped' })
      failPending('Maru Server was removed')
      socket?.terminate()
    },
  }
}
