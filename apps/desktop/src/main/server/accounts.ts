import { randomUUID } from 'node:crypto'
import {
  HTTP_PROVIDERS,
  id as protocolId,
  parse,
  url as protocolUrl,
  type Account,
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
  type SignInProgress,
  type SubscriptionActionInput,
  type SubscriptionActionResult,
  type SubscriptionCodeInput,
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
}

export const CLAUDE_SIGN_IN_MS = 15 * 60 * 1000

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
  primaryName: string | null
  connected: boolean
  syncSeq: number
  offEvent: () => void
  offStatus: () => void
}

type PendingSignIn = {
  readonly serverId: string
  readonly accountId: string
  readonly controller: AbortController
  readonly claude?: ClaudeSignIn
}

type ClaudeSignIn = {
  readonly url: string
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

export function createServerAccountsService(
  deps: ServerAccountsServiceDeps,
): ServerAccountsService {
  const platform = deps.platform ?? process.platform
  const newId = deps.newId ?? randomUUID
  const listeners = new Set<(snapshot: SubscriptionsSnapshot) => void>()
  const tracked = new Map<string, TrackedServer>()
  const pending = new Map<string, PendingSignIn>()
  const notices = new Map<string, SignInNotice>()
  const pendingKey = (serverId: string, accountId: string) => `${serverId}\u0000${accountId}`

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
    }
    return buildSubscriptionsSnapshot(
      servers,
      entries,
      [...pending.values()].map(({ serverId, accountId, claude }): SignInProgress =>
        claude ? { serverId, accountId, code: { url: claude.url } } : { serverId, accountId },
      ),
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
        if (primary && primary.name !== state.primaryName) {
          state.primaryName = primary.name
          emit()
        }
      })
      .catch(() => undefined)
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
        state.primaryName = frame.data.name
        emit()
      }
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
      state.primaryName = null
      state.accounts.clear()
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

  const setNotice = (input: SubscriptionActionInput, notice: SignInNoticeText | null) => {
    const key = pendingKey(input.serverId, input.accountId)
    const had = notices.delete(key)
    if (notice)
      notices.set(key, { serverId: input.serverId, accountId: input.accountId, ...notice })
    return had || notice !== null
  }

  const finishClaude = (entry: PendingSignIn, notice: SignInNoticeText | null) => {
    const key = pendingKey(entry.serverId, entry.accountId)
    if (pending.get(key) !== entry) return
    pending.delete(key)
    clearTimeout(entry.claude?.timer)
    setNotice(entry, notice)
    emit()
  }

  const signInClaude = async (
    state: TrackedServer,
    accountId: string,
  ): Promise<SubscriptionActionResult> => {
    const serverId = state.source.serverId
    const key = pendingKey(serverId, accountId)
    const open = pending.get(key)
    if (open) finishClaude(open, null)
    const { url } = await state.source.call('account.signIn', { id: accountId })
    const entry: PendingSignIn = {
      serverId,
      accountId,
      controller: new AbortController(),
      claude: {
        url,
        timer: setTimeout(
          () =>
            finishClaude(entry, {
              tone: 'error',
              text: 'The sign-in timed out. Select Sign in to try again.',
            }),
          deps.claudeSignInMs ?? CLAUDE_SIGN_IN_MS,
        ),
      },
    }
    pending.set(key, entry)
    emit()
    await deps.openUrl?.(url).catch((error: unknown) => {
      deps.log?.(`could not open the Claude sign-in page: ${errorText(error)}`)
    })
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
        const result = await state.source.call('account.test', { id: input.accountId })
        if (result.outcome === 'ok') return { ok: true, message: 'Account is ready.' }
        return { ok: false, error: result.error || 'Account check failed.' }
      } catch (error) {
        return { ok: false, error: errorText(error) }
      }
    },
    async signIn(input) {
      const state = requireConnected(input.serverId)
      if ('ok' in state) return state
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
      try {
        const result = await state.source.call('account.test', { id: input.accountId })
        if (result.outcome === 'ok') return { ok: true, message: 'Signed in.' }
        if (account.kind !== 'subscription') {
          return { ok: false, error: result.error || 'Sign-in check failed.' }
        }
        return await signInClaude(state, account.id)
      } catch (error) {
        return { ok: false, error: errorText(error) }
      }
    },
    async cancel(input) {
      const entry = pending.get(pendingKey(input.serverId, input.accountId))
      if (!entry) return { ok: false, error: 'No sign-in is open for this account.' }
      entry.controller.abort()
      if (entry.claude) {
        finishClaude(entry, null)
        const state = tracked.get(input.serverId)
        if (state?.source.isConnected()) {
          await state.source
            .call('account.signIn.cancel', { id: input.accountId })
            .catch(() => undefined)
        }
      }
      return { ok: true }
    },
    async submitCode(input) {
      const state = requireConnected(input.serverId)
      if ('ok' in state) return state
      const entry = pending.get(pendingKey(input.serverId, input.accountId))
      if (!entry?.claude) {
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
          finishClaude(entry, { tone: 'ok', text: 'Signed in to Claude Code.' })
          syncServer(state)
          return { ok: true, message: 'Signed in to Claude Code.' }
        }
        finishClaude(entry, {
          tone: 'error',
          text: `${result.error} Select Sign in to try again.`,
        })
        return { ok: false, error: result.error }
      } catch (error) {
        finishClaude(entry, {
          tone: 'error',
          text: `${errorText(error)} Select Sign in to try again.`,
        })
        return { ok: false, error: errorText(error) }
      }
    },
    async check(input) {
      const state = requireConnected(input.serverId)
      if ('ok' in state) return state
      try {
        const result = await state.source.call('account.test', { id: input.accountId })
        if (result.outcome !== 'ok')
          return { ok: false, error: 'Claude Code is not signed in yet.' }
      } catch (error) {
        return { ok: false, error: errorText(error) }
      }
      const entry = pending.get(pendingKey(input.serverId, input.accountId))
      if (entry?.claude) {
        finishClaude(entry, { tone: 'ok', text: 'Signed in to Claude Code.' })
        await state.source
          .call('account.signIn.cancel', { id: input.accountId })
          .catch(() => undefined)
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
        clearTimeout(entry.claude?.timer)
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
