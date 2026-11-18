import { createPublicKey, randomBytes, randomUUID, verify, type KeyObject } from 'node:crypto'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import {
  helloSignedText,
  pairRequest,
  parse,
  parseJson,
  parseRequestFrame,
  PROTOCOL_VERSION,
  type Bot,
  type Conversation,
  type ErrorCode,
  type EventFrame,
  type RequestFrame,
} from '@chaeyn/maru-protocol'
import { WebSocket, WebSocketServer } from 'ws'

const AT = '2026-01-02T03:04:05.000Z'

/** A synthetic bot with its main conversation. */
export function testBot(id: string, name = `Bot ${id}`): { bot: Bot; conversation: Conversation } {
  return {
    bot: {
      id,
      name,
      appearance: { emoji: '🤖', role: 'Helper' },
      orchestrator: false,
      chain: [],
      effort: null,
      permission: null,
      allowlist: [],
      device: null,
      createdAt: AT,
    },
    conversation: {
      id: `${id}-main`,
      bot: id,
      kind: 'main',
      title: null,
      model: null,
      effort: null,
      permission: null,
      lastSeq: 0,
      readSeq: 0,
      unread: 0,
    },
  }
}

type Live = { socket: WebSocket; device: string; sent: number[] }

type Pending = { socket: WebSocket; nonce: string }

/**
 * A Maru Server stand-in for desktop tests: `POST /pair`, the `challenge` and
 * `hello` handshake with a real Ed25519 check, `bot.list`, and resume by `seq`
 * as spec 0027 §2.4 describes. Every client frame is checked with the
 * protocol validators.
 */
export class FakeMaruServer {
  readonly url: string
  readonly hellos: { device: string; lastSeq: number | null }[] = []
  readonly upgradeHeaders: Record<string, string | undefined>[] = []
  /** Every request frame a client sent, after validation. */
  readonly requests: RequestFrame[] = []
  readonly codes = new Map<string, string>()
  readonly #http: Server
  readonly #wss: WebSocketServer
  readonly #keys = new Map<string, KeyObject>()
  readonly #revoked = new Set<string>()
  readonly #bots = new Map<string, Bot>()
  readonly #conversations = new Map<string, Conversation>()
  readonly #log: EventFrame[] = []
  readonly #live = new Set<Live>()
  readonly #challenged = new Map<WebSocket, Pending>()
  #seq = 0
  /** Events at or below this `seq` were trimmed, so resuming from before it gets `reset`. */
  #trimmedThrough = 0
  /** Close the next N connections right after they open. */
  dropNext = 0
  /** Answer the next `hello` with this error instead of checking it. */
  failHello: ErrorCode | null = null
  /** Leave the next `hello` unanswered, as a server that hangs would. */
  ignoreHello = false

  private constructor(http: Server, port: number) {
    this.#http = http
    this.url = `ws://127.0.0.1:${String(port)}`
    this.#wss = new WebSocketServer({ server: http })
    this.#wss.on('connection', (socket, request) => this.#connected(socket, request))
  }

  static async start(): Promise<FakeMaruServer> {
    let server: FakeMaruServer | null = null
    const http = createServer((request, response) => {
      void server?.pair(request).then(({ status, body }) => {
        response.writeHead(status, { 'content-type': 'application/json' })
        response.end(JSON.stringify(body))
      })
    })
    await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve))
    const address = http.address()
    if (address === null || typeof address === 'string') throw new Error('no port')
    server = new FakeMaruServer(http, address.port)
    return server
  }

  /** A one-time code, as `maru device pair` prints it. */
  issueCode(name = 'test-box'): string {
    const code = randomBytes(6).toString('hex').toUpperCase()
    this.codes.set(code, name)
    return code
  }

  /** Register a key directly, as a pairing from an earlier run did. */
  addDevice(publicKey: string): string {
    const device = randomUUID()
    this.#keys.set(
      device,
      createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: publicKey }, format: 'jwk' }),
    )
    return device
  }

  async pair(request: IncomingMessage): Promise<{ status: number; body: unknown }> {
    if (request.method !== 'POST' || request.url !== '/pair') return { status: 404, body: {} }
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(chunk as Buffer)
    const json = parseJson(Buffer.concat(chunks).toString('utf8'))
    const parsed = json.ok ? parse(pairRequest, json.value) : json
    if (!parsed.ok) return { status: 400, body: {} }
    if (!this.codes.delete(parsed.value.code)) return { status: 401, body: {} }
    return { status: 200, body: { device: this.addDevice(parsed.value.publicKey) } }
  }

  bots(): Bot[] {
    return [...this.#bots.values()]
  }

  createBot(id: string, name?: string): void {
    const { bot, conversation } = testBot(id, name)
    this.#bots.set(id, bot)
    this.#conversations.set(conversation.id, conversation)
    this.#store({ event: 'bot', seq: 0, data: { change: 'upsert', bot } })
    this.#store({ event: 'conversation', seq: 0, data: conversation })
  }

  deleteBot(id: string): void {
    this.#bots.delete(id)
    this.#conversations.delete(`${id}-main`)
    this.#store({ event: 'bot', seq: 0, data: { change: 'delete', id } })
  }

  setUnread(conversationId: string, unread: number): void {
    const conversation = this.#conversations.get(conversationId)
    if (!conversation) throw new Error(`no conversation ${conversationId}`)
    const readSeq = conversation.readSeq
    this.#conversations.set(conversationId, { ...conversation, unread })
    this.#store({ event: 'read', seq: 0, data: { conversation: conversationId, readSeq, unread } })
  }

  /** Forget every stored event so far, as the log trim does. */
  trim(): void {
    this.#trimmedThrough = this.#seq
    this.#log.length = 0
  }

  newestSeq(): number {
    return this.#seq
  }

  /** Every `seq` sent to each connection in order, for checking nothing is sent twice. */
  sentSeqs(): number[] {
    return this.#sentHistory.flat()
  }

  readonly #sentHistory: number[][] = []

  liveCount(): number {
    return this.#live.size
  }

  /** Drop every connection without a close handshake. */
  cut(): void {
    for (const live of this.#live) live.socket.terminate()
    for (const socket of this.#challenged.keys()) socket.terminate()
    this.#live.clear()
    this.#challenged.clear()
  }

  revoke(device: string): void {
    this.#revoked.add(device)
    for (const live of this.#live) if (live.device === device) live.socket.close(4403, 'revoked')
  }

  /** Send raw text to every live connection. */
  sendRaw(text: string): void {
    for (const live of this.#live) live.socket.send(text)
  }

  async close(): Promise<void> {
    for (const socket of this.#wss.clients) socket.terminate()
    await new Promise<void>((resolve) => this.#wss.close(() => resolve()))
    await new Promise<void>((resolve) => this.#http.close(() => resolve()))
  }

  #store(frame: EventFrame): void {
    this.#seq += 1
    const stored = { ...frame, seq: this.#seq } as EventFrame
    this.#log.push(stored)
    for (const live of this.#live) this.#sendEvent(live, stored)
  }

  #sendEvent(live: Live, frame: EventFrame): void {
    live.sent.push(frame.seq)
    live.socket.send(JSON.stringify(frame))
  }

  #connected(socket: WebSocket, request: { headers: Record<string, string | undefined> }): void {
    this.upgradeHeaders.push(request.headers)
    if (this.dropNext > 0) {
      this.dropNext -= 1
      socket.terminate()
      return
    }
    const nonce = randomBytes(32).toString('base64url')
    this.#challenged.set(socket, { socket, nonce })
    socket.send(
      JSON.stringify({
        event: 'challenge',
        seq: this.#seq,
        data: { nonce, protocol: PROTOCOL_VERSION },
      }),
    )
    socket.on('message', (data) => {
      const json = parseJson(String(data))
      if (!json.ok) throw new Error('client sent non-JSON')
      const parsed = parseRequestFrame(json.value)
      if (!parsed.ok)
        throw new Error(`client sent an invalid frame: ${JSON.stringify(parsed.issues)}`)
      this.requests.push(parsed.value)
      this.#receive(socket, parsed.value)
    })
    socket.on('close', () => {
      this.#challenged.delete(socket)
      for (const live of this.#live) if (live.socket === socket) this.#live.delete(live)
    })
  }

  #receive(socket: WebSocket, request: RequestFrame): void {
    const respond = (body: object) => socket.send(JSON.stringify({ id: request.id, ...body }))
    const pending = this.#challenged.get(socket)
    if (pending) {
      if (request.method !== 'hello') {
        respond({ ok: false, error: { code: 'hello_required', message: 'send hello first' } })
        return
      }
      this.#challenged.delete(socket)
      const { device, signature, lastSeq } = request.params
      this.hellos.push({ device, lastSeq })
      if (this.ignoreHello) {
        this.ignoreHello = false
        return
      }
      const refuse = (code: ErrorCode) => {
        respond({ ok: false, error: { code, message: code } })
        socket.close(4401, code)
      }
      if (this.failHello) {
        const code = this.failHello
        this.failHello = null
        refuse(code)
        return
      }
      if (request.params.protocol !== PROTOCOL_VERSION) return refuse('version_mismatch')
      if (this.#revoked.has(device)) return refuse('revoked')
      const key = this.#keys.get(device)
      const signed = Buffer.from(helloSignedText(pending.nonce), 'utf8')
      if (!key || !verify(null, signed, key, Buffer.from(signature, 'base64url'))) {
        return refuse('unauthorized')
      }
      respond({ ok: true, result: { device, eventSeq: this.#seq } })
      const live: Live = { socket, device, sent: [] }
      this.#sentHistory.push(live.sent)
      if (lastSeq !== null) {
        if (lastSeq < this.#trimmedThrough || lastSeq > this.#seq) {
          socket.send(JSON.stringify({ event: 'reset', seq: this.#seq, data: {} }))
        } else {
          for (const frame of this.#log) if (frame.seq > lastSeq) this.#sendEvent(live, frame)
        }
      }
      this.#live.add(live)
      return
    }
    if (request.method === 'bot.list') {
      respond({
        ok: true,
        result: { bots: this.bots(), conversations: [...this.#conversations.values()] },
      })
      return
    }
    respond({
      ok: false,
      error: { code: 'not_found', message: `${request.method} is not in the fake` },
    })
  }
}
