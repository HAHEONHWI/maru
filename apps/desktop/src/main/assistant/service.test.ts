import type { Bridge, BridgeStatus } from '@chaeyn/maru-openclaw-bridge/core'
import { describe, expect, it } from 'vitest'
import { MAX_ATTACHMENT_BYTES, type AssistantPush, type Message } from '../../shared/assistant'
import { NOTIFICATION_DEFAULTS, type NotificationSettings } from '../../shared/notifications'
import { readDirectGroupMarker } from '../../shared/groupRouting'
import claudeCliHistory from './fixtures/claude-cli-history.json'
import { NOTICE_GRACE_MS, NOTICE_SETTLE_MS, type ShownNotice } from './notices'
import { parseHistory } from './parse'
import {
  AGENT_ROSTER_DEBOUNCE_MS,
  AGENT_ROSTER_INTERVAL_MS,
  createAssistantService,
  type GatewayBridge,
} from './service'

type EventFrame = Parameters<Parameters<Bridge['onEvent']>[0]>[0]
type Request = { method: string; params: Record<string, unknown> }

const DESK = 'agent:chief:desk'
const BRIEFING = 'agent:brief:cron:job-1'
const CHILD = 'agent:chief:subagent:1'
const GROUP = 'agent:chief:group-desk'
const CONNECTED: BridgeStatus = {
  kind: 'connected',
  scopes: [],
  methods: [],
  serverVersion: '2026.11.3',
}
const DEVICE_ID = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90'

const text = (role: string, body: string, id: string, timestamp = 1) => ({
  role,
  content: [{ type: 'text', text: body }],
  timestamp,
  __openclaw: { id },
})

const histories: Record<string, unknown[]> = {
  [DESK]: [text('user', 'earlier question', 'd1'), text('assistant', 'earlier answer', 'd2')],
  [BRIEFING]: [text('assistant', 'yesterday briefing', 'b0')],
  [CHILD]: [
    { role: 'user', content: 'Run echo pong and reply with its output.', timestamp: 1 },
    {
      role: 'assistant',
      content: [
        {
          type: 'toolcall',
          id: 't1',
          name: 'mcp__openclaw__exec',
          arguments: { command: 'echo pong' },
        },
        { type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: 'pong' }] },
      ],
      timestamp: 2,
    },
    text('assistant', 'It printed pong.', 'c3', 3),
  ],
}

const childRow = {
  key: CHILD,
  spawnedBy: DESK,
  label: 'pong-check',
  model: 'model-a',
  status: 'done',
}

const LEVELS = [
  { id: 'low', label: 'low' },
  { id: 'high', label: 'high' },
]

const DESK_ROW = {
  key: DESK,
  model: 'model-a',
  modelProvider: 'acme',
  modelOverrideSource: null as string | null,
  thinkingLevels: LEVELS,
  thinkingDefault: 'low',
} as Record<string, unknown>

let deskRow = { ...DESK_ROW }

const gateway: Record<string, (params: Record<string, unknown>) => unknown> = {
  'agents.list': () => ({
    defaultId: 'chief',
    agents: [
      {
        id: 'chief',
        identity: { name: 'Chief' },
        model: { primary: 'acme/model-a' },
        thinkingDefault: 'low',
        thinkingLevels: LEVELS,
        defaultPermissionMode: 'guarded',
      },
      { id: 'brief', identity: { name: 'Briefer' } },
    ],
  }),
  'sessions.list': (params) =>
    params.spawnedBy !== undefined
      ? { sessions: params.spawnedBy === DESK ? [childRow] : [] }
      : {
          sessions: [
            { key: DESK, agentId: 'chief', label: 'Desk', updatedAt: 2, unread: true },
            { key: BRIEFING, agentId: 'brief', updatedAt: 1, unread: false },
          ],
        },
  'cron.list': () => ({
    jobs: [
      {
        id: 'job-1',
        name: 'morning',
        displayName: 'Morning briefing',
        agentId: 'brief',
        enabled: true,
        schedule: { kind: 'cron', expr: '30 7 * * 1-5' },
        nextRunAtMs: 2_000,
        lastRunStatus: 'ok',
        sessionKey: BRIEFING,
      },
    ],
  }),
  'cron.update': () => ({ ok: true }),
  'cron.run': () => ({ ok: true }),
  'cron.runs': () => ({
    entries: [{ sessionKey: BRIEFING, jobId: 'job-1', ts: 1, action: 'finished' }],
  }),
  'chat.history': (params) => ({ messages: histories[String(params.sessionKey)] ?? [] }),
  'chat.send': () => ({ runId: 'run-1', status: 'started' }),
  'models.list': () => ({
    models: [
      { id: 'model-a', name: 'Model A', provider: 'acme', thinkingLevels: LEVELS },
      {
        id: 'model-b',
        name: 'Model B',
        provider: 'acme',
        available: false,
        unavailableReason: 'missing-auth',
      },
    ],
  }),
  'sessions.describe': (params) => (params.key === DESK ? { session: deskRow } : {}),
  'sessions.patch': ({ key, ...patch }) => {
    if (patch.permissionMode === 'full') throw new Error('missing scope: operator.admin')
    if (key !== DESK) return { ok: true }
    const { model, ...rest } = patch
    deskRow = { ...deskRow, ...rest }
    if (typeof model === 'string') {
      deskRow = { ...deskRow, model: model.split('/')[1], modelOverrideSource: 'user' }
    }
    return { ok: true }
  },
}

class FakeBridge implements GatewayBridge {
  readonly requests: Request[] = []
  closed = false
  rejects = new Map<string, Error>()
  private readonly statusListeners = new Set<(status: BridgeStatus) => void>()
  private readonly eventListeners = new Set<(event: EventFrame) => void>()

  onStatus(listener: (status: BridgeStatus) => void) {
    this.statusListeners.add(listener)
    return () => this.statusListeners.delete(listener)
  }

  onEvent(listener: (event: EventFrame) => void) {
    this.eventListeners.add(listener)
    return () => this.eventListeners.delete(listener)
  }

  connect() {
    return new Promise<never>(() => undefined)
  }

  request<T>(method: string, params?: unknown): Promise<T> {
    const record = (params ?? {}) as Record<string, unknown>
    this.requests.push({ method, params: record })
    const failure = this.rejects.get(method)
    if (failure) return Promise.reject(failure)
    return new Promise<T>((resolve) => resolve((gateway[method]?.(record) ?? {}) as T))
  }

  close() {
    this.closed = true
    return Promise.resolve()
  }

  status(status: BridgeStatus) {
    for (const listener of this.statusListeners) listener(status)
  }

  frame(event: string, payload: unknown) {
    for (const listener of this.eventListeners) listener({ type: 'event', event, payload })
  }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

function harness(opts: { approvedScopes?: readonly string[] | null } = {}) {
  deskRow = { ...DESK_ROW }
  const bridges: FakeBridge[] = []
  const createOpts: ({ scopes?: readonly string[] } | undefined)[] = []
  const pushes: AssistantPush[] = []
  const notices: ShownNotice[] = []
  const timers: { ms: number; due: number; run: () => void; done: boolean }[] = []
  const window = { focused: false }
  const clock = { now: 1_000 }
  const settings: { current: NotificationSettings } = { current: NOTIFICATION_DEFAULTS }
  const service = createAssistantService({
    createBridge: (create) => {
      createOpts.push(create)
      const bridge = new FakeBridge()
      bridges.push(bridge)
      return bridge
    },
    approvedScopes: () => opts.approvedScopes ?? null,
    deviceId: DEVICE_ID,
    clock: {
      now: () => clock.now,
      setTimeout: (run, ms) => {
        const timer = { ms, due: clock.now + ms, run, done: false }
        timers.push(timer)
        return () => {
          timer.done = true
        }
      },
    },
    notifier: { show: (notice) => notices.push(notice) },
    noticeSettings: () => settings.current,
    isFocused: () => window.focused,
    emit: (push) => pushes.push(push),
    random: () => 0,
    log: () => undefined,
  })
  const bridge = () => {
    const current = bridges.at(-1)
    if (!current) throw new Error('no bridge created')
    return current
  }
  const connect = async () => {
    service.start()
    bridge().status(CONNECTED)
    await flush()
  }
  /** Moves the clock forward and runs every timer that came due. */
  const advance = (ms: number) => {
    clock.now += ms
    for (const timer of timers) {
      if (timer.done || timer.due > clock.now) continue
      timer.done = true
      timer.run()
    }
  }
  const sent = (method: string) =>
    bridges.flatMap((b) => b.requests).filter((r) => r.method === method)
  const of = <T extends AssistantPush['type']>(type: T) =>
    pushes.filter((push): push is Extract<AssistantPush, { type: T }> => push.type === type)
  return {
    service,
    bridges,
    bridge,
    createOpts,
    pushes,
    notices,
    timers,
    window,
    settings,
    advance,
    connect,
    sent,
    of,
  }
}

describe('assistant service', () => {
  it('reconnects with a fresh bridge and ignores the stale one', async () => {
    const h = harness()
    await h.connect()
    const stale = h.bridge()

    h.service.reconnect()

    expect(stale.closed).toBe(true)
    expect(h.bridges).toHaveLength(2)
    expect(h.of('index').at(-1)?.index).toMatchObject({
      connection: { kind: 'connecting' },
      agents: [],
      sessions: [],
    })
    stale.status({ kind: 'paused', detailCode: 'AUTH_TOKEN_MISMATCH', reason: 'stale' })
    expect(h.of('index').at(-1)?.index.connection).toEqual({ kind: 'connecting' })

    h.bridge().status(CONNECTED)
    await flush()
    expect(h.of('index').at(-1)?.index.connection).toMatchObject({ kind: 'connected' })
    expect(h.bridge().requests.map((r) => r.method)).toContain('sessions.subscribe')
  })

  it('loads the index once connected and subscribes to session and briefing updates', async () => {
    const h = harness()
    await h.connect()

    expect(h.of('index').at(-1)?.index).toMatchObject({
      connection: { kind: 'connected', serverVersion: '2026.11.3', scopes: [], methods: [] },
      agents: [
        { id: 'chief', name: 'Chief', isDefault: true, status: 'idle', unread: 1 },
        { id: 'brief', name: 'Briefer', isDefault: false, status: 'idle', unread: 0 },
      ],
      sessions: [
        { key: DESK, title: 'Desk', unread: true, briefing: false },
        { key: BRIEFING, unread: false, briefing: true },
      ],
    })
    expect(h.sent('sessions.subscribe')).toHaveLength(1)
    expect(h.sent('sessions.list').map((r) => r.params)).toEqual([
      expect.objectContaining({ excludeSubagents: true }),
    ])
    expect(h.sent('sessions.messages.subscribe').map((r) => r.params)).toEqual([{ key: BRIEFING }])
    expect(h.of('backfill')).toEqual([])
  })

  it('seeds the subagents of the opened session again after a reconnect', async () => {
    const h = harness()
    await h.connect()

    await h.service.openSession(DESK)
    const seeded = {
      sessionKey: CHILD,
      parentSessionKey: DESK,
      label: 'pong-check',
      model: 'model-a',
      activity: null,
      state: 'done',
      startedAt: 0,
      endedAt: 0,
    }
    expect(h.service.snapshot().subagents).toEqual([seeded])
    expect(h.of('subagent').map((push) => push.subagent)).toEqual([seeded])
    expect(h.service.snapshot().index.sessions.map((session) => session.key)).not.toContain(CHILD)

    h.bridge().status({ kind: 'reconnecting', code: 1006, reason: 'socket closed', failure: null })
    h.bridge().status(CONNECTED)
    await flush()

    expect(h.sent('sessions.list').filter((r) => r.params.spawnedBy === DESK)).toHaveLength(2)
  })

  it('pushes live subagent activity from child frames', async () => {
    const h = harness()
    await h.connect()
    const child = (stream: string, data: Record<string, unknown>) =>
      h.bridge().frame('agent', {
        runId: 'child-run',
        sessionKey: CHILD,
        spawnedBy: DESK,
        stream,
        data,
      })

    h.bridge().frame('sessions.changed', {
      sessionKey: CHILD,
      reason: 'create',
      spawnedBy: DESK,
      label: 'pong-check',
      model: 'model-a',
      status: 'running',
      hasActiveRun: true,
    })
    child('item', {
      toolCallId: 't1',
      kind: 'tool',
      name: 'exec',
      phase: 'start',
      title: 'Exec echo pong',
    })
    child('item', {
      toolCallId: 't1',
      kind: 'tool',
      name: 'exec',
      phase: 'end',
      status: 'completed',
    })
    child('lifecycle', { phase: 'end', terminalReply: { disposition: 'visible', text: 'pong' } })
    h.bridge().frame('sessions.changed', {
      sessionKey: CHILD,
      reason: 'subagent-status',
      spawnedBy: DESK,
      status: 'done',
      hasActiveRun: false,
    })

    expect(
      h.of('subagent').map(({ subagent }) => [subagent.label, subagent.state, subagent.activity]),
    ).toEqual([
      ['pong-check', 'running', null],
      ['pong-check', 'running', 'Exec echo pong'],
      ['pong-check', 'running', null],
      ['pong-check', 'done', null],
    ])
    expect(h.of('index')).toHaveLength(2)
  })

  it('opens a child session with its task and tool calls and sends follow-ups to it', async () => {
    const h = harness()
    await h.connect()

    const opened = await h.service.readSession(CHILD)
    expect(opened.messages.map(({ role, text, tool }) => ({ role, text, tool }))).toEqual([
      { role: 'user', text: 'Run echo pong and reply with its output.', tool: null },
      {
        role: 'tool',
        text: '',
        tool: { tool: 'exec', title: 'Exec echo pong', input: 'echo pong', output: 'pong' },
      },
      { role: 'assistant', text: 'It printed pong.', tool: null },
    ])

    const result = await h.service.send({ sessionKey: CHILD, text: 'run it twice', files: [] })
    expect(result).toEqual({ ok: true, runId: 'run-1' })
    expect(h.sent('chat.send').map((r) => r.params)).toEqual([
      { sessionKey: CHILD, message: 'run it twice', idempotencyKey: expect.any(String) },
    ])
  })

  it('forwards queueMode interrupt on chat.send for Send now', async () => {
    const h = harness()
    await h.connect()

    const result = await h.service.send({
      sessionKey: DESK,
      text: 'steer this',
      files: [],
      queueMode: 'interrupt',
    })

    expect(result).toEqual({ ok: true, runId: 'run-1' })
    expect(h.sent('chat.send').map((r) => r.params)).toEqual([
      {
        sessionKey: DESK,
        message: 'steer this',
        idempotencyKey: expect.any(String),
        queueMode: 'interrupt',
      },
    ])
  })

  it('sends text and attachments to chat.send and tracks the run', async () => {
    const h = harness()
    await h.connect()

    const result = await h.service.send({
      sessionKey: DESK,
      text: 'see attached',
      files: [{ name: 'note.txt', mimeType: 'text/plain', data: new TextEncoder().encode('hi') }],
    })

    expect(result).toEqual({ ok: true, runId: 'run-1' })
    expect(h.sent('chat.send').map((r) => r.params)).toEqual([
      {
        sessionKey: DESK,
        message: 'see attached',
        idempotencyKey: expect.any(String),
        attachments: [
          {
            type: 'file',
            mimeType: 'text/plain',
            fileName: 'note.txt',
            origin: 'file',
            content: 'aGk=',
            sizeBytes: 2,
          },
        ],
      },
    ])
    expect(h.of('run').at(-1)?.run).toMatchObject({
      runId: 'run-1',
      sessionKey: DESK,
      agentId: 'chief',
      state: 'running',
    })
  })

  describe('group posts (spec 0018)', () => {
    const GROUP_KEY = 'agent:chief:group-launch'
    const group = {
      id: 'launch',
      name: 'Launch',
      coordinatorId: 'chief',
      memberIds: ['chief', 'research', 'writer'],
      members: [
        { id: 'chief', name: 'Chief', displayName: 'Chief' },
        { id: 'research', name: 'Research', displayName: 'Scout' },
        { id: 'writer', name: 'Writer', displayName: 'Writer' },
      ],
    }

    it('sends a post that names bots to each bot’s main chat, in mention order', async () => {
      const h = harness()
      await h.connect()
      const original = gateway['chat.send']
      if (!original) throw new Error('chat.send fake missing')
      gateway['chat.send'] = (params) => ({ runId: `run-${String(params.sessionKey)}` })
      const userText = '@writer draft it, and @Scout check sources'

      const result = await h.service.send({
        sessionKey: GROUP_KEY,
        text: `[Maru group: Launch]\n${userText}`,
        files: [],
        group: { ...group, userText },
      })

      gateway['chat.send'] = original
      expect(result).toEqual({ ok: true, runId: 'run-agent:writer:main' })
      const sends = h.sent('chat.send').map((r) => r.params)
      expect(sends.map((p) => p.sessionKey)).toEqual(['agent:writer:main', 'agent:research:main'])
      expect(sends.some((p) => p.sessionKey === GROUP_KEY)).toBe(false)
      const marker = readDirectGroupMarker(String(sends[0]?.message))
      expect(marker).toMatchObject({ slug: 'launch', userText })
      // One post id across both sends; distinct idempotency keys per bot.
      expect(readDirectGroupMarker(String(sends[1]?.message))?.postId).toBe(marker?.postId)
      expect(sends[0]?.idempotencyKey).not.toBe(sends[1]?.idempotencyKey)
      expect(new Set(h.of('run').map((push) => push.run.sessionKey))).toEqual(
        new Set(['agent:writer:main', 'agent:research:main']),
      )
    })

    it('sends an unaddressed post to the coordinator group session as before', async () => {
      const h = harness()
      await h.connect()

      await h.service.send({
        sessionKey: GROUP_KEY,
        text: '[Maru group: Launch]\nplan the week, ask @nobody',
        files: [],
        group: { ...group, userText: 'plan the week, ask @nobody' },
      })

      expect(h.sent('chat.send').map((r) => r.params)).toEqual([
        {
          sessionKey: GROUP_KEY,
          message: '[Maru group: Launch]\nplan the week, ask @nobody',
          idempotencyKey: expect.any(String),
        },
      ])
    })

    it('names the bot whose send failed', async () => {
      const h = harness()
      await h.connect()
      h.bridge().rejects.set('chat.send', new Error('busy'))

      const result = await h.service.send({
        sessionKey: GROUP_KEY,
        text: 'x',
        files: [],
        group: { ...group, userText: 'Writer, outline please' },
      })

      expect(result).toEqual({ ok: false, error: 'writer: busy' })
    })
  })

  it('creates a new chat with its overrides before the first chat.send', async () => {
    const h = harness()
    await h.connect()

    const result = await h.service.send({
      sessionKey: 'agent:chief:maru-new',
      text: 'hello',
      files: [],
      newSession: { model: 'acme/model-a', thinkingLevel: null, permissionMode: 'guarded' },
    })

    expect(result).toEqual({ ok: true, runId: 'run-1' })
    expect(h.sent('sessions.create').map((r) => r.params)).toEqual([
      {
        key: 'agent:chief:maru-new',
        agentId: 'chief',
        model: 'acme/model-a',
        permissionMode: 'guarded',
      },
    ])
    const order = h.bridge().requests.map((r) => r.method)
    expect(order.indexOf('sessions.create')).toBeLessThan(order.indexOf('chat.send'))
  })

  it('reads models, the chat overrides, and the agent defaults', async () => {
    const h = harness()
    await h.connect()

    const view = await h.service.controls({ agentId: 'chief', sessionKey: DESK })

    expect(h.sent('models.list').map((r) => r.params)).toEqual([{ agentId: 'chief' }])
    expect(view.models).toEqual([
      {
        ref: 'acme/model-a',
        name: 'Model A',
        unavailable: null,
        thinkingLevels: LEVELS,
        thinkingDefault: null,
      },
      {
        ref: 'acme/model-b',
        name: 'Model B',
        unavailable: 'No credentials on the Gateway',
        thinkingLevels: [],
        thinkingDefault: null,
      },
    ])
    expect(view.settings).toEqual({ model: null, thinkingLevel: null, permissionMode: null })
    expect(view.defaults).toEqual({
      model: 'acme/model-a',
      thinkingLevel: 'low',
      thinkingLevels: LEVELS,
      permissionMode: 'guarded',
    })
  })

  it('patches a chat and answers with what the Gateway saved', async () => {
    const h = harness()
    await h.connect()

    const result = await h.service.patchSession(DESK, {
      model: 'acme/model-b',
      thinkingLevel: 'high',
      permissionMode: 'workspace',
    })

    expect(h.sent('sessions.patch').at(-1)?.params).toEqual({
      key: DESK,
      model: 'acme/model-b',
      thinkingLevel: 'high',
      permissionMode: 'workspace',
    })
    expect(result).toMatchObject({
      ok: true,
      view: {
        settings: { model: 'acme/model-b', thinkingLevel: 'high', permissionMode: 'workspace' },
      },
    })
  })

  it('reports a rejected patch, such as full access without the admin scope', async () => {
    const h = harness()
    await h.connect()

    expect(await h.service.patchSession(DESK, { permissionMode: 'full' })).toEqual({
      ok: false,
      error: 'missing scope: operator.admin',
    })
  })

  it('asks the Gateway to rebuild its model catalog on Retry', async () => {
    const h = harness()
    await h.connect()

    await h.service.controls({ agentId: 'chief', sessionKey: null, refresh: true })

    expect(h.sent('models.list').map((r) => r.params)).toEqual([
      { agentId: 'chief', refresh: true },
    ])
  })

  it('still reads the other controls when models.list fails', async () => {
    const h = harness()
    await h.connect()
    const original = gateway['models.list']
    gateway['models.list'] = () => {
      throw new Error('unknown method: models.list')
    }
    try {
      const view = await h.service.controls({ agentId: 'chief', sessionKey: null })
      expect(view.models).toEqual([])
      expect(view.modelsError).toBe(
        'Gateway does not support models.list: unknown method: models.list',
      )
      expect(view.defaults.permissionMode).toBe('guarded')
      expect(h.sent('sessions.describe')).toEqual([])
    } finally {
      if (original) gateway['models.list'] = original
    }
  })

  it('sends a reply with its Gateway id', async () => {
    const h = harness()
    await h.connect()

    await h.service.send({ sessionKey: DESK, text: 'and Friday?', files: [], replyToId: 'd2' })

    expect(h.sent('chat.send').map((r) => r.params)).toEqual([
      {
        sessionKey: DESK,
        message: 'and Friday?',
        idempotencyKey: expect.any(String),
        replyToId: 'd2',
      },
    ])
  })

  it('rewinds before resending a replaced message with its old attachments', async () => {
    const h = harness()
    gateway['sessions.rewind'] = () => ({
      editorText: 'earlier question',
      editorAttachments: [{ mimeType: 'text/plain', data: 'aGk=' }],
    })
    await h.connect()

    const result = await h.service.send({
      sessionKey: DESK,
      text: 'earlier question, edited',
      files: [],
      replaceId: 'd1',
    })

    expect(result).toEqual({ ok: true, runId: 'run-1' })
    const methods = h.bridge().requests.map((r) => r.method)
    expect(methods.indexOf('sessions.rewind')).toBeLessThan(methods.indexOf('chat.send'))
    expect(h.sent('sessions.rewind').map((r) => r.params)).toEqual([
      { sessionKey: DESK, entryId: 'd1' },
    ])
    expect(h.sent('chat.send')[0]?.params).toMatchObject({
      message: 'earlier question, edited',
      attachments: [{ mimeType: 'text/plain', content: 'aGk=', sizeBytes: 2 }],
    })
    delete gateway['sessions.rewind']
  })

  it('does not send when the rewind fails', async () => {
    const h = harness()
    gateway['sessions.rewind'] = () => {
      throw new Error('entry is not a user message: d2')
    }
    await h.connect()

    const result = await h.service.send({ sessionKey: DESK, text: 'x', files: [], replaceId: 'd2' })

    expect(result).toEqual({
      ok: false,
      error: 'Couldn’t rewind the chat: entry is not a user message: d2',
    })
    expect(h.sent('chat.send')).toEqual([])
    delete gateway['sessions.rewind']
  })

  it('sets and lists reactions through the Gateway', async () => {
    const h = harness()
    gateway['session.reactions.set'] = () => ({
      messageId: 'd2',
      reactions: [{ emoji: '👍', count: 1, identities: [{ id: 'p1' }] }],
    })
    gateway['session.reactions.list'] = () => ({
      sessionId: 'x',
      reactions: { d2: [{ emoji: '👍', count: 1, identities: [{ id: 'p1' }] }] },
    })
    await h.connect()

    const set = await h.service.react({
      sessionKey: DESK,
      messageId: 'd2',
      emoji: '👍',
      remove: false,
    })
    const removed = await h.service.react({
      sessionKey: DESK,
      messageId: 'd2',
      emoji: '👍',
      remove: true,
    })

    expect(set).toEqual({ ok: true, reactions: [{ emoji: '👍', count: 1 }] })
    expect(removed.ok).toBe(true)
    expect(h.sent('session.reactions.set').map((r) => r.params)).toEqual([
      { sessionKey: DESK, messageId: 'd2', emoji: '👍' },
      { sessionKey: DESK, messageId: 'd2', emoji: '👍', remove: true },
    ])
    expect(await h.service.listReactions(DESK)).toEqual({ d2: [{ emoji: '👍', count: 1 }] })
    delete gateway['session.reactions.set']
    delete gateway['session.reactions.list']
  })

  it('reports a refused reaction', async () => {
    const h = harness()
    gateway['session.reactions.set'] = () => {
      throw new Error('identified reaction author required')
    }
    await h.connect()

    expect(
      await h.service.react({ sessionKey: DESK, messageId: 'd2', emoji: '👍', remove: false }),
    ).toEqual({ ok: false, error: 'identified reaction author required' })
    delete gateway['session.reactions.set']
  })

  it('rejects an oversize attachment without calling the Gateway', async () => {
    const h = harness()
    await h.connect()

    const result = await h.service.send({
      sessionKey: DESK,
      text: 'too big',
      files: [
        {
          name: 'big.bin',
          mimeType: 'application/octet-stream',
          data: new Uint8Array(MAX_ATTACHMENT_BYTES + 1),
        },
      ],
    })

    expect(result.ok).toBe(false)
    expect(h.sent('chat.send')).toEqual([])
  })

  it('refuses to send before the Gateway connects', async () => {
    const h = harness()
    h.service.start()

    expect(await h.service.send({ sessionKey: DESK, text: 'hi', files: [] })).toMatchObject({
      ok: false,
    })
    expect(h.sent('chat.send')).toEqual([])
  })

  it('streams a reply into run pushes and pushes each persisted message once', async () => {
    const h = harness()
    await h.connect()
    await h.service.openSession(DESK)
    const chat = (seq: number, frame: Record<string, unknown>) =>
      h.bridge().frame('chat', { runId: 'run-1', sessionKey: DESK, seq, ...frame })

    const item = (phase: string) =>
      h.bridge().frame('agent', {
        runId: 'run-1',
        sessionKey: DESK,
        stream: 'item',
        data: {
          itemId: 'tool:t1',
          toolCallId: 't1',
          kind: 'tool',
          name: 'exec',
          phase,
          title: 'Exec date',
        },
      })

    h.bridge().frame('session.message', { sessionKey: DESK, message: text('user', 'ping', 'u1') })
    item('start')
    h.bridge().frame('session.tool', {
      runId: 'run-1',
      sessionKey: DESK,
      stream: 'tool',
      data: {
        phase: 'result',
        name: 'exec',
        toolCallId: 't1',
        result: [{ type: 'text', text: 'Mon' }],
      },
    })
    item('end')
    chat(1, { state: 'delta', deltaText: 'po', message: text('assistant', 'po', 'x') })
    chat(2, { state: 'delta', deltaText: 'ng' })
    h.bridge().frame('session.message', {
      sessionKey: DESK,
      message: text('assistant', 'pong', 'a1'),
    })
    chat(3, { state: 'final', message: text('assistant', 'pong', 'x') })

    const runs = h.of('run').map((push) => push.run)
    expect(
      runs.map(({ state, progress, draft, steps }) => ({
        state,
        progress,
        draft,
        steps: steps.map((step) => `${step.title}:${step.status}:${String(step.output)}`),
      })),
    ).toEqual([
      { state: 'running', progress: 'Exec date', draft: '', steps: ['Exec date:running:null'] },
      { state: 'running', progress: null, draft: '', steps: ['Exec date:done:Mon'] },
      { state: 'running', progress: null, draft: 'po', steps: ['Exec date:done:Mon'] },
      { state: 'running', progress: null, draft: 'pong', steps: ['Exec date:done:Mon'] },
      { state: 'done', progress: null, draft: 'pong', steps: ['Exec date:done:Mon'] },
    ])
    expect(h.of('message').map((push) => [push.sessionKey, push.message.id])).toEqual([
      [DESK, 'u1'],
      [DESK, 'a1'],
    ])
  })

  it('shows the same claude-cli replies live as on reload, a system-event run included', async () => {
    const h = harness()
    await h.connect()
    await h.service.openSession(DESK)
    h.pushes.length = 0

    // The Gateway sends only its own rows live; it merges the imported CLI rows into
    // history when it is read, so they never arrive as session.message.
    const rows = claudeCliHistory as { role: string; __openclaw?: Record<string, unknown> }[]
    for (const row of rows) {
      const meta = row.__openclaw ?? {}
      if (!meta.transcriptPosition) continue
      h.bridge().frame('session.message', { sessionKey: DESK, message: row, messageId: meta.id })
    }

    const replies = (messages: Message[]) =>
      messages.filter((message) => message.role === 'assistant').map((message) => message.text)
    const live = replies(h.of('message').map((push) => push.message))
    expect(live).toEqual(replies(parseHistory({ messages: rows })))
    expect(live).toEqual([
      'Interim note between tool calls.\n\nFinal answer of turn A.',
      'Reply to the system event.',
    ])
  })

  it('emits a message-tool source reply once and ignores a duplicate delivery-mirror', async () => {
    const h = harness()
    await h.connect()
    await h.service.openSession(DESK)
    h.pushes.length = 0

    h.bridge().frame('session.message', {
      sessionKey: DESK,
      message: text('user', 'status?', 'u-live'),
    })
    h.bridge().frame('session.tool', {
      runId: 'run-msg',
      sessionKey: DESK,
      stream: 'tool',
      data: {
        phase: 'start',
        name: 'message',
        toolCallId: 'call-live-1',
        args: { action: 'send', message: 'Live delivered reply' },
      },
    })
    h.bridge().frame('session.tool', {
      runId: 'run-msg',
      sessionKey: DESK,
      stream: 'tool',
      data: {
        phase: 'result',
        name: 'message',
        toolCallId: 'call-live-1',
        details: {
          ok: true,
          sourceReply: 'Live delivered reply',
          sourceReplySink: 'internal-ui',
        },
      },
    })
    h.bridge().frame('session.message', {
      sessionKey: DESK,
      message: {
        role: 'assistant',
        provider: 'openclaw',
        model: 'delivery-mirror',
        content: [{ type: 'text', text: 'Live delivered reply' }],
        openclawDeliveryMirror: {},
        timestamp: 2,
        __openclaw: { id: 'mirror-live' },
      },
    })
    h.bridge().frame('chat', {
      runId: 'run-msg',
      sessionKey: DESK,
      seq: 1,
      state: 'final',
      message: text('assistant', 'NO_REPLY', 'silent-final'),
    })

    const assistantTexts = h
      .of('message')
      .filter((push) => push.message.role === 'assistant')
      .map((push) => push.message.text)
    expect(assistantTexts).toEqual(['Live delivered reply'])
    expect(h.of('message').some((push) => push.message.text === 'NO_REPLY')).toBe(false)
  })

  it('shows the images a live message-tool send attaches', async () => {
    const h = harness()
    await h.connect()
    await h.service.openSession(DESK)
    h.pushes.length = 0
    const avatar = '/home/test/.openclaw/workspace/test-box/media/outbound/avatar-01.png'
    const tool = (data: Record<string, unknown>) =>
      h.bridge().frame('session.tool', {
        runId: 'run-media',
        sessionKey: DESK,
        stream: 'tool',
        data: { name: 'mcp__openclaw__message', toolCallId: 'toolu_media', ...data },
      })

    h.bridge().frame('session.message', {
      sessionKey: DESK,
      message: text('user', 'icons?', 'u-media'),
    })
    tool({
      phase: 'start',
      args: {
        action: 'send',
        message: 'Here are the icons.',
        attachments: [{ media: avatar, type: 'image' }],
        final: false,
      },
    })
    tool({ phase: 'result', result: 'Sent visible reply to the current source conversation.' })

    const replies = h.of('message').filter((push) => push.message.role === 'assistant')
    expect(replies.map((push) => push.message.text)).toEqual(['Here are the icons.'])
    expect(replies[0]?.message.attachments).toEqual([
      {
        name: 'avatar-01.png',
        mimeType: 'image/png',
        size: 0,
        ref: `/__openclaw__/assistant-media?${new URLSearchParams({ source: avatar, sessionKey: DESK }).toString()}`,
      },
    ])
  })

  it('shows a final message-tool reply once while a claude-cli turn streams', async () => {
    const h = harness()
    await h.connect()
    await h.service.openSession(DESK)
    h.pushes.length = 0
    const reply = '**Build is green.**\n\n- tests pass\n- deploy queued'
    const tool = (data: Record<string, unknown>) =>
      h.bridge().frame('session.tool', {
        runId: 'run-7',
        sessionKey: DESK,
        stream: 'tool',
        data: { name: 'mcp__openclaw__message', toolCallId: 'toolu_final', ...data },
      })
    const chat = (seq: number, frame: Record<string, unknown>) =>
      h.bridge().frame('chat', { runId: 'run-7', sessionKey: DESK, seq, ...frame })

    h.bridge().frame('session.message', {
      sessionKey: DESK,
      message: text('user', 'Is the build green?', 'u7'),
    })
    tool({ phase: 'start', args: { action: 'send', message: reply, final: true } })
    h.bridge().frame('session.message', {
      sessionKey: DESK,
      messageId: 'toolu_final-mirror',
      message: {
        role: 'assistant',
        provider: 'openclaw',
        model: 'delivery-mirror',
        content: [
          { type: 'text', text: '**Build is green.**\r\n\r\n- tests pass  \n- deploy queued\n' },
        ],
        idempotencyKey: 'run-7:message-tool:Zm9vYmFyYmF6:toolu_final',
        openclawDeliveryMirror: {
          kind: 'message-tool-source-reply',
          final: true,
          toolCallId: 'toolu_final',
          sourceTurnId: 'turn-7',
        },
        timestamp: 2,
        __openclaw: { id: 'toolu_final-mirror' },
      },
    })
    tool({
      phase: 'result',
      details: { ok: true, sourceReply: reply, sourceReplySink: 'internal-ui' },
    })
    chat(1, { state: 'delta', deltaText: 'Sent', message: text('assistant', 'Sent', 'x') })
    chat(2, { state: 'delta', deltaText: ' the status above.' })
    chat(3, { state: 'final', message: text('assistant', 'Sent the status above.', 'f') })
    h.bridge().frame('session.message', {
      sessionKey: DESK,
      message: text('assistant', 'Sent the status above.', 'toolu_final-tail', 3),
    })

    const bubbles = h
      .of('message')
      .filter((push) => push.message.role === 'assistant')
      .map((push) => push.message.id)
    expect(bubbles).toEqual(['toolu_final-mirror'])
    expect(h.of('run').map((push) => push.run.draft)).not.toContain('Sent')
  })

  it('keeps a different final text that follows a progress send', async () => {
    const h = harness()
    await h.connect()
    await h.service.openSession(DESK)
    h.pushes.length = 0
    const tool = (data: Record<string, unknown>) =>
      h.bridge().frame('session.tool', {
        runId: 'run-8',
        sessionKey: DESK,
        stream: 'tool',
        data: { name: 'mcp__openclaw__message', toolCallId: 'toolu_progress', ...data },
      })

    h.bridge().frame('session.message', {
      sessionKey: DESK,
      message: text('user', 'Is the build green?', 'u8'),
    })
    tool({ phase: 'start', args: { action: 'send', message: 'Checking CI…', final: false } })
    tool({ phase: 'result', details: { ok: true, sourceReply: 'Checking CI…' } })
    h.bridge().frame('chat', {
      runId: 'run-8',
      sessionKey: DESK,
      seq: 1,
      state: 'delta',
      deltaText: 'Build is green.',
      message: text('assistant', 'Build is green.', 'x'),
    })
    h.bridge().frame('session.message', {
      sessionKey: DESK,
      message: text('assistant', 'Build is green.', 'a8', 3),
    })

    const texts = h
      .of('message')
      .filter((push) => push.message.role === 'assistant')
      .map((push) => push.message.text)
    expect(texts).toEqual(['Checking CI…', 'Build is green.'])
    expect(h.of('run').map((push) => push.run.draft)).toContain('Build is green.')
  })

  it('backfills the open session and briefing sessions after a reconnect', async () => {
    const h = harness()
    await h.connect()
    const opened = await h.service.openSession(DESK)
    expect(opened.messages.map((m) => m.id)).toEqual(['d1', 'd2'])

    h.bridge().status({ kind: 'reconnecting', code: 1006, reason: 'socket closed', failure: null })
    expect(h.of('index').at(-1)?.index.connection).toEqual({
      kind: 'reconnecting',
      retryInMs: null,
      problem: { code: 'closed', detail: 'close code 1006: socket closed' },
    })
    h.bridge().status(CONNECTED)
    await flush()

    const backfills = h.of('backfill').map((push) => ({
      sessionKey: push.sessionKey,
      ids: push.messages.map((message: Message) => message.id),
    }))
    expect(backfills).toEqual(
      expect.arrayContaining([
        { sessionKey: DESK, ids: ['d1', 'd2'] },
        { sessionKey: BRIEFING, ids: ['b0'] },
      ]),
    )
    expect(backfills).toHaveLength(2)
    const resubscribed = h
      .sent('sessions.messages.subscribe')
      .slice(-2)
      .map((r) => r.params.key)
    expect(resubscribed.sort()).toEqual([BRIEFING, DESK].sort())
  })

  it('keeps an open chat live while a Worker pane and another window open other sessions', async () => {
    const h = harness()
    await h.connect()
    await h.service.openSession(DESK)

    await h.service.readSession(CHILD)
    await h.service.openSession(BRIEFING)
    await flush()
    h.bridge().frame('chat', {
      runId: 'run-live',
      sessionKey: DESK,
      seq: 1,
      state: 'final',
      message: text('assistant', 'Reply while the Worker pane is open.', 'd9', 9),
    })
    h.bridge().frame('session.message', {
      sessionKey: DESK,
      message: text('assistant', 'Reply while the Worker pane is open.', 'd9', 9),
    })

    const subscribed = new Set<unknown>()
    for (const { method, params } of h.bridge().requests) {
      if (method === 'sessions.messages.subscribe') subscribed.add(params.key)
      if (method === 'sessions.messages.unsubscribe') subscribed.delete(params.key)
    }
    expect(subscribed.has(DESK), 'the Gateway still sends the open chat').toBe(true)
    expect(
      h
        .of('message')
        .filter((push) => push.sessionKey === DESK)
        .map((push) => push.message.text),
    ).toEqual(['Reply while the Worker pane is open.'])
  })

  it('backfills a chat opened earlier when the connection drops and returns', async () => {
    const h = harness()
    await h.connect()
    await h.service.openSession(DESK)
    await h.service.openSession(BRIEFING)

    h.bridge().status({ kind: 'reconnecting', code: 1006, reason: 'socket closed', failure: null })
    const missed = text('assistant', 'Sent during the gap.', 'd3', 3)
    const before = histories[DESK] ?? []
    histories[DESK] = [...before, missed]
    try {
      h.bridge().status(CONNECTED)
      await flush()
    } finally {
      histories[DESK] = before
    }

    const desk = h.of('backfill').filter((push) => push.sessionKey === DESK)
    expect(desk.at(-1)?.messages.map((message: Message) => message.id)).toContain('d3')
    expect(
      h
        .bridge()
        .requests.filter((r) => r.method === 'sessions.messages.subscribe')
        .map((r) => r.params.key),
    ).toContain(DESK)
  })

  it('marks an unread session read when it is opened', async () => {
    const h = harness()
    await h.connect()

    await h.service.openSession(DESK)
    await h.service.openSession(BRIEFING)

    expect(h.sent('sessions.patch').map((r) => r.params)).toEqual([{ key: DESK, unread: false }])
    expect(h.service.snapshot().index.agents.find((a) => a.id === 'chief')?.unread).toBe(0)
  })

  it('loads the previous Gateway page with offset and stops at the start', async () => {
    const h = harness()
    await h.connect()
    const original = gateway['chat.history']
    if (!original) throw new Error('chat.history handler missing')
    gateway['chat.history'] = (params) => {
      if (params.offset === undefined) {
        return {
          messages: [text('user', 'boundary', 'b'), text('assistant', 'newest', 'n', 2)],
          hasMore: true,
          nextOffset: 2,
        }
      }
      if (params.offset === 2) {
        return {
          messages: [text('user', 'oldest', 'o', 0), text('user', 'boundary', 'b')],
          hasMore: false,
        }
      }
      return { messages: [], hasMore: true, nextOffset: params.offset }
    }
    try {
      const opened = await h.service.openSession(DESK)
      expect(opened.messages.map((m) => m.id)).toEqual(['b', 'n'])
      expect(opened.hasMore).toBe(true)

      const older = await h.service.loadOlder(DESK)
      expect(older.messages.map((m) => m.id)).toEqual(['o', 'b'])
      expect(older.hasMore).toBe(false)
      expect(await h.service.loadOlder(DESK)).toEqual({ messages: [], hasMore: false })

      expect(h.sent('chat.history').map((r) => r.params)).toEqual([
        { sessionKey: DESK, limit: 200 },
        { sessionKey: DESK, limit: 200, offset: 2 },
      ])
      expect(h.service.snapshot().index.sessions.find((row) => row.key === DESK)?.preview).toBe(
        'newest',
      )
    } finally {
      gateway['chat.history'] = original
    }
  })

  it('stops paging when nextOffset does not advance', async () => {
    const h = harness()
    await h.connect()
    const original = gateway['chat.history']
    if (!original) throw new Error('chat.history handler missing')
    gateway['chat.history'] = () => ({
      messages: [text('user', 'only page', 'o')],
      hasMore: true,
      nextOffset: 0,
    })
    try {
      const opened = await h.service.openSession(DESK)
      expect(opened.hasMore).toBe(false)
      expect(await h.service.loadOlder(DESK)).toEqual({ messages: [], hasMore: false })
      expect(h.sent('chat.history')).toHaveLength(1)
    } finally {
      gateway['chat.history'] = original
    }
  })

  it('reports a windowReset older page as a replacement tail', async () => {
    const h = harness()
    await h.connect()
    const original = gateway['chat.history']
    if (!original) throw new Error('chat.history handler missing')
    let calls = 0
    gateway['chat.history'] = () => {
      calls += 1
      if (calls === 1) {
        return {
          messages: [text('assistant', 'newest', 'n')],
          hasMore: true,
          nextOffset: 2,
        }
      }
      return {
        messages: [text('assistant', 'reset tail', 'r')],
        hasMore: false,
        windowReset: true,
      }
    }
    try {
      await h.service.openSession(DESK)
      const older = await h.service.loadOlder(DESK)
      expect(older).toEqual({
        messages: expect.any(Array),
        hasMore: false,
        replace: true,
      })
      expect(older.messages.map((m) => m.id)).toEqual(['r'])
    } finally {
      gateway['chat.history'] = original
    }
  })

  it('reads a session without opening it, subscribing to it, or marking it read', async () => {
    const h = harness()
    await h.connect()

    h.window.focused = true
    await h.service.readSession(DESK)
    h.bridge().frame('sessions.changed', { sessionKey: DESK, agentId: 'chief', unread: true })
    await flush()
    await h.service.openSession(BRIEFING)

    expect(h.sent('chat.history').map((r) => r.params)).toContainEqual(
      expect.objectContaining({ sessionKey: DESK }),
    )
    expect(h.sent('sessions.patch')).toEqual([])
    expect(h.sent('sessions.messages.subscribe').map((r) => r.params)).not.toContainEqual(
      expect.objectContaining({ key: DESK }),
    )
    expect(h.sent('sessions.messages.unsubscribe')).toEqual([])
  })

  it('sends routine replies to the bot main chat and counts them there', async () => {
    const h = harness()
    await h.connect()
    const routine = (sessionKey: string, body: string, id: string) =>
      h.bridge().frame('session.message', { sessionKey, message: text('assistant', body, id) })
    const botUnread = () => h.service.snapshot().index.agents.find((a) => a.id === 'brief')?.unread

    h.bridge().frame('sessions.changed', { sessionKey: BRIEFING, agentId: 'brief', unread: true })
    routine(BRIEFING, '**Three things** today\nmore detail', 'b1')
    h.advance(NOTICE_SETTLE_MS)
    expect(h.notices).toEqual([
      {
        title: 'Briefer',
        body: 'Three things today',
        sessionKey: 'agent:brief:main',
        silent: false,
      },
    ])
    expect(botUnread()).toBe(1)

    h.window.focused = true
    await h.service.openSession('agent:brief:main')
    expect(botUnread()).toBe(0)
    expect(h.sent('sessions.patch').map((r) => r.params)).toContainEqual({
      key: BRIEFING,
      unread: false,
    })

    h.advance(NOTICE_GRACE_MS)
    routine(BRIEFING, 'Evening summary', 'b2')
    h.advance(NOTICE_SETTLE_MS)
    expect(h.notices).toHaveLength(1)
  })

  it('stays silent and adds no unread when a routine answers NO_REPLY', async () => {
    const h = harness()
    await h.connect()
    h.bridge().frame('sessions.changed', { sessionKey: BRIEFING, agentId: 'brief', unread: true })
    h.bridge().frame('session.message', {
      sessionKey: BRIEFING,
      message: text('assistant', 'NO_REPLY', 'q1'),
    })
    h.advance(NOTICE_SETTLE_MS)
    expect(h.notices).toEqual([])
    const index = h.service.snapshot().index
    expect(index.agents.find((a) => a.id === 'brief')?.unread).toBe(0)
    expect(index.sessions.find((row) => row.key === BRIEFING)?.unreadCount).toBe(0)
  })

  it('notifies once about a bot reply that finishes in the background, mirror and all', async () => {
    const h = harness()
    await h.connect()
    await h.service.openSession(BRIEFING)
    const chat = (seq: number, frame: Record<string, unknown>) =>
      h.bridge().frame('chat', { runId: 'run-9', sessionKey: DESK, seq, ...frame })
    const mirror = () =>
      h.bridge().frame('session.message', {
        sessionKey: DESK,
        message: {
          role: 'assistant',
          provider: 'openclaw',
          model: 'delivery-mirror',
          content: [{ type: 'text', text: 'Here is the plan\nStep one' }],
          timestamp: 9,
          __openclaw: { id: 'mirror-1' },
        },
      })

    chat(1, { state: 'delta', deltaText: 'Here', message: text('assistant', 'Here', 'x') })
    chat(2, { state: 'final', message: text('assistant', 'Here is the plan\nStep one', 'f') })
    mirror()
    h.advance(NOTICE_SETTLE_MS)
    mirror()
    h.advance(NOTICE_SETTLE_MS)

    expect(h.notices).toEqual([
      { title: 'Chief', body: 'Here is the plan', sessionKey: DESK, silent: false },
    ])
  })

  it('counts each finished reply until the chat is opened, then clears it and marks how far', async () => {
    const h = harness()
    await h.connect()
    const turn = (runId: string, body: string) => {
      h.bridge().frame('chat', {
        runId,
        sessionKey: DESK,
        seq: 1,
        state: 'final',
        message: text('assistant', body, runId),
      })
      h.advance(NOTICE_SETTLE_MS)
    }
    const desk = () => h.service.snapshot().index.sessions.find((row) => row.key === DESK)
    const chief = () => h.service.snapshot().index.agents.find((row) => row.id === 'chief')

    turn('run-a', 'First answer')
    h.advance(1_000)
    turn('run-b', 'Second answer')
    expect(desk()).toMatchObject({ unread: true, unreadCount: 2 })
    expect(chief()?.unread).toBe(2)

    await h.service.openSession(DESK)
    expect(desk()).toMatchObject({ unread: false, unreadCount: 0, readThrough: 1 })
    expect(h.sent('sessions.patch').map((r) => r.params)).toEqual([{ key: DESK, unread: false }])
  })

  it('treats a reply as read while the open chat sits at the bottom of the focused window', async () => {
    const h = harness()
    await h.connect()
    await h.service.openSession(DESK)
    h.window.focused = true
    h.service.reading(DESK, true)
    const deliver = (id: string, timestamp: number) => {
      h.bridge().frame('sessions.changed', { sessionKey: DESK, agentId: 'chief', unread: true })
      h.bridge().frame('session.message', {
        sessionKey: DESK,
        message: text('assistant', `Reply ${id}`, id, timestamp),
      })
      h.advance(NOTICE_SETTLE_MS + NOTICE_GRACE_MS)
    }
    const desk = () => h.service.snapshot().index.sessions.find((row) => row.key === DESK)

    deliver('r1', 5)
    await flush()
    expect(h.notices).toEqual([])
    expect(desk()).toMatchObject({ unreadCount: 0, readThrough: 5 })

    h.service.reading(DESK, false)
    deliver('r2', 6)
    await flush()
    expect(h.notices).toEqual([])
    expect(desk()).toMatchObject({ unreadCount: 1, readThrough: 5 })

    h.service.reading(DESK, true)
    await flush()
    expect(desk()).toMatchObject({ unreadCount: 0, readThrough: 6 })
  })

  it('marks the open chat read when the window comes back to the front', async () => {
    const h = harness()
    await h.connect()
    await h.service.openSession(DESK)
    h.service.reading(DESK, true)
    h.bridge().frame('session.message', {
      sessionKey: DESK,
      message: text('assistant', 'While you were away', 'w1', 7),
    })
    h.bridge().frame('sessions.changed', { sessionKey: DESK, agentId: 'chief', unread: true })
    h.advance(NOTICE_SETTLE_MS)
    expect(h.notices.map((notice) => notice.body)).toEqual(['While you were away'])
    expect(h.service.snapshot().index.sessions.find((row) => row.key === DESK)?.unreadCount).toBe(1)

    h.window.focused = true
    h.service.windowFocused()
    await flush()
    expect(h.service.snapshot().index.sessions.find((row) => row.key === DESK)).toMatchObject({
      unreadCount: 0,
      readThrough: 7,
    })
  })

  it('stays quiet when a parented group turn only handles an inter-session message', async () => {
    const h = harness()
    await h.connect()
    const group = (fields: Record<string, unknown>) =>
      h.bridge().frame('sessions.changed', {
        sessionKey: GROUP,
        agentId: 'chief',
        spawnedBy: DESK,
        label: 'Desk group',
        ...fields,
      })

    group({ status: 'running' })
    h.bridge().frame('session.message', {
      sessionKey: GROUP,
      message: {
        role: 'user',
        content: [{ type: 'text', text: 'status from research' }],
        provenance: { kind: 'inter_session', sourceSessionKey: 'agent:research:main' },
        timestamp: 4,
        __openclaw: { id: 'relay-1' },
      },
    })
    h.bridge().frame('session.message', {
      sessionKey: GROUP,
      message: text('assistant', 'Noted the report', 'relay-ack', 5),
    })
    group({ status: 'done' })
    h.advance(NOTICE_SETTLE_MS)

    expect(h.notices).toEqual([])
  })

  it('stays quiet when the group turn is only a relay prefix', async () => {
    const h = harness()
    await h.connect()
    h.bridge().frame('sessions.changed', {
      sessionKey: GROUP,
      agentId: 'chief',
      spawnedBy: DESK,
      label: 'Desk group',
      status: 'running',
    })
    h.bridge().frame('session.message', {
      sessionKey: GROUP,
      message: {
        role: 'user',
        content: [{ type: 'text', text: '[Inter-session message]\nrelay body' }],
        timestamp: 5,
        __openclaw: { id: 'relay-2' },
      },
    })
    h.bridge().frame('sessions.changed', {
      sessionKey: GROUP,
      agentId: 'chief',
      spawnedBy: DESK,
      label: 'Desk group',
      status: 'done',
    })
    h.advance(NOTICE_SETTLE_MS)

    expect(h.notices).toEqual([])
  })

  it('notifies once for a visible reply in a parented group, under the replying bot', async () => {
    const h = harness()
    await h.connect()
    h.bridge().frame('sessions.changed', {
      sessionKey: GROUP,
      agentId: 'chief',
      spawnedBy: DESK,
      label: 'Desk group',
      status: 'running',
    })
    h.bridge().frame('chat', {
      runId: 'group-run',
      sessionKey: GROUP,
      seq: 1,
      state: 'final',
      spawnedBy: DESK,
      message: text('assistant', 'The notes are ready\nMore below', 'g1'),
    })
    h.advance(NOTICE_SETTLE_MS)

    expect(h.notices).toEqual([
      {
        title: 'Chief',
        body: 'The notes are ready',
        sessionKey: GROUP,
        silent: false,
      },
    ])
  })

  it('stays quiet for a muted group while the bot itself is not muted', async () => {
    const h = harness()
    await h.connect()
    h.settings.current = { ...NOTIFICATION_DEFAULTS, mutedGroups: [GROUP] }
    h.bridge().frame('chat', {
      runId: 'group-muted',
      sessionKey: GROUP,
      seq: 1,
      state: 'final',
      message: text('assistant', 'Still here', 'gm'),
    })
    h.advance(NOTICE_SETTLE_MS)

    expect(h.notices).toEqual([])
  })

  it('collapses a burst of replies in one chat into the latest notice', async () => {
    const h = harness()
    await h.connect()
    const bodies = ['First line', 'Second line', 'Third line']
    for (const [index, body] of bodies.entries()) {
      h.bridge().frame('chat', {
        runId: `burst-${String(index)}`,
        sessionKey: DESK,
        seq: 1,
        state: 'final',
        message: text('assistant', body, `burst-${String(index)}`),
      })
      if (index < bodies.length - 1) h.advance(100)
    }
    h.advance(NOTICE_SETTLE_MS)

    expect(h.notices).toEqual([
      { title: 'Chief', body: 'Third line', sessionKey: DESK, silent: false },
    ])
  })

  it('stays quiet for a heartbeat turn even when it carries reply text', async () => {
    const h = harness()
    await h.connect()
    h.bridge().frame('agent', {
      runId: 'hb-1',
      sessionKey: DESK,
      agentId: 'chief',
      stream: 'lifecycle',
      isHeartbeat: true,
      data: {
        phase: 'end',
        terminalReply: { disposition: 'visible', text: 'Heartbeat note' },
      },
    })
    h.advance(NOTICE_SETTLE_MS)

    expect(h.notices).toEqual([])
  })

  it('reports a finished or failed Worker under its parent bot', async () => {
    const h = harness()
    await h.connect()
    const child = (fields: Record<string, unknown>) =>
      h.bridge().frame('sessions.changed', {
        sessionKey: CHILD,
        agentId: 'chief',
        spawnedBy: DESK,
        label: 'pong-check',
        ...fields,
      })

    child({ status: 'running' })
    child({ status: 'done' })
    h.advance(NOTICE_SETTLE_MS + NOTICE_GRACE_MS)
    child({ status: 'running' })
    child({ status: 'failed' })
    h.advance(NOTICE_SETTLE_MS)

    expect(h.notices).toEqual([
      { title: 'Chief', body: 'Worker finished: pong-check', sessionKey: DESK, silent: false },
      { title: 'Chief', body: 'Worker failed: pong-check', sessionKey: DESK, silent: false },
    ])
    expect(h.service.snapshot().index.agents.find((row) => row.id === 'chief')?.unread).toBe(1)
  })

  it('follows the notification settings: off, muted, quiet', async () => {
    const h = harness()
    await h.connect()
    let run = 0
    const reply = () => {
      run += 1
      h.bridge().frame('chat', {
        runId: `run-${String(run)}`,
        sessionKey: DESK,
        seq: 1,
        state: 'final',
        message: text('assistant', 'Secret plan', `m${String(run)}`),
      })
      h.advance(NOTICE_SETTLE_MS)
    }

    h.settings.current = { ...NOTIFICATION_DEFAULTS, enabled: false }
    reply()
    h.settings.current = { ...NOTIFICATION_DEFAULTS, mutedAgents: ['chief'] }
    reply()
    h.settings.current = { ...NOTIFICATION_DEFAULTS, preview: false, sound: false }
    reply()

    expect(h.notices).toEqual([
      { title: 'Chief', body: 'New message', sessionKey: DESK, silent: true },
    ])
    expect(h.service.snapshot().index.sessions.find((row) => row.key === DESK)?.unreadCount).toBe(3)
  })

  it('retries a paused bridge with growing backoff and resets after connecting', async () => {
    const h = harness()
    h.service.start()

    h.bridge().status({ kind: 'paused', detailCode: 'AUTH_TOKEN_MISMATCH', reason: 'bad token' })
    expect(h.of('index').at(-1)?.index.connection).toEqual({
      kind: 'unavailable',
      problem: { code: 'gateway-auth-failed', detail: 'AUTH_TOKEN_MISMATCH: bad token' },
    })
    expect(h.bridges[0]?.closed).toBe(true)
    h.timers[0]?.run()
    h.bridge().status({ kind: 'paused', detailCode: null, reason: 'still paused' })
    h.timers[1]?.run()
    h.bridge().status(CONNECTED)
    await flush()
    h.bridge().status({ kind: 'paused', detailCode: null, reason: 'paused again' })

    expect(h.bridges).toHaveLength(3)
    expect(h.timers.map((timer) => timer.ms)).toEqual([
      1_000,
      2_000,
      AGENT_ROSTER_INTERVAL_MS,
      1_000,
    ])
  })

  it('keeps waiting for approval across retries and connects once approved', async () => {
    const h = harness()
    const pairing = (requestId: string | null): BridgeStatus => ({
      kind: 'pairing-required',
      pairing: { requestId, deviceId: null, requestedScopes: ['operator.read'] },
    })
    h.service.start()

    h.bridge().status({ kind: 'connecting' })
    h.bridge().status(pairing('req-1'))
    expect(h.of('index').at(-1)?.index.connection).toEqual({
      kind: 'pairing-required',
      requestId: 'req-1',
      deviceId: DEVICE_ID,
    })
    expect(h.bridges[0]?.closed).toBe(true)

    h.timers[0]?.run()
    h.bridge().status({ kind: 'connecting' })
    h.bridge().status(pairing('req-1'))
    h.timers[1]?.run()
    h.bridge().status({ kind: 'connecting' })
    expect(h.of('index').at(-1)?.index.connection).toMatchObject({ kind: 'pairing-required' })
    h.bridge().status(CONNECTED)
    await flush()

    const kinds = h.of('index').map((push) => push.index.connection.kind)
    expect(kinds.slice(0, kinds.indexOf('connected') + 1)).toEqual([
      'connecting',
      'pairing-required',
      'pairing-required',
      'connected',
    ])
    expect(h.bridges).toHaveLength(3)
    expect(h.timers.map((timer) => timer.ms)).toEqual([1_000, 2_000, AGENT_ROSTER_INTERVAL_MS])
    expect(h.sent('sessions.subscribe')).toHaveLength(1)
  })

  it('falls back to approved scopes when a full-scope connect needs a scope upgrade', async () => {
    const approved = ['operator.read', 'operator.write', 'operator.approvals']
    const h = harness({ approvedScopes: approved })
    h.service.start()
    expect(h.createOpts[0]).toBeUndefined()

    h.bridge().status({
      kind: 'pairing-required',
      pairing: {
        requestId: 'req-upgrade',
        deviceId: null,
        requestedScopes: [...approved, 'operator.admin'],
      },
    })
    expect(h.bridges[0]?.closed).toBe(true)
    expect(h.createOpts[1]).toEqual({ scopes: approved })

    h.bridge().status({
      kind: 'connected',
      scopes: approved,
      methods: [],
      serverVersion: '2026.11.3',
    })
    await flush()

    expect(h.of('index').at(-1)?.index.connection).toEqual({
      kind: 'connected',
      serverVersion: '2026.11.3',
      scopes: approved,
      methods: [],
      scopeUpgrade: { requestId: 'req-upgrade', missingScopes: ['operator.admin'] },
    })
    expect(h.timers.map((timer) => timer.ms)).toContain(5 * 60 * 1000)
    expect(h.sent('sessions.subscribe')).toHaveLength(1)
  })

  it('retries a full-scope connect from the upgrade notice and on the periodic timer', async () => {
    const approved = ['operator.read', 'operator.write', 'operator.approvals']
    const h = harness({ approvedScopes: approved })
    h.service.start()
    h.bridge().status({
      kind: 'pairing-required',
      pairing: {
        requestId: 'req-1',
        deviceId: null,
        requestedScopes: [...approved, 'operator.admin'],
      },
    })
    h.bridge().status({
      kind: 'connected',
      scopes: approved,
      methods: [],
      serverVersion: '2026.11.3',
    })
    await flush()

    const upgradeTimer = h.timers.find((timer) => timer.ms === 5 * 60 * 1000)
    expect(upgradeTimer).toBeDefined()
    upgradeTimer?.run()
    expect(h.createOpts.at(-1)).toBeUndefined()

    h.bridge().status({
      kind: 'pairing-required',
      pairing: {
        requestId: 'req-2',
        deviceId: null,
        requestedScopes: [...approved, 'operator.admin'],
      },
    })
    h.bridge().status({
      kind: 'connected',
      scopes: approved,
      methods: [],
      serverVersion: '2026.11.3',
    })
    await flush()
    expect(h.of('index').at(-1)?.index.connection).toMatchObject({
      kind: 'connected',
      scopeUpgrade: { requestId: 'req-2', missingScopes: ['operator.admin'] },
    })

    h.service.requestScopeUpgrade()
    expect(h.createOpts.at(-1)).toBeUndefined()
    h.bridge().status({
      kind: 'connected',
      scopes: [...approved, 'operator.admin'],
      methods: [],
      serverVersion: '2026.11.3',
    })
    await flush()
    expect(h.of('index').at(-1)?.index.connection).toEqual({
      kind: 'connected',
      serverVersion: '2026.11.3',
      scopes: [...approved, 'operator.admin'],
      methods: [],
    })
  })

  it('stops showing the pairing state when a retry fails another way', () => {
    const h = harness()
    h.service.start()
    h.bridge().status({
      kind: 'pairing-required',
      pairing: { requestId: 'req-1', deviceId: 'gateway-named-device', requestedScopes: [] },
    })
    expect(h.of('index').at(-1)?.index.connection).toMatchObject({
      deviceId: 'gateway-named-device',
    })

    h.timers[0]?.run()
    h.bridge().status({ kind: 'reconnecting', code: 1006, reason: 'socket closed', failure: null })
    expect(h.of('index').at(-1)?.index.connection).toEqual({
      kind: 'reconnecting',
      retryInMs: null,
      problem: { code: 'closed', detail: 'close code 1006: socket closed' },
    })
    h.bridge().status({ kind: 'paused', detailCode: 'AUTH_TOKEN_MISMATCH', reason: 'bad token' })
    expect(h.of('index').at(-1)?.index.connection).toEqual({
      kind: 'unavailable',
      problem: { code: 'gateway-auth-failed', detail: 'AUTH_TOKEN_MISMATCH: bad token' },
    })
    expect(h.timers).toHaveLength(2)
  })

  it('toggles, runs, and opens a routine through Gateway cron methods', async () => {
    const h = harness()
    await h.connect()

    expect(h.of('index').at(-1)?.index.routines).toEqual([
      {
        id: 'job-1',
        name: 'Morning briefing',
        agentId: 'brief',
        enabled: true,
        schedule: 'Weekdays at 7:30 AM',
        cronExpr: '30 7 * * 1-5',
        tz: null,
        scheduleKind: 'cron',
        everyMs: null,
        atMs: null,
        system: false,
        nextRunAt: 2_000,
        lastStatus: 'ok',
        sessionKey: BRIEFING,
      },
    ])

    await expect(h.service.setRoutineEnabled('job-1', false)).resolves.toEqual({ ok: true })
    expect(h.sent('cron.update')).toEqual([
      { method: 'cron.update', params: { id: 'job-1', patch: { enabled: false } } },
    ])
    expect(h.sent('cron.list').length).toBeGreaterThan(1)

    await expect(h.service.runRoutine('job-1')).resolves.toEqual({ ok: true })
    expect(h.sent('cron.run')).toEqual([
      { method: 'cron.run', params: { id: 'job-1', mode: 'force' } },
    ])

    await expect(h.service.openRoutineSession('job-1')).resolves.toEqual({
      ok: true,
      sessionKey: BRIEFING,
    })
    expect(h.sent('cron.runs')).toEqual([])
  })

  it('updates a routine schedule through cron.update with Asia/Seoul', async () => {
    const h = harness()
    await h.connect()
    const original = gateway['cron.list']
    gateway['cron.list'] = () => ({
      jobs: [
        {
          id: 'job-1',
          name: 'morning',
          displayName: 'Morning briefing',
          agentId: 'brief',
          enabled: true,
          schedule: { kind: 'cron', expr: '0 8 * * 1-5', tz: 'Asia/Seoul' },
          nextRunAtMs: 2_000,
          lastRunStatus: 'ok',
          sessionKey: BRIEFING,
        },
      ],
    })
    try {
      await expect(
        h.service.updateRoutineSchedule('job-1', {
          days: [1, 2, 3, 4, 5],
          times: [{ hour: 8, minute: 15 }],
        }),
      ).resolves.toEqual({ ok: true })
      expect(h.sent('cron.update').at(-1)).toEqual({
        method: 'cron.update',
        params: {
          id: 'job-1',
          patch: { schedule: { kind: 'cron', expr: '15 8 * * 1-5', tz: 'Asia/Seoul' } },
        },
      })
      expect(h.of('index').at(-1)?.index.routines[0]).toMatchObject({
        cronExpr: '0 8 * * 1-5',
        tz: 'Asia/Seoul',
        schedule: 'Weekdays at 8:00 AM (Asia/Seoul)',
      })
    } finally {
      if (original) gateway['cron.list'] = original
    }
  })

  it('rejects an empty schedule before calling the Gateway', async () => {
    const h = harness()
    await h.connect()
    await expect(
      h.service.updateRoutineSchedule('job-1', { days: [], times: [{ hour: 8, minute: 0 }] }),
    ).resolves.toEqual({ ok: false, error: 'Pick at least one day of the week.' })
    expect(h.sent('cron.update')).toEqual([])
  })

  it('returns a precise reason when cron.update lacks operator.admin', async () => {
    const h = harness()
    await h.connect()
    h.bridge().rejects.set(
      'cron.update',
      Object.assign(new Error('missing scope: operator.admin'), {
        code: 'FORBIDDEN',
        gatewayCode: 'FORBIDDEN',
        details: {
          code: 'MISSING_SCOPE',
          missingScope: 'operator.admin',
          requiredScopes: ['operator.admin'],
        },
      }),
    )

    await expect(h.service.setRoutineEnabled('job-1', false)).resolves.toEqual({
      ok: false,
      error: 'Gateway denied cron.update: missing scope operator.admin (requires operator.admin)',
    })

    await expect(
      h.service.updateRoutineSchedule('job-1', {
        days: [1, 2, 3, 4, 5],
        times: [{ hour: 9, minute: 0 }],
      }),
    ).resolves.toEqual({
      ok: false,
      error: 'Gateway denied cron.update: missing scope operator.admin (requires operator.admin)',
    })
  })

  it('opens a routine session from cron.runs when the job has no sticky key', async () => {
    const h = harness()
    await h.connect()
    const original = gateway['cron.list']
    gateway['cron.list'] = () => ({
      jobs: [
        {
          id: 'job-1',
          name: 'morning',
          displayName: 'Morning briefing',
          agentId: 'brief',
          enabled: true,
          schedule: { kind: 'cron', expr: '30 7 * * 1-5' },
          nextRunAtMs: 2_000,
          lastRunStatus: 'ok',
        },
      ],
    })
    try {
      await h.service.setRoutineEnabled('job-1', true)
      await expect(h.service.openRoutineSession('job-1')).resolves.toEqual({
        ok: true,
        sessionKey: BRIEFING,
      })
      expect(h.sent('cron.runs')).toEqual([
        { method: 'cron.runs', params: { id: 'job-1', scope: 'job', limit: 1 } },
      ])
    } finally {
      if (original) gateway['cron.list'] = original
    }
  })

  it('creates a bot via agents.create and writes IDENTITY.md and AGENTS.md when operator.admin is granted', async () => {
    const h = harness()
    h.service.start()
    h.bridge().status({
      kind: 'connected',
      scopes: ['operator.read', 'operator.write', 'operator.admin'],
      methods: ['agents.create', 'agents.files.set'],
      serverVersion: '2026.11.3',
    })
    await flush()

    gateway['agents.create'] = (params) => ({
      ok: true,
      agentId: 'analyst',
      name: params.name,
      workspace: '/tmp/analyst',
    })
    gateway['agents.files.set'] = (params) => ({
      ok: true,
      agentId: params.agentId,
      workspace: '/tmp/analyst',
      file: { name: params.name, path: `/tmp/analyst/${String(params.name)}`, missing: false },
    })
    try {
      const created = await h.service.createAgent({
        name: 'Analyst',
        title: 'Market research',
        model: 'acme/model-a',
        instructions: 'Always cite sources.',
      })
      expect(created).toEqual({ ok: true, agentId: 'analyst' })
      expect(h.sent('agents.create')).toEqual([
        { method: 'agents.create', params: { name: 'Analyst', model: 'acme/model-a' } },
      ])
      expect(h.sent('agents.files.set')).toEqual([
        {
          method: 'agents.files.set',
          params: {
            agentId: 'analyst',
            name: 'IDENTITY.md',
            content: '# Analyst\n\n- **Name:** Analyst\n- **Theme:** Market research\n',
          },
        },
        {
          method: 'agents.files.set',
          params: {
            agentId: 'analyst',
            name: 'AGENTS.md',
            content: 'Always cite sources.\n',
          },
        },
      ])
    } finally {
      delete gateway['agents.create']
      delete gateway['agents.files.set']
    }
  })

  it('reports clearly when creating a bot lacks operator.admin or agents.create', async () => {
    const h = harness()
    await h.connect()
    await expect(h.service.createAgent({ name: 'Analyst' })).resolves.toEqual({
      ok: false,
      error: 'Creating a bot needs operator.admin on the Gateway.',
    })
  })

  it('re-reads agents.list once after a burst of config.changed and shows the new bot', async () => {
    const h = harness()
    await h.connect()
    const listsBefore = h.sent('agents.list').length
    const sessionsBefore = h.sent('sessions.list').length
    const original = gateway['agents.list']
    gateway['agents.list'] = () => {
      const current = original?.({}) as { defaultId?: string; agents?: unknown[] }
      return {
        defaultId: current?.defaultId ?? 'chief',
        agents: [...(current?.agents ?? []), { id: 'field', identity: { name: 'Field' } }],
      }
    }
    try {
      h.bridge().frame('config.changed', { path: 'openclaw.json', hash: 'a', ts: 1 })
      h.bridge().frame('config.changed', { path: 'openclaw.json', hash: 'b', ts: 2 })
      h.advance(AGENT_ROSTER_DEBOUNCE_MS - 1)
      await flush()
      expect(h.sent('agents.list')).toHaveLength(listsBefore)

      h.advance(1)
      await flush()
      expect(h.sent('agents.list')).toHaveLength(listsBefore + 1)
      expect(h.sent('sessions.list')).toHaveLength(sessionsBefore)
      expect(
        h
          .of('index')
          .at(-1)
          ?.index.agents.map((agent) => agent.id),
      ).toEqual(['chief', 'brief', 'field'])
    } finally {
      if (original) gateway['agents.list'] = original
    }
  })

  it('does not push the sidebar when a roster refresh sees the same agents', async () => {
    const h = harness()
    await h.connect()
    const pushes = h.of('index').length
    h.bridge().frame('config.changed', { path: 'openclaw.json', hash: 'same', ts: 1 })
    h.advance(AGENT_ROSTER_DEBOUNCE_MS)
    await flush()
    expect(h.sent('agents.list').length).toBeGreaterThan(1)
    expect(h.of('index')).toHaveLength(pushes)
  })

  it('does not run a second agents.list while a roster refresh is in flight', async () => {
    const h = harness()
    await h.connect()
    const original = gateway['agents.list']
    const added = () => {
      const current = original?.({}) as { defaultId?: string; agents?: unknown[] }
      return {
        defaultId: current?.defaultId ?? 'chief',
        agents: [...(current?.agents ?? []), { id: 'field', identity: { name: 'Field' } }],
      }
    }
    // A `let` that is both narrowed and assigned inside the request closure collapses to
    // `never` under the checker. Hold the resolver on an object so the follow-up stays typed.
    const hang: { resolve: ((roster: ReturnType<typeof added>) => void) | null } = {
      resolve: null,
    }
    gateway['agents.list'] = () => {
      if (hang.resolve) return added()
      return new Promise<ReturnType<typeof added>>((resolve) => {
        hang.resolve = resolve
      })
    }
    const release = () => {
      const resolve = hang.resolve
      if (!resolve) return
      resolve(added())
    }
    try {
      const before = h.sent('agents.list').length
      h.bridge().frame('config.changed', { path: 'openclaw.json', hash: '1', ts: 1 })
      h.advance(AGENT_ROSTER_DEBOUNCE_MS)
      await flush()
      expect(h.sent('agents.list')).toHaveLength(before + 1)

      h.bridge().frame('config.changed', { path: 'openclaw.json', hash: '2', ts: 2 })
      h.advance(AGENT_ROSTER_DEBOUNCE_MS)
      await flush()
      expect(h.sent('agents.list')).toHaveLength(before + 1)

      release()
      await flush()
      expect(h.sent('agents.list')).toHaveLength(before + 2)
      expect(
        h
          .of('index')
          .at(-1)
          ?.index.agents.map((agent) => agent.id),
      ).toContain('field')
    } finally {
      release()
      if (original) gateway['agents.list'] = original
    }
  })

  it('keeps agent order when a focus refresh returns agents.list in a different order', async () => {
    const h = harness()
    await h.connect()
    const original = gateway['agents.list']
    const roster = (ids: readonly string[]) => () => ({
      defaultId: 'chief',
      agents: ids.map((id) => ({ id, identity: { name: id === 'chief' ? 'Chief' : id } })),
    })
    const ids = () =>
      h
        .of('index')
        .at(-1)
        ?.index.agents.map((agent) => agent.id)
    gateway['agents.list'] = roster(['chief', 'brief', 'alpha'])
    try {
      h.service.windowFocused()
      await flush()
      expect(ids()).toEqual(['chief', 'brief', 'alpha'])

      gateway['agents.list'] = roster(['chief', 'alpha', 'brief'])
      h.service.windowFocused()
      await flush()
      expect(ids()).toEqual(['chief', 'brief', 'alpha'])
    } finally {
      if (original) gateway['agents.list'] = original
    }
  })

  it('re-reads agents.list when the window gains focus and skips the read while disconnected', async () => {
    const h = harness()
    await h.connect()
    const pushes = h.of('index').length
    const lists = h.sent('agents.list').length
    h.service.windowFocused()
    await flush()
    expect(h.sent('agents.list')).toHaveLength(lists + 1)
    expect(h.of('index')).toHaveLength(pushes)

    const original = gateway['agents.list']
    const roster = (ids: readonly string[]) => () => ({
      defaultId: 'chief',
      agents: ids.map((id) => ({ id, identity: { name: id } })),
    })
    gateway['agents.list'] = roster(['chief', 'brief', 'field'])
    try {
      h.service.windowFocused()
      await flush()
      expect(
        h
          .of('index')
          .at(-1)
          ?.index.agents.map((agent) => agent.id),
      ).toEqual(['chief', 'brief', 'field'])

      h.bridge().status({
        kind: 'reconnecting',
        code: 1006,
        reason: 'socket closed',
        failure: null,
      })
      const afterDisconnect = h.sent('agents.list').length
      gateway['agents.list'] = roster(['chief', 'field', 'extra'])
      h.service.windowFocused()
      h.advance(AGENT_ROSTER_INTERVAL_MS)
      await flush()
      expect(h.sent('agents.list')).toHaveLength(afterDisconnect)
      expect(
        h
          .of('index')
          .at(-1)
          ?.index.agents.map((agent) => agent.id),
      ).not.toContain('extra')
    } finally {
      if (original) gateway['agents.list'] = original
    }
  })

  it('drops a bot removed outside the app on the roster interval and does not poll while disconnected', async () => {
    const h = harness()
    await h.connect()
    const original = gateway['agents.list']
    gateway['agents.list'] = () => ({
      defaultId: 'chief',
      agents: [{ id: 'chief', identity: { name: 'Chief' } }],
    })
    try {
      h.advance(AGENT_ROSTER_INTERVAL_MS)
      await flush()
      const shown = h.of('index').at(-1)?.index
      expect(shown?.agents.map((agent) => agent.id)).toEqual(['chief'])
      expect(shown?.sessions.map((session) => session.key)).not.toContain(BRIEFING)

      h.bridge().status({
        kind: 'reconnecting',
        code: 1006,
        reason: 'socket closed',
        failure: null,
      })
      const lists = h.sent('agents.list').length
      h.advance(AGENT_ROSTER_INTERVAL_MS)
      await flush()
      expect(h.sent('agents.list')).toHaveLength(lists)
    } finally {
      if (original) gateway['agents.list'] = original
    }
  })
})
