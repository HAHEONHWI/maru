import { randomUUID } from 'node:crypto'
import {
  HTTP_PROVIDERS,
  id as protocolId,
  parse,
  url as protocolUrl,
  type Account,
  type Agent,
  type EventFrame,
  type MethodName,
  type Params,
  type Result,
} from '@chaeyn/maru-protocol'
import type { ChatGptCredential } from '@chaeyn/maru-sign-in'
import { isLoopbackUrl } from '../../shared/connection'
import {
  buildSubscriptionsSnapshot,
  isClaudeSignInCode,
  type AddSubscriptionInput,
  type ConnectedServerSummary,
  type ServerAccountEntry,
  type SignInNotice,
  type SignInNoticeText,
  type SignInPhase,
  type SignInProgress,
  type SubscriptionActionInput,
  type SubscriptionActionResult,
  type SubscriptionCodeInput,
  type SubscriptionKeyInput,
  type SubscriptionsSnapshot,
} from '../../shared/subscriptions'
import type { MaruServerService } from './service'

export type ServerAccountSource = {
  readonly serverId: string
  readonly url: () => string | null
  readonly deviceName?: () => string | null
  readonly isConnected: () => boolean
  readonly call: <M extends MethodName>(
    method: M,
    params: Params<M>,
    answered?: (result: Result<M>) => void,
  ) => Promise<Result<M>>
  readonly onEvent: (listener: (frame: EventFrame) => void) => () => void
  readonly onStatusChange: (listener: () => void) => () => void
}

export type ServerAccountsService = {
  snapshot(): SubscriptionsSnapshot
  onChange(listener: (snapshot: SubscriptionsSnapshot) => void): () => void
  signIn(input: SubscriptionActionInput): Promise<SubscriptionActionResult>
  signOut(input: SubscriptionActionInput): Promise<SubscriptionActionResult>
  test(input: SubscriptionActionInput): Promise<SubscriptionActionResult>
  add(input: AddSubscriptionInput): Promise<SubscriptionActionResult>
  cancel(input: SubscriptionActionInput): Promise<SubscriptionActionResult>
  submitCode(input: SubscriptionCodeInput): Promise<SubscriptionActionResult>
  submitKey(input: SubscriptionKeyInput): Promise<SubscriptionActionResult>
  check(input: SubscriptionActionInput): Promise<SubscriptionActionResult>
  stop(): void
}

export type ChatGptSignIn = (input: {
  clientId?: string
  signal: AbortSignal
}) => Promise<ChatGptCredential>

export type ServerAccountsServiceDeps = {
  sources: readonly ServerAccountSource[]
  platform?: string
  newId?: () => string
  log?: (message: string) => void
  chatgptSignIn?: ChatGptSignIn
  openUrl?: (url: string) => Promise<void>
  claudeSignInMs?: number
  accountTestMs?: number
  codexWaitMs?: number
  codexKeyMs?: number
  now?: () => number
}

export const CLAUDE_SIGN_IN_MS = 15 * 60 * 1000
export const ACCOUNT_TEST_MS = 15 * 1000
export const CODEX_WAIT_MS = 35 * 1000
export const CODEX_KEY_MS = 35 * 1000

export function signInPhaseOf(result: Result<'account.signIn'>): SignInPhase {
  return result.userCode === undefined
    ? { phase: 'waiting-for-code', url: result.url }
    : { phase: 'waiting-for-browser', url: result.url, code: result.userCode }
}

export function deriveServerDeviceName(url: string | null, platform: string): string {
  if (!url) return platform === 'darwin' ? 'This Mac' : 'This computer'
  if (isLoopbackUrl(url)) return platform === 'darwin' ? 'This Mac' : 'This computer'
  try {
    const parsed = new URL(url)
    return parsed.hostname || url
  } catch {
    return url
  }
}

export function maruServerAccountSource(
  service: Pick<MaruServerService, 'view' | 'call' | 'onEvent' | 'onView'>,
  serverId = 'primary',
): ServerAccountSource {
  return {
    serverId,
    url: () => service.view().url,
    isConnected: () => service.view().status.kind === 'connected',
    call: (method, params, answered) => service.call(method, params, answered),
    onEvent: (listener) => service.onEvent(listener),
    onStatusChange: (listener) => service.onView(() => listener()),
  }
}

type TrackedServer = {
  source: ServerAccountSource
  accounts: Map<string, Account>
  agents: Agent[]
  primaryId: string | null
  primaryName: string | null
  connected: boolean
  syncSeq: number
  offEvent: () => void
  offStatus: () => void
}

type PendingSignIn = {
  readonly serverId: string
  readonly accountId: string
  readonly engine?: 'claude' | 'codex'
  readonly controller: AbortController
  readonly server?: ServerSignIn
}

type ServerSignIn = {
  phase: SignInPhase
  readonly startedAt: number
  readonly timer: ReturnType<typeof setTimeout>
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function codeOf(error: unknown): unknown {
  return typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined
}

function chatgptErrorText(error: unknown, cancelled: boolean): string {
  if (cancelled) return 'Sign-in cancelled.'
  const name = error instanceof Error ? error.name : ''
  const code = codeOf(error)
  if (name === 'ChatGptSignInError' && code === 'scope') {
    return 'Plan sharing was not granted. Sign in again and allow Maru to use your plan, or add an API key.'
  }
  if (name === 'ChatGptSignInError' && code === 'access_denied') {
    return 'The sign-in was declined in the browser.'
  }
  if (name === 'OAuthError' && code === 'timeout') {
    return 'The sign-in timed out. Select Sign in to try again.'
  }
  return `ChatGPT sign-in failed: ${errorText(error)}`
}

function withinTimeout<T>(
  promise: Promise<T>,
  ms: number,
  signal?: AbortSignal,
): Promise<T | null> {
  if (signal?.aborted) return Promise.resolve(null)
  return new Promise((resolve, reject) => {
    let settled = false
    const done = (fn: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      fn()
    }
    const onAbort = () => done(() => resolve(null))
    const timer = setTimeout(() => done(() => resolve(null)), ms)
    signal?.addEventListener('abort', onAbort, { once: true })
    void promise.then(
      (value) => done(() => resolve(value)),
      (error: unknown) =>
        done(() => reject(error instanceof Error ? error : new Error(String(error)))),
    )
  })
}

export function createServerAccountsService(
  deps: ServerAccountsServiceDeps,
): ServerAccountsService {
  const platform = deps.platform ?? process.platform
  const now = deps.now ?? (() => Date.now())
  const accountTestMs = deps.accountTestMs ?? ACCOUNT_TEST_MS
  const codexWaitMs = deps.codexWaitMs ?? CODEX_WAIT_MS
  const codexKeyMs = deps.codexKeyMs ?? CODEX_KEY_MS
  const couldNotCheck = `Couldn't check. The Maru Server did not answer in ${String(Math.round(accountTestMs / 1000))} seconds.`
  const newId = deps.newId ?? randomUUID
  const listeners = new Set<(snapshot: SubscriptionsSnapshot) => void>()
  const tracked = new Map<string, TrackedServer>()
  const pending = new Map<string, PendingSignIn>()
  const notices = new Map<string, SignInNotice>()
  const pendingKey = (serverId: string, accountId: string, engine?: 'claude' | 'codex') =>
    engine === 'codex'
      ? `${serverId}\u0000codex\u0000${accountId}`
      : `${serverId}\u0000${accountId}`

  const codexAgentOf = (state: TrackedServer): Agent | null => {
    if (state.primaryId === null) return null
    return (
      state.agents.find((agent) => agent.device === state.primaryId && agent.name === 'codex') ??
      null
    )
  }

  const deviceNameFor = (state: TrackedServer): string =>
    state.primaryName ??
    state.source.deviceName?.() ??
    deriveServerDeviceName(state.source.url(), platform)

  const buildSnapshot = (): SubscriptionsSnapshot => {
    const servers: ConnectedServerSummary[] = []
    const entries: ServerAccountEntry[] = []
    for (const state of tracked.values()) {
      const url = state.source.url()
      if (!url) continue
      const deviceName = deviceNameFor(state)
      servers.push({
        serverId: state.source.serverId,
        deviceName,
        url,
        connected: state.source.isConnected(),
      })
      for (const account of state.accounts.values()) {
        entries.push({
          serverId: state.source.serverId,
          deviceName,
          account,
        })
      }
      const codex = codexAgentOf(state)
      if (state.primaryId !== null && codex !== null) {
        entries.push({
          serverId: state.source.serverId,
          deviceName,
          account: {
            kind: 'subscription',
            id: state.primaryId,
            label: 'Codex',
            engine: 'codex',
            status: codex.signedIn === true ? 'signed-in' : 'signed-out',
            skipUntil: null,
            error: null,
          },
        })
      }
    }
    return buildSubscriptionsSnapshot(
      servers,
      entries,
      [...pending.values()].map(({ serverId, accountId, engine, server }): SignInProgress => {
        const base: SubscriptionActionInput = {
          serverId,
          accountId,
          ...(engine === 'codex' ? { engine: 'codex' as const } : {}),
        }
        return server ? { ...base, phase: server.phase, startedAt: server.startedAt } : base
      }),
      [...notices.values()],
    )
  }

  let current = buildSnapshot()

  const emit = () => {
    current = buildSnapshot()
    for (const listener of listeners) listener(current)
  }

  const syncServer = (state: TrackedServer) => {
    if (!state.source.isConnected()) return
    state.syncSeq += 1
    const seq = state.syncSeq
    void state.source
      .call('account.list', {})
      .then((result) => {
        if (state.syncSeq !== seq || !state.source.isConnected()) return
        state.accounts.clear()
        for (const account of result.accounts) state.accounts.set(account.id, account)
        emit()
      })
      .catch((error: unknown) => {
        deps.log?.(`account.list failed for ${state.source.serverId}: ${errorText(error)}`)
      })
    void state.source
      .call('device.list', {})
      .then((result) => {
        if (state.syncSeq !== seq || !state.source.isConnected()) return
        const primary = result.devices.find(
          (device) => device.kind === 'primary' && !device.revoked,
        )
        if (primary && (primary.id !== state.primaryId || primary.name !== state.primaryName)) {
          state.primaryId = primary.id
          state.primaryName = primary.name
          emit()
        }
      })
      .catch(() => undefined)
    void state.source
      .call('agent.list', {})
      .then((result) => {
        if (state.syncSeq !== seq || !state.source.isConnected()) return
        state.agents = [...result.agents]
        emit()
      })
      .catch(() => undefined)
  }

  const setNotice = (input: SubscriptionActionInput, notice: SignInNoticeText | null) => {
    const key = pendingKey(input.serverId, input.accountId, input.engine)
    const had = notices.delete(key)
    if (notice) {
      notices.set(key, {
        serverId: input.serverId,
        accountId: input.accountId,
        ...(input.engine === 'codex' ? { engine: 'codex' as const } : {}),
        ...notice,
      })
    }
    return had || notice !== null
  }

  const finishServerSignIn = (entry: PendingSignIn, notice: SignInNoticeText | null) => {
    const key = pendingKey(entry.serverId, entry.accountId, entry.engine)
    if (pending.get(key) !== entry) return false
    pending.delete(key)
    clearTimeout(entry.server?.timer)
    setNotice(entry, notice)
    emit()
    return true
  }

  const handleEvent = (state: TrackedServer, frame: EventFrame) => {
    if (frame.event === 'account') {
      if (frame.data.change === 'upsert') {
        state.accounts.set(frame.data.account.id, frame.data.account)
      } else {
        state.accounts.delete(frame.data.id)
      }
      emit()
      return
    }
    if (frame.event === 'device') {
      if (frame.data.kind === 'primary' && !frame.data.revoked) {
        state.primaryId = frame.data.id
        state.primaryName = frame.data.name
        emit()
      }
      return
    }
    if (frame.event === 'agent') {
      state.agents = [...frame.data.agents]
      if (state.primaryId !== null && codexAgentOf(state)?.signedIn === true) {
        const open = pending.get(pendingKey(state.source.serverId, state.primaryId, 'codex'))
        if (open?.server) {
          open.controller.abort()
          if (finishServerSignIn(open, { tone: 'ok', text: 'Signed in to Codex.' })) return
        }
      }
      emit()
      return
    }
    if (frame.event === 'reset') {
      syncServer(state)
    }
  }

  const handleStatusChange = (state: TrackedServer) => {
    const connected = state.source.isConnected()
    const url = state.source.url()
    if (!url) {
      state.connected = false
      state.primaryId = null
      state.primaryName = null
      state.accounts.clear()
      state.agents = []
      emit()
      return
    }
    if (connected && !state.connected) {
      state.connected = true
      emit()
      syncServer(state)
      return
    }
    if (!connected && state.connected) {
      state.connected = false
      emit()
    }
  }

  for (const source of deps.sources) {
    const state: TrackedServer = {
      source,
      accounts: new Map(),
      agents: [],
      primaryId: null,
      primaryName: null,
      connected: source.isConnected(),
      syncSeq: 0,
      offEvent: () => undefined,
      offStatus: () => undefined,
    }
    state.offEvent = source.onEvent((frame) => handleEvent(state, frame))
    state.offStatus = source.onStatusChange(() => handleStatusChange(state))
    tracked.set(source.serverId, state)
  }

  current = buildSnapshot()
  for (const state of tracked.values()) {
    if (state.connected) syncServer(state)
  }

  const requireConnected = (serverId: string): TrackedServer | SubscriptionActionResult => {
    const state = tracked.get(serverId)
    if (!state) return { ok: false, error: 'That Maru Server is not configured.' }
    if (!state.source.isConnected())
      return { ok: false, error: 'That Maru Server is not connected.' }
    return state
  }

  const cancelOnServer = (state: TrackedServer, id: string, engine?: 'claude' | 'codex') =>
    state.source.isConnected()
      ? state.source
          .call('account.signIn.cancel', engine === 'codex' ? { id, engine } : { id })
          .then(
            () => undefined,
            () => undefined,
          )
      : Promise.resolve()

  const testWithin = (
    state: TrackedServer,
    accountId: string,
  ): Promise<Result<'account.test'> | null> =>
    withinTimeout(state.source.call('account.test', { id: accountId }), accountTestMs)

  const checkTimedOut = (input: SubscriptionActionInput): SubscriptionActionResult => {
    if (pending.has(pendingKey(input.serverId, input.accountId, input.engine))) {
      return { ok: false, error: couldNotCheck }
    }
    setNotice(input, { tone: 'error', text: couldNotCheck, retry: 'test' })
    emit()
    return { ok: false, error: couldNotCheck, onRow: true }
  }

  const advanceSignIn = (state: TrackedServer, entry: PendingSignIn, phase: SignInPhase) => {
    const key = pendingKey(entry.serverId, entry.accountId, entry.engine)
    if (!entry.server || pending.get(key) !== entry) return
    if (phase.phase === 'done') {
      entry.controller.abort()
      const text = entry.engine === 'codex' ? 'Signed in to Codex.' : 'Signed in to Claude Code.'
      finishServerSignIn(entry, { tone: 'ok', text })
      syncServer(state)
      return
    }
    if (phase.phase === 'failed') {
      entry.controller.abort()
      finishServerSignIn(entry, { tone: 'error', text: phase.reason, retry: 'sign-in' })
      return
    }
    entry.server.phase = phase
    emit()
  }

  const waitForCodex = async (state: TrackedServer, entry: PendingSignIn, deviceId: string) => {
    const key = pendingKey(entry.serverId, entry.accountId, 'codex')
    const live = () => !entry.controller.signal.aborted && pending.get(key) === entry
    while (live()) {
      try {
        const result = await withinTimeout(
          state.source.call('account.signIn.wait', { id: deviceId, engine: 'codex' }),
          codexWaitMs,
          entry.controller.signal,
        )
        if (!live()) return
        if (result === null) {
          advanceSignIn(state, entry, {
            phase: 'failed',
            reason: 'The Maru Server did not answer in time.',
          })
          void cancelOnServer(state, deviceId, 'codex')
          return
        }
        if (result.outcome === 'pending') continue
        if (result.outcome === 'ok') {
          advanceSignIn(state, entry, { phase: 'done' })
          return
        }
        advanceSignIn(state, entry, { phase: 'failed', reason: result.error })
        return
      } catch (error: unknown) {
        if (!live()) return
        advanceSignIn(state, entry, { phase: 'failed', reason: errorText(error) })
        return
      }
    }
  }

  const signInOnServer = (
    state: TrackedServer,
    accountId: string,
    engine?: 'claude' | 'codex',
  ): SubscriptionActionResult => {
    const isCodex = engine === 'codex'
    const serverId = state.source.serverId
    const key = pendingKey(serverId, accountId, engine)
    const open = pending.get(key)
    if (open) {
      open.controller.abort()
      finishServerSignIn(open, null)
    }
    const entry: PendingSignIn = {
      serverId,
      accountId,
      ...(isCodex ? { engine: 'codex' as const } : {}),
      controller: new AbortController(),
      server: {
        phase: { phase: 'preparing' },
        startedAt: now(),
        timer: setTimeout(() => {
          entry.controller.abort()
          if (
            finishServerSignIn(entry, {
              tone: 'error',
              text: 'The sign-in timed out.',
              retry: 'sign-in',
            })
          ) {
            void cancelOnServer(state, accountId, engine)
          }
        }, deps.claudeSignInMs ?? CLAUDE_SIGN_IN_MS),
      },
    }
    pending.set(key, entry)
    emit()
    const live = () => !entry.controller.signal.aborted && pending.get(key) === entry
    void state.source
      .call('account.signIn', isCodex ? { id: accountId, engine: 'codex' } : { id: accountId })
      .then(
        (result) => {
          if (!live()) {
            void cancelOnServer(state, accountId, engine)
            return
          }
          const phase = signInPhaseOf(result)
          if (isCodex && phase.phase !== 'waiting-for-browser') {
            advanceSignIn(state, entry, {
              phase: 'failed',
              reason: 'Codex did not return a sign-in code.',
            })
            void cancelOnServer(state, accountId, 'codex')
            return
          }
          advanceSignIn(state, entry, phase)
          void deps.openUrl?.(result.url).catch((error: unknown) => {
            deps.log?.(`could not open the sign-in page: ${errorText(error)}`)
          })
          if (isCodex) void waitForCodex(state, entry, accountId)
        },
        (error: unknown) => {
          if (!live()) return
          advanceSignIn(state, entry, { phase: 'failed', reason: errorText(error) })
        },
      )
    if (!isCodex) {
      void testWithin(state, accountId).then(
        (result) => {
          if (result?.outcome !== 'ok' || !live()) return
          advanceSignIn(state, entry, { phase: 'done' })
          void cancelOnServer(state, accountId)
        },
        () => undefined,
      )
    }
    return { ok: true }
  }

  const signInChatGpt = async (
    state: TrackedServer,
    input: { accountId: string; label: string; clientId?: string },
  ): Promise<SubscriptionActionResult> => {
    if (!deps.chatgptSignIn) {
      return { ok: false, error: 'ChatGPT sign-in is not available in this build.' }
    }
    const serverId = state.source.serverId
    const key = pendingKey(serverId, input.accountId)
    if (pending.has(key)) return { ok: false, error: 'A sign-in is already open for this account.' }
    const controller = new AbortController()
    pending.set(key, { serverId, accountId: input.accountId, controller })
    emit()
    try {
      const credential = await deps.chatgptSignIn({
        ...(input.clientId === undefined ? {} : { clientId: input.clientId }),
        signal: controller.signal,
      })
      const added = await state.source.call('account.add', {
        kind: 'chatgpt',
        id: input.accountId,
        label: input.label,
        clientId: credential.clientId,
        accessToken: credential.accessToken,
        refreshToken: credential.refreshToken,
        expiresAt: credential.expiresAt,
        scopes: [...credential.scopes],
        idToken: credential.idToken,
      })
      state.accounts.set(added.id, added)
      return { ok: true, message: 'Signed in. Your plan is shared with Maru Server.' }
    } catch (error) {
      deps.log?.(`ChatGPT sign-in failed for ${serverId}: ${String(codeOf(error) ?? 'error')}`)
      return { ok: false, error: chatgptErrorText(error, controller.signal.aborted) }
    } finally {
      pending.delete(key)
      emit()
    }
  }

  return {
    snapshot: () => current,
    onChange(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    async signOut(input) {
      const state = requireConnected(input.serverId)
      if ('ok' in state) return state
      if (setNotice(input, null)) emit()
      try {
        const apiKey = state.accounts.get(input.accountId)?.kind === 'api-key'
        await state.source.call('account.remove', { id: input.accountId, key: newId() })
        return { ok: true, message: apiKey ? 'Removed.' : 'Signed out.' }
      } catch (error) {
        return { ok: false, error: errorText(error) }
      }
    },
    async test(input) {
      const state = requireConnected(input.serverId)
      if ('ok' in state) return state
      if (setNotice(input, null)) emit()
      try {
        const result = await testWithin(state, input.accountId)
        if (!result) return checkTimedOut(input)
        if (result.outcome === 'ok') return { ok: true, message: 'Account is ready.' }
        return { ok: false, error: result.error || 'Account check failed.' }
      } catch (error) {
        return { ok: false, error: errorText(error) }
      }
    },
    async signIn(input) {
      const state = requireConnected(input.serverId)
      if ('ok' in state) return state
      if (input.engine === 'codex') {
        if (state.primaryId === null) {
          return { ok: false, error: 'Primary device not found on that server.' }
        }
        const noticeInput: SubscriptionActionInput = {
          serverId: input.serverId,
          accountId: state.primaryId,
          engine: 'codex',
        }
        if (setNotice(noticeInput, null)) emit()
        return signInOnServer(state, state.primaryId, 'codex')
      }
      const account = state.accounts.get(input.accountId)
      if (!account) return { ok: false, error: 'Account not found on that server.' }
      if (setNotice(input, null)) emit()
      if (account.kind === 'chatgpt') {
        return signInChatGpt(state, {
          accountId: account.id,
          label: account.label,
          clientId: account.clientId,
        })
      }
      if (account.kind === 'subscription') return signInOnServer(state, account.id)
      try {
        const result = await testWithin(state, input.accountId)
        if (!result) return checkTimedOut(input)
        if (result.outcome === 'ok') return { ok: true, message: 'Signed in.' }
        return { ok: false, error: result.error || 'Sign-in check failed.' }
      } catch (error) {
        return { ok: false, error: errorText(error) }
      }
    },
    async cancel(input) {
      const entry = pending.get(pendingKey(input.serverId, input.accountId, input.engine))
      if (!entry) return { ok: false, error: 'No sign-in is open for this account.' }
      entry.controller.abort()
      if (entry.server) {
        finishServerSignIn(entry, null)
        const state = tracked.get(input.serverId)
        if (state) await cancelOnServer(state, entry.accountId, entry.engine)
      }
      return { ok: true }
    },
    async submitCode(input) {
      const state = requireConnected(input.serverId)
      if ('ok' in state) return state
      const entry = pending.get(pendingKey(input.serverId, input.accountId, input.engine))
      if (entry?.server?.phase.phase !== 'waiting-for-code') {
        return { ok: false, error: 'No Claude Code sign-in is open. Select Sign in to start one.' }
      }
      const code = input.code.trim()
      if (!isClaudeSignInCode(code)) {
        return {
          ok: false,
          error: 'That does not look like a sign-in code. Copy the whole code from the browser.',
        }
      }
      try {
        const result = await state.source.call('account.signIn.code', {
          id: input.accountId,
          code,
        })
        if (result.outcome === 'ok') {
          finishServerSignIn(entry, { tone: 'ok', text: 'Signed in to Claude Code.' })
          syncServer(state)
          return { ok: true, message: 'Signed in to Claude Code.' }
        }
        finishServerSignIn(entry, {
          tone: 'error',
          text: `${result.error} Select Sign in to try again.`,
        })
        return { ok: false, error: result.error }
      } catch (error) {
        finishServerSignIn(entry, {
          tone: 'error',
          text: `${errorText(error)} Select Sign in to try again.`,
        })
        return { ok: false, error: errorText(error) }
      }
    },
    async submitKey(input) {
      const state = requireConnected(input.serverId)
      if ('ok' in state) return state
      if (input.engine !== 'codex') {
        return { ok: false, error: 'Only Codex signs in with an API key.' }
      }
      const deviceId = state.primaryId
      if (deviceId === null) {
        return { ok: false, error: 'Primary device not found on that server.' }
      }
      const apiKey = input.apiKey.trim()
      if (apiKey.length === 0) return { ok: false, error: 'Enter an API key.' }
      if (apiKey.length > 4096) return { ok: false, error: 'That API key is too long.' }
      const scrub = (text: string) => text.split(apiKey).join('[redacted]')
      const noticeInput: SubscriptionActionInput = {
        serverId: input.serverId,
        accountId: deviceId,
        engine: 'codex',
      }
      if (setNotice(noticeInput, null)) emit()
      const open = pending.get(pendingKey(input.serverId, deviceId, 'codex'))
      if (open) {
        open.controller.abort()
        finishServerSignIn(open, null)
      }
      try {
        const result = await withinTimeout(
          state.source.call('account.signIn.key', {
            id: deviceId,
            engine: 'codex',
            apiKey,
          }),
          codexKeyMs,
        )
        if (!result) return { ok: false, error: 'Codex did not answer in time.' }
        if (result.outcome === 'ok') {
          setNotice(noticeInput, { tone: 'ok', text: 'Signed in to Codex.' })
          emit()
          syncServer(state)
          return { ok: true, message: 'Signed in to Codex.' }
        }
        return { ok: false, error: scrub(result.error) }
      } catch (error) {
        return { ok: false, error: scrub(errorText(error)) }
      }
    },
    async check(input) {
      const state = requireConnected(input.serverId)
      if ('ok' in state) return state
      if (input.engine === 'codex') {
        const deviceId = state.primaryId
        if (deviceId === null) {
          return { ok: false, error: 'Primary device not found on that server.' }
        }
        try {
          const result = await withinTimeout(
            state.source.call('agent.list', { device: deviceId, refresh: true }),
            accountTestMs,
          )
          if (!result) {
            return checkTimedOut({
              serverId: input.serverId,
              accountId: deviceId,
              engine: 'codex',
            })
          }
          const codex = result.agents.find(
            (agent) => agent.device === deviceId && agent.name === 'codex',
          )
          if (codex?.signedIn !== true) {
            return { ok: false, error: 'Codex is not signed in yet.' }
          }
        } catch (error) {
          return { ok: false, error: errorText(error) }
        }
        const entry = pending.get(pendingKey(input.serverId, deviceId, 'codex'))
        if (entry?.server) {
          entry.controller.abort()
          if (finishServerSignIn(entry, { tone: 'ok', text: 'Signed in to Codex.' })) {
            await cancelOnServer(state, deviceId, 'codex')
          }
        }
        syncServer(state)
        return { ok: true, message: 'Signed in.' }
      }
      try {
        const result = await testWithin(state, input.accountId)
        if (!result) return checkTimedOut(input)
        if (result.outcome !== 'ok')
          return { ok: false, error: 'Claude Code is not signed in yet.' }
      } catch (error) {
        return { ok: false, error: errorText(error) }
      }
      const entry = pending.get(pendingKey(input.serverId, input.accountId))
      if (
        entry?.server &&
        finishServerSignIn(entry, { tone: 'ok', text: 'Signed in to Claude Code.' })
      ) {
        await cancelOnServer(state, input.accountId)
      }
      syncServer(state)
      return { ok: true, message: 'Signed in.' }
    },
    async add(input) {
      const state = requireConnected(input.serverId)
      if ('ok' in state) return state
      if (!parse(protocolId, input.id).ok) {
        return { ok: false, error: 'Account id may use only letters, digits, and . _ : -.' }
      }
      const label = input.label.trim()
      if (label.length === 0) return { ok: false, error: 'Enter a label for this account.' }
      if (input.kind === 'chatgpt') {
        const existing = state.accounts.get(input.id)
        if (existing && existing.kind !== 'chatgpt') {
          return { ok: false, error: 'That account id is already used.' }
        }
        return signInChatGpt(state, {
          accountId: input.id,
          label,
          ...(existing?.kind === 'chatgpt' ? { clientId: existing.clientId } : {}),
        })
      }
      try {
        if (input.kind === 'subscription') {
          const added = await state.source.call('account.add', {
            kind: 'subscription',
            id: input.id,
            label,
            engine: input.engine,
          })
          state.accounts.set(added.id, added)
          emit()
          return { ok: true, message: 'Added subscription.' }
        }
        if (!HTTP_PROVIDERS.includes(input.provider)) {
          return { ok: false, error: 'Choose a supported provider.' }
        }
        const apiKey = input.apiKey.trim()
        if (apiKey.length === 0) return { ok: false, error: 'Enter an API key.' }
        const baseUrl = input.baseUrl?.trim() ? input.baseUrl.trim() : undefined
        if (baseUrl !== undefined && !parse(protocolUrl, baseUrl).ok) {
          return { ok: false, error: 'Base URL must start with http:// or https://.' }
        }
        const added = await state.source.call('account.add', {
          kind: 'api-key',
          id: input.id,
          label,
          provider: input.provider,
          apiKey,
          ...(baseUrl !== undefined ? { baseUrl } : {}),
        })
        state.accounts.set(added.id, added)
        emit()
        return { ok: true, message: 'Saved API key.' }
      } catch (error) {
        return { ok: false, error: errorText(error) }
      }
    },
    stop() {
      for (const entry of pending.values()) {
        entry.controller.abort()
        clearTimeout(entry.server?.timer)
      }
      for (const state of tracked.values()) {
        state.offEvent()
        state.offStatus()
      }
      tracked.clear()
      listeners.clear()
    },
  }
}
