import {
  buildSubscriptionsSnapshot,
  CLAUDE_SIGN_IN_COMMAND,
  type ConnectedServerSummary,
  type ServerAccountEntry,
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

export function createFakeSubscriptions(options: { empty?: boolean } = {}): SubscriptionsApi {
  let entries: ServerAccountEntry[] = options.empty ? [] : initialEntries()
  const listeners = new Set<(snapshot: SubscriptionsSnapshot) => void>()
  const waiting = new Map<string, (result: SubscriptionActionResult) => void>()
  const keyOf = (input: SubscriptionActionInput) => `${input.serverId}/${input.accountId}`
  const signingIn = (): SubscriptionActionInput[] =>
    [...waiting.keys()].map((key) => {
      const [serverId = '', accountId = ''] = key.split('/')
      return { serverId, accountId }
    })
  const waitForBrowser = (input: SubscriptionActionInput) =>
    new Promise<SubscriptionActionResult>((resolve) => {
      waiting.set(keyOf(input), resolve)
      emit()
    })

  const current = (): SubscriptionsSnapshot =>
    buildSubscriptionsSnapshot(FAKE_SERVERS, entries, signingIn())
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
    async signIn({ serverId, accountId }) {
      const index = entries.findIndex(
        (entry) => entry.serverId === serverId && entry.account.id === accountId,
      )
      if (index < 0) return { ok: false, error: 'Account not found.' }
      const target = entries[index]
      if (!target) return { ok: false, error: 'Account not found.' }
      if (target.account.kind === 'chatgpt') return waitForBrowser({ serverId, accountId })
      if (target.account.kind === 'subscription') {
        return serverId === 'local'
          ? {
              ok: true,
              message:
                'Finish signing in to Claude Code in the terminal, then select Sign in again.',
              terminal: { location: 'local', command: CLAUDE_SIGN_IN_COMMAND },
            }
          : {
              ok: false,
              error: `Run this on ${target.deviceName}, then select Sign in again.`,
              command: CLAUDE_SIGN_IN_COMMAND,
            }
      }
      const account = { ...target.account, status: 'ok' as const, error: null }
      entries = entries.map((entry, idx) => (idx === index ? { ...entry, account } : entry))
      emit()
      return { ok: true, message: 'Signed in.' }
    },
    async cancel(input) {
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
