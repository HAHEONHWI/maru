import {
  buildSubscriptionsSnapshot,
  type ConnectedServerSummary,
  type ServerAccountEntry,
  type SignInNotice,
  type SignInPhase,
  type SignInProgress,
  type SubscriptionActionInput,
  type SubscriptionActionResult,
  type SubscriptionsApi,
  type SubscriptionsSnapshot,
} from '../../shared/subscriptions'

const FAKE_SERVERS: readonly ConnectedServerSummary[] = [
  {
    serverId: 'local',
    deviceName: 'This Mac',
    url: 'ws://127.0.0.1:4777',
    connected: true,
  },
  {
    serverId: 'home',
    deviceName: 'Home server',
    url: 'wss://home.example.test',
    connected: true,
  },
]

function initialEntries(): ServerAccountEntry[] {
  return [
    {
      serverId: 'local',
      deviceName: 'This Mac',
      account: {
        kind: 'chatgpt',
        id: 'chatgpt-personal-mac',
        label: 'alex@example.com',
        status: 'signed-in',
        skipUntil: null,
        error: null,
        clientId: 'oaiapp_synthetic_mac',
      },
    },
    {
      serverId: 'home',
      deviceName: 'Home server',
      account: {
        kind: 'chatgpt',
        id: 'chatgpt-personal-home',
        label: 'alex@example.com',
        status: 'usage-limit-reached',
        skipUntil: '2026-11-19T18:00:00.000Z',
        error: 'Usage limit reached',
        clientId: 'oaiapp_synthetic_home',
      },
    },
    {
      serverId: 'local',
      deviceName: 'This Mac',
      account: {
        kind: 'subscription',
        id: 'claude-pro',
        label: 'Claude Pro',
        engine: 'claude',
        status: 'signed-in',
        skipUntil: null,
        error: null,
      },
    },
    {
      serverId: 'home',
      deviceName: 'Home server',
      account: {
        kind: 'subscription',
        id: 'claude-max',
        label: 'Claude Max',
        engine: 'claude',
        status: 'signed-out',
        skipUntil: null,
        error: null,
      },
    },
    {
      serverId: 'home',
      deviceName: 'Home server',
      account: {
        kind: 'subscription',
        id: 'home-primary',
        label: 'Codex',
        engine: 'codex',
        status: 'signed-out',
        skipUntil: null,
        error: null,
      },
    },
    {
      serverId: 'home',
      deviceName: 'Home server',
      account: {
        kind: 'chatgpt',
        id: 'chatgpt-work',
        label: 'team@example.com',
        status: 'plan-sharing-not-granted',
        skipUntil: null,
        error: null,
        clientId: 'oaiapp_synthetic_work',
      },
    },
    {
      serverId: 'home',
      deviceName: 'Home server',
      account: {
        kind: 'api-key',
        id: 'anthropic-backup',
        label: 'Anthropic backup',
        provider: 'anthropic',
        baseUrl: null,
        status: 'unknown',
        skipUntil: null,
        error: null,
      },
    },
  ]
}

export type FakeSignIn = 'code' | 'preparing' | 'device-code' | 'check-timeout' | 'codex-failed'

export function fakeSignInOf(value: string | null): FakeSignIn {
  return value === 'preparing' ||
    value === 'device-code' ||
    value === 'check-timeout' ||
    value === 'codex-failed'
    ? value
    : 'code'
}

function fakeSignInPhase(signIn: FakeSignIn, engine?: 'claude' | 'codex'): SignInPhase {
  if (signIn === 'preparing') return { phase: 'preparing' }
  if (engine === 'codex') {
    return {
      phase: 'waiting-for-browser',
      url: 'https://auth.openai.com/codex/device',
      code: 'WXYZ-2345',
    }
  }
  if (signIn === 'device-code') {
    return { phase: 'waiting-for-browser', url: 'https://example.com/device', code: 'WXYZ-2345' }
  }
  return {
    phase: 'waiting-for-code',
    url: 'https://claude.ai/oauth/authorize?code=true&client_id=synthetic',
  }
}

export function createFakeSubscriptions(
  options: { empty?: boolean; signIn?: FakeSignIn } = {},
): SubscriptionsApi {
  const fakeSignIn = options.signIn ?? 'code'
  let entries: ServerAccountEntry[] = options.empty ? [] : initialEntries()
  const listeners = new Set<(snapshot: SubscriptionsSnapshot) => void>()
  const waiting = new Map<string, (result: SubscriptionActionResult) => void>()
  const codes = new Map<string, SignInProgress>()
  const notices = new Map<string, SignInNotice>()
  const keyOf = (input: SubscriptionActionInput) =>
    `${input.serverId}/${input.engine === 'codex' ? 'codex/' : ''}${input.accountId}`
  const signingIn = (): SignInProgress[] => [
    ...[...waiting.keys()].map((key) => {
      const [serverId = '', accountId = ''] = key.split('/')
      return { serverId, accountId }
    }),
    ...codes.values(),
  ]
  const markSignedIn = (input: SubscriptionActionInput) => {
    const isCodex = input.engine === 'codex'
    entries = entries.map((entry) =>
      entry.serverId === input.serverId &&
      entry.account.id === input.accountId &&
      entry.account.kind === 'subscription' &&
      (isCodex ? entry.account.engine === 'codex' : entry.account.engine !== 'codex')
        ? { ...entry, account: { ...entry.account, status: 'signed-in', error: null } }
        : entry,
    )
    codes.delete(keyOf(input))
    notices.set(keyOf(input), {
      ...input,
      tone: 'ok',
      text: isCodex ? 'Signed in to Codex.' : 'Signed in to Claude Code.',
    })
    emit()
  }
  const waitForBrowser = (input: SubscriptionActionInput) =>
    new Promise<SubscriptionActionResult>((resolve) => {
      waiting.set(keyOf(input), resolve)
      emit()
    })

  const current = (): SubscriptionsSnapshot =>
    buildSubscriptionsSnapshot(FAKE_SERVERS, entries, signingIn(), [...notices.values()])
  const emit = () => {
    const snap = current()
    for (const listener of listeners) listener(snap)
  }

  return {
    async snapshot() {
      return current()
    },
    onChange(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    async signIn({ serverId, accountId, engine }) {
      const index = entries.findIndex(
        (entry) =>
          entry.serverId === serverId &&
          entry.account.id === accountId &&
          (engine === 'codex'
            ? entry.account.kind === 'subscription' && entry.account.engine === 'codex'
            : !(entry.account.kind === 'subscription' && entry.account.engine === 'codex')),
      )
      if (index < 0) return { ok: false, error: 'Account not found.' }
      const target = entries[index]
      if (!target) return { ok: false, error: 'Account not found.' }
      if (target.account.kind === 'chatgpt') return waitForBrowser({ serverId, accountId })
      if (target.account.kind === 'subscription') {
        const input: SubscriptionActionInput = {
          serverId,
          accountId,
          ...(target.account.engine === 'codex' ? { engine: 'codex' as const } : {}),
        }
        if (target.account.engine === 'codex' && fakeSignIn === 'codex-failed') {
          notices.set(keyOf(input), {
            ...input,
            tone: 'error',
            text: 'the sign-in timed out; start again',
            retry: 'sign-in',
          })
          emit()
          return { ok: true }
        }
        codes.set(keyOf(input), {
          ...input,
          phase: fakeSignInPhase(fakeSignIn, target.account.engine),
          startedAt: Date.now() - 12_000,
        })
        notices.delete(keyOf(input))
        emit()
        return { ok: true }
      }
      const account = { ...target.account, status: 'ok' as const, error: null }
      entries = entries.map((entry, idx) => (idx === index ? { ...entry, account } : entry))
      emit()
      return { ok: true, message: 'Signed in.' }
    },
    async submitCode(input) {
      if (!codes.has(keyOf(input))) return { ok: false, error: 'No sign-in is open.' }
      markSignedIn(input)
      return { ok: true, message: 'Code sent. Checking the sign-in…' }
    },
    async submitKey(input) {
      if (input.engine !== 'codex')
        return { ok: false, error: 'Only Codex signs in with an API key.' }
      if (!input.apiKey.trim()) return { ok: false, error: 'Enter an API key.' }
      markSignedIn(input)
      return { ok: true, message: 'Signed in to Codex.' }
    },
    async check(input) {
      if (!codes.has(keyOf(input))) return { ok: false, error: 'Claude Code is not signed in yet.' }
      markSignedIn(input)
      return { ok: true, message: 'Signed in.' }
    },
    async cancel(input) {
      if (codes.delete(keyOf(input))) {
        emit()
        return { ok: true }
      }
      const resolve = waiting.get(keyOf(input))
      if (!resolve) return { ok: false, error: 'No sign-in is open for this account.' }
      waiting.delete(keyOf(input))
      resolve({ ok: false, error: 'Sign-in cancelled.' })
      emit()
      return { ok: true }
    },
    async signOut({ serverId, accountId }) {
      const index = entries.findIndex(
        (entry) => entry.serverId === serverId && entry.account.id === accountId,
      )
      if (index < 0) return { ok: false, error: 'Account not found.' }
      const target = entries[index]
      if (!target) return { ok: false, error: 'Account not found.' }
      if (target.account.kind === 'chatgpt') {
        const account = {
          ...target.account,
          status: 'signed-out' as const,
          error: null,
          skipUntil: null,
        }
        entries = entries.map((entry, idx) => (idx === index ? { ...entry, account } : entry))
      } else {
        entries = entries.filter((_, idx) => idx !== index)
      }
      emit()
      return { ok: true, message: 'Signed out.' }
    },
    async test({ serverId, accountId }) {
      const index = entries.findIndex(
        (entry) => entry.serverId === serverId && entry.account.id === accountId,
      )
      if (index < 0) return { ok: false, error: 'Account not found.' }
      const target = entries[index]
      if (!target) return { ok: false, error: 'Account not found.' }
      if (fakeSignIn === 'check-timeout') {
        const text = "Couldn't check. The Maru Server did not answer in 15 seconds."
        notices.set(keyOf({ serverId, accountId }), {
          serverId,
          accountId,
          tone: 'error',
          text,
          retry: 'test',
        })
        emit()
        return { ok: false, error: text, onRow: true }
      }
      const account =
        target.account.kind === 'api-key'
          ? { ...target.account, status: 'ok' as const, error: null }
          : { ...target.account, status: 'signed-in' as const, error: null, skipUntil: null }
      entries = entries.map((entry, idx) => (idx === index ? { ...entry, account } : entry))
      emit()
      return { ok: true, message: 'Account is ready.' }
    },
    async add(input) {
      const server = FAKE_SERVERS.find((candidate) => candidate.serverId === input.serverId)
      if (!server) return { ok: false, error: 'Server not found.' }
      const label = input.label.trim()
      if (!label) return { ok: false, error: 'Enter a label for this account.' }
      if (input.kind === 'chatgpt')
        return waitForBrowser({ serverId: server.serverId, accountId: input.id })
      if (input.kind === 'subscription') {
        entries = [
          ...entries,
          {
            serverId: server.serverId,
            deviceName: server.deviceName,
            account: {
              kind: 'subscription',
              id: input.id,
              label,
              engine: input.engine,
              status: 'signed-in',
              skipUntil: null,
              error: null,
            },
          },
        ]
        emit()
        return { ok: true, message: 'Added subscription.' }
      }
      if (!input.apiKey.trim()) return { ok: false, error: 'Enter an API key.' }
      entries = [
        ...entries,
        {
          serverId: server.serverId,
          deviceName: server.deviceName,
          account: {
            kind: 'api-key',
            id: input.id,
            label,
            provider: input.provider,
            baseUrl: input.baseUrl?.trim() ? input.baseUrl.trim() : null,
            status: 'ok',
            skipUntil: null,
            error: null,
          },
        },
      ]
      emit()
      return { ok: true, message: 'Saved API key.' }
    },
  }
}
