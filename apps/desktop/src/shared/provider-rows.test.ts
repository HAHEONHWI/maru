import { describe, expect, it } from 'vitest'
import {
  canSignInAgain,
  canSignOut,
  deviceActionInput,
  filterConnectItems,
  nextAccountId,
  planStepReady,
  providerCards,
  providerRowNames,
  rowMeter,
  signInTarget,
  CONNECT_ITEMS,
} from './provider-rows'
import {
  groupSubscriptions,
  type ServerAccountEntry,
  type SubscriptionAccount,
} from './subscriptions'

function entry(
  id: string,
  account: SubscriptionAccount,
  usage?: number | null,
): ServerAccountEntry {
  return {
    serverId: 'local',
    deviceName: 'This Mac',
    account,
    ...(usage === undefined ? {} : { usage }),
  }
}

function groupsOf(entries: ServerAccountEntry[]) {
  return groupSubscriptions(entries, [], [], 1_800_000_000_000)
}

function must<T>(value: T | undefined, label: string): T {
  if (value === undefined) throw new Error(label)
  return value
}

describe('provider row names', () => {
  it('shows only the provider name for a single account', () => {
    const groups = groupsOf([
      entry('backup', {
        kind: 'api-key',
        id: 'backup',
        label: 'Anthropic backup',
        provider: 'anthropic',
        baseUrl: null,
        status: 'unknown',
        skipUntil: null,
        error: null,
      }),
      entry('claude', {
        kind: 'subscription',
        id: 'claude',
        label: 'Claude Pro',
        engine: 'claude',
        status: 'signed-in',
        skipUntil: null,
        error: null,
      }),
    ])
    const names = providerRowNames(groups)
    const anthropic = names.find((row) => row.title === 'Anthropic')
    const claude = names.find((row) => row.title === 'Claude')
    expect(anthropic).toMatchObject({ qualifier: null, kindLine: 'API key' })
    expect(claude).toMatchObject({ qualifier: null, kindLine: 'Subscription' })
    expect(names.some((row) => row.kindLine.includes('Anthropic backup'))).toBe(false)
    expect(names.some((row) => row.kindLine.includes('Claude Pro'))).toBe(false)
  })

  it('adds the plan or email when two accounts share a provider', () => {
    const groups = groupsOf([
      entry('pro', {
        kind: 'subscription',
        id: 'pro',
        label: 'Claude Pro',
        engine: 'claude',
        status: 'signed-in',
        skipUntil: null,
        error: null,
      }),
      entry('max', {
        kind: 'subscription',
        id: 'max',
        label: 'Claude Max',
        engine: 'claude',
        status: 'signed-out',
        skipUntil: null,
        error: null,
      }),
      entry('alex', {
        kind: 'chatgpt',
        id: 'alex',
        label: 'alex@example.com',
        status: 'signed-in',
        skipUntil: null,
        error: null,
        clientId: 'oaiapp_example',
      }),
      entry('team', {
        kind: 'chatgpt',
        id: 'team',
        label: 'team@example.com',
        status: 'plan-sharing-not-granted',
        skipUntil: null,
        error: null,
        clientId: 'oaiapp_team',
      }),
    ])
    const names = providerRowNames(groups)
    const claude = names.filter((row) => row.title === 'Claude')
    const chatgpt = names.filter((row) => row.title === 'ChatGPT')
    expect(claude.map((row) => row.kindLine).sort()).toEqual([
      'Subscription · Claude Max',
      'Subscription · Claude Pro',
    ])
    expect(chatgpt.map((row) => row.qualifier).sort()).toEqual([
      'alex@example.com',
      'team@example.com',
    ])
  })
})

describe('provider row meter', () => {
  it('uses a ring for a subscription with usage and an empty ring for an API key', () => {
    const groups = groupsOf([
      entry(
        'alex',
        {
          kind: 'chatgpt',
          id: 'alex',
          label: 'alex@example.com',
          status: 'signed-in',
          skipUntil: null,
          error: null,
          clientId: 'oaiapp_example',
          usage: {
            windows: [{ id: 'primary', label: '5h', usedPercent: 42, resetsAt: null }],
            updatedAt: '2026-11-24T00:00:00.000Z',
          },
        },
        0.42,
      ),
      entry('key', {
        kind: 'api-key',
        id: 'key',
        label: 'Anthropic backup',
        provider: 'anthropic',
        baseUrl: null,
        status: 'ok',
        skipUntil: null,
        error: null,
      }),
      entry('free', {
        kind: 'subscription',
        id: 'free',
        label: 'Claude',
        engine: 'claude',
        status: 'signed-in',
        skipUntil: null,
        error: null,
      }),
    ])
    expect(rowMeter(must(groups[0], 'plan'))).toEqual({ kind: 'ring', used: 0.42, empty: false })
    expect(
      rowMeter(
        must(
          groups.find((group) => group.kind === 'api-key'),
          'key',
        ),
      ),
    ).toEqual({
      kind: 'ring',
      used: null,
      empty: true,
    })
    expect(
      rowMeter(
        must(
          groups.find((group) => group.label === 'Claude'),
          'claude',
        ),
      ),
    ).toEqual({
      kind: 'ring',
      used: null,
      empty: true,
    })
  })

  it('replaces the ring when the account needs sign-in or is signed out', () => {
    const groups = groupsOf([
      entry('out', {
        kind: 'subscription',
        id: 'out',
        label: 'Claude Max',
        engine: 'claude',
        status: 'signed-out',
        skipUntil: null,
        error: null,
      }),
      entry('share', {
        kind: 'chatgpt',
        id: 'share',
        label: 'team@example.com',
        status: 'plan-sharing-not-granted',
        skipUntil: null,
        error: 'Plan sharing was not granted',
        clientId: 'oaiapp_team',
      }),
    ])
    expect(
      rowMeter(
        must(
          groups.find((group) => group.label === 'Claude Max'),
          'signed out',
        ),
      ),
    ).toEqual({
      kind: 'status',
      text: 'Signed out',
    })
    expect(
      rowMeter(
        must(
          groups.find((group) => group.label === 'team@example.com'),
          'plan',
        ),
      ),
    ).toEqual({
      kind: 'status',
      text: 'Plan sharing was not granted',
    })
  })
})

describe('provider row actions', () => {
  it('signs in the idle device and signs out only a live subscription', () => {
    const group = must(
      groupsOf([
        entry('mac', {
          kind: 'chatgpt',
          id: 'mac',
          label: 'alex@example.com',
          status: 'signed-out',
          skipUntil: null,
          error: null,
          clientId: 'oaiapp_example',
        }),
      ])[0],
      'chatgpt',
    )
    expect(canSignInAgain(group)).toBe(true)
    expect(canSignOut(group)).toBe(false)
    expect(signInTarget(group)?.accountId).toBe('mac')
    expect(deviceActionInput(must(group.devices[0], 'device'), 'remove')).toEqual({
      serverId: 'local',
      accountId: 'mac',
      intent: 'remove',
    })
  })

  it('passes the engine only for an agent-storage subscription', () => {
    const group = must(
      groupsOf([
        entry('home-primary', {
          kind: 'subscription',
          id: 'home-primary',
          label: 'Codex',
          engine: 'codex',
          status: 'signed-in',
          skipUntil: null,
          error: null,
        }),
      ])[0],
      'codex',
    )
    expect(canSignOut(group)).toBe(true)
    expect(deviceActionInput(must(group.devices[0], 'device'))).toEqual({
      serverId: 'local',
      accountId: 'home-primary',
      engine: 'codex',
    })
  })
})

describe('connect catalog', () => {
  it('filters by name and keeps a free id', () => {
    expect(filterConnectItems(CONNECT_ITEMS, 'copilot').map((item) => item.label)).toEqual([
      'GitHub Copilot',
    ])
    expect(
      filterConnectItems(CONNECT_ITEMS, 'claude').some((item) => item.label === 'Claude'),
    ).toBe(true)
    expect(
      CONNECT_ITEMS.some((item) => item.kind === 'api-key' && item.label === 'Anthropic'),
    ).toBe(true)
    expect(nextAccountId('Anthropic', new Set(['anthropic']))).toBe('anthropic-2')
    expect(nextAccountId('ChatGPT', new Set())).toBe('chatgpt')
  })
})

describe('ChatGPT card', () => {
  it("puts ChatGPT accounts and Codex sign-ins in one card at the first one's place", () => {
    const cards = providerCards(
      groupsOf([
        entry('claude', {
          kind: 'subscription',
          id: 'claude',
          label: 'Claude Pro',
          engine: 'claude',
          status: 'signed-in',
          skipUntil: null,
          error: null,
        }),
        entry('home-primary', {
          kind: 'subscription',
          id: 'home-primary',
          label: 'Codex',
          engine: 'codex',
          status: 'signed-in',
          skipUntil: null,
          error: null,
        }),
        entry('chatgpt', {
          kind: 'chatgpt',
          id: 'chatgpt',
          label: 'ChatGPT',
          status: 'needs-sign-in',
          skipUntil: null,
          error: null,
          clientId: 'oaiapp_synthetic',
        }),
      ]),
    )
    const plans = cards.filter((card) => card.kind === 'chatgpt')
    expect(plans).toHaveLength(1)
    const plan = must(plans[0], 'plan')
    if (plan.kind !== 'chatgpt') throw new Error('not a plan card')
    expect(plan.chats.map((row) => row.menuTitle)).toEqual(['ChatGPT'])
    expect(plan.workers.map((row) => row.title)).toEqual(['Codex'])
    expect(planStepReady(plan.chats)).toBe(false)
    expect(planStepReady(plan.workers)).toBe(true)
    expect(cards.filter((card) => card.kind === 'row')).toHaveLength(1)
  })

  it('lists no Codex item in Connect and finds ChatGPT by Codex', () => {
    expect(CONNECT_ITEMS.some((item) => item.engine === 'codex')).toBe(false)
    expect(filterConnectItems(CONNECT_ITEMS, 'codex').map((item) => item.label)).toEqual([
      'ChatGPT',
    ])
  })
})
