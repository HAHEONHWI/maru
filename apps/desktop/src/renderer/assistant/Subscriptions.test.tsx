// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { Account } from '@chaeyn/maru-protocol'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AssistantApi, AssistantIndex } from '../../shared/assistant'
import {
  buildSubscriptionsSnapshot,
  type ConnectedServerSummary,
  type ServerAccountEntry,
  type SubscriptionsApi,
  type SubscriptionsSnapshot,
} from '../../shared/subscriptions'
import { AssistantContext } from './context'
import { SIDEBAR_WIDTH } from './panelWidths'
import { Sidebar } from './Sidebar'
import { createAssistantStore } from './store'
import { SubscriptionsSettings } from './SubscriptionsSettings'
import { UiProvider } from './ui'

const panelCss = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), 'panel.css'), 'utf8')

const SERVERS: readonly ConnectedServerSummary[] = [
  { serverId: 'mac', deviceName: 'This Mac', url: 'ws://127.0.0.1:4777', connected: true },
  { serverId: 'gpu', deviceName: 'GPU server', url: 'wss://gpu.example.test', connected: true },
]

const baseIndex: AssistantIndex = {
  connection: {
    kind: 'connected',
    serverVersion: 'test',
    scopes: ['operator.read', 'operator.write'],
    methods: ['chat.send'],
  },
  agents: [
    {
      id: 'chief',
      name: 'Chief',
      emoji: null,
      title: null,
      isDefault: true,
      status: 'idle',
      unread: 0,
      activity: null,
    },
  ],
  sessions: [
    {
      key: 'agent:chief:main',
      agentId: 'chief',
      title: 'Main',
      preview: 'Ready',
      updatedAt: 1,
      unread: false,
      unreadCount: 0,
      readThrough: null,
      running: false,
      briefing: false,
    },
  ],
  routines: [],
}

function stubAssistantApi(): AssistantApi {
  return {
    snapshot: vi.fn(async () => ({ index: baseIndex, runs: [], subagents: [] })),
    openSession: vi.fn(async () => []),
    readSession: vi.fn(async () => []),
    send: vi.fn(async () => ({ ok: true as const, runId: 'r1' })),
    abort: vi.fn(async () => undefined),
    controls: vi.fn(() => new Promise<never>(() => undefined)),
    patchSession: vi.fn(async () => ({ ok: false as const, error: 'unused' })),
    react: vi.fn(async () => ({ ok: true as const, reactions: [] })),
    listReactions: vi.fn(async () => ({})),
    setRoutineEnabled: vi.fn(async () => ({ ok: true as const })),
    updateRoutineSchedule: vi.fn(async () => ({ ok: true as const })),
    runRoutine: vi.fn(async () => ({ ok: true as const })),
    openRoutineSession: vi.fn(async () => ({ ok: false as const, error: 'none' })),
    deleteAgent: vi.fn(async () => ({ ok: true as const })),
    createGroupSession: vi.fn(async (input) => ({
      ok: true as const,
      sessionKey: input.sessionKey,
    })),
    deleteGroupSession: vi.fn(async () => ({ ok: true as const })),
    setSessionLabel: vi.fn(async () => ({ ok: true as const })),
    agentToAgentPolicy: vi.fn(async () => ({
      ok: true as const,
      policy: { enabled: true, allow: null, canPatch: true },
    })),
    enableAgentToAgent: vi.fn(async () => ({ ok: true as const })),
    requestScopeUpgrade: vi.fn(async () => undefined),
    subscribe: vi.fn(() => () => undefined),
  }
}

function createHarnessApi(initial: ServerAccountEntry[]) {
  let entries = [...initial]
  const listeners = new Set<(snapshot: SubscriptionsSnapshot) => void>()
  const snapshot = () => buildSubscriptionsSnapshot(SERVERS, entries)
  const emit = () => {
    const next = snapshot()
    for (const listener of listeners) listener(next)
  }

  const signIn = vi.fn(async () => ({ ok: true as const, message: 'Signed in.' }))
  const signOut = vi.fn(async () => ({ ok: true as const, message: 'Signed out.' }))
  const test = vi.fn(async () => ({ ok: true as const, message: 'OK.' }))
  const add = vi.fn(async () => ({ ok: true as const, message: 'Added.' }))

  const api: SubscriptionsApi = {
    snapshot: vi.fn(async () => snapshot()),
    onChange(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    signIn,
    signOut,
    test,
    add,
  }

  return {
    api,
    signIn,
    signOut,
    test,
    add,
    pushAccount(serverId: string, deviceName: string, account: Account) {
      const idx = entries.findIndex(
        (entry) => entry.serverId === serverId && entry.account.id === account.id,
      )
      const nextEntry: ServerAccountEntry = { serverId, deviceName, account }
      if (idx >= 0) entries = entries.map((entry, i) => (i === idx ? nextEntry : entry))
      else entries = [...entries, nextEntry]
      emit()
    },
  }
}

async function mountWithSubscriptions(api: SubscriptionsApi, ui: React.ReactElement) {
  const store = createAssistantStore(stubAssistantApi())
  store.start()
  await vi.waitFor(() => expect(store.getState().view?.session?.key).toBe('agent:chief:main'))
  return render(
    <AssistantContext.Provider
      value={{
        store,
        platform: 'linux',
        versions: null,
        hasApprovals: false,
        connection: null,
        memory: null,
        workers: null,
        modelAccounts: null,
        subscriptions: api,
        workspaceLayout: null,
      }}
    >
      <UiProvider container={document.body}>{ui}</UiProvider>
    </AssistantContext.Provider>,
  )
}

describe('Subscriptions UI', () => {
  afterEach(() => {
    cleanup()
  })

  it('shows one entry with two devices when two servers report the same account, and two entries for different accounts', async () => {
    const harness = createHarnessApi([
      {
        serverId: 'mac',
        deviceName: 'This Mac',
        account: {
          kind: 'chatgpt',
          id: 'plan-mac',
          label: 'alex@example.com',
          status: 'signed-in',
          skipUntil: null,
          error: null,
          clientId: 'oaiapp_mac',
        },
      },
      {
        serverId: 'gpu',
        deviceName: 'GPU server',
        account: {
          kind: 'chatgpt',
          id: 'plan-gpu',
          label: 'alex@example.com',
          status: 'needs-sign-in',
          skipUntil: null,
          error: null,
          clientId: 'oaiapp_gpu',
        },
      },
      {
        serverId: 'mac',
        deviceName: 'This Mac',
        account: {
          kind: 'chatgpt',
          id: 'plan-work',
          label: 'team@example.com',
          status: 'signed-in',
          skipUntil: null,
          error: null,
          clientId: 'oaiapp_work',
        },
      },
    ])

    await mountWithSubscriptions(harness.api, <SubscriptionsSettings />)

    await vi.waitFor(() => {
      expect(screen.getByText('alex@example.com')).toBeTruthy()
      expect(screen.getByText('team@example.com')).toBeTruthy()
    })

    const cards = document.querySelectorAll('.subscription-account-card')
    expect(cards).toHaveLength(2)

    const alexDevices = screen.getByRole('list', { name: 'alex@example.com devices' })
    const alexRows = within(alexDevices).getAllByRole('listitem')
    expect(alexRows).toHaveLength(2)
    expect(within(alexDevices).getByText('This Mac')).toBeTruthy()
    expect(within(alexDevices).getByText('GPU server')).toBeTruthy()
    expect(within(alexDevices).getByText('Signed in')).toBeTruthy()
    expect(within(alexDevices).getByText('Needs sign-in')).toBeTruthy()

    const teamDevices = screen.getByRole('list', { name: 'team@example.com devices' })
    expect(within(teamDevices).getAllByRole('listitem')).toHaveLength(1)
  })

  it('updates the sidebar rail ring live when an account event arrives without reload', async () => {
    const harness = createHarnessApi([
      {
        serverId: 'mac',
        deviceName: 'This Mac',
        account: {
          kind: 'chatgpt',
          id: 'plan-mac',
          label: 'alex@example.com',
          status: 'signed-in',
          skipUntil: null,
          error: null,
          clientId: 'oaiapp_mac',
        },
      },
    ])
    const onOpenSettings = vi.fn()

    await mountWithSubscriptions(
      harness.api,
      <Sidebar
        collapsed={false}
        onToggleCollapsed={() => undefined}
        onNewBot={() => undefined}
        onOpenSettings={onOpenSettings}
        width={272}
        widthMin={SIDEBAR_WIDTH.min}
        widthMax={SIDEBAR_WIDTH.max}
        onWidthChange={() => undefined}
        onWidthReset={() => undefined}
        onCollapseToRail={() => undefined}
        onResizeDragChange={() => undefined}
      />,
    )

    const railRegion = await screen.findByRole('region', { name: 'Subscriptions' })
    await vi.waitFor(() => {
      const button = within(railRegion).getByRole('button', { name: /alex@example\.com/ })
      expect(button.getAttribute('data-tone')).toBe('ok')
    })

    act(() => {
      harness.pushAccount('mac', 'This Mac', {
        kind: 'chatgpt',
        id: 'plan-mac',
        label: 'alex@example.com',
        status: 'usage-limit-reached',
        skipUntil: '2026-11-19T18:00:00.000Z',
        error: 'Usage limit reached',
        clientId: 'oaiapp_mac',
      })
    })

    await vi.waitFor(() => {
      const button = within(railRegion).getByRole('button', { name: /Usage limit reached/ })
      expect(button.getAttribute('data-tone')).toBe('warn')
    })

    fireEvent.click(within(railRegion).getByRole('button', { name: /alex@example\.com/ }))
    expect(onOpenSettings).toHaveBeenCalledWith('account')
  })

  it('renders the collapsed sidebar rail and empty state cleanly', async () => {
    const harness = createHarnessApi([])
    const onOpenSettings = vi.fn()

    await mountWithSubscriptions(
      harness.api,
      <Sidebar
        collapsed
        onToggleCollapsed={() => undefined}
        onNewBot={() => undefined}
        onOpenSettings={onOpenSettings}
        width={272}
        widthMin={SIDEBAR_WIDTH.min}
        widthMax={SIDEBAR_WIDTH.max}
        onWidthChange={() => undefined}
        onWidthReset={() => undefined}
        onCollapseToRail={() => undefined}
        onResizeDragChange={() => undefined}
      />,
    )

    const emptyButton = await screen.findByRole('button', {
      name: /No connected subscriptions/i,
    })
    fireEvent.click(emptyButton)
    expect(onOpenSettings).toHaveBeenCalledWith('account')
  })

  it('shows empty state with add action in Settings and calls device sign-in/sign-out actions', async () => {
    const emptyHarness = createHarnessApi([])
    await mountWithSubscriptions(emptyHarness.api, <SubscriptionsSettings />)
    await vi.waitFor(() => {
      expect(screen.getByText(/No connected subscriptions yet/i)).toBeTruthy()
    })
    expect(screen.getAllByRole('button', { name: 'Add subscription' }).length).toBeGreaterThan(0)
    cleanup()

    const activeHarness = createHarnessApi([
      {
        serverId: 'mac',
        deviceName: 'This Mac',
        account: {
          kind: 'chatgpt',
          id: 'plan-mac',
          label: 'alex@example.com',
          status: 'signed-in',
          skipUntil: null,
          error: null,
          clientId: 'oaiapp_mac',
        },
      },
      {
        serverId: 'gpu',
        deviceName: 'GPU server',
        account: {
          kind: 'chatgpt',
          id: 'plan-gpu',
          label: 'alex@example.com',
          status: 'signed-out',
          skipUntil: null,
          error: null,
          clientId: 'oaiapp_gpu',
        },
      },
    ])
    await mountWithSubscriptions(activeHarness.api, <SubscriptionsSettings />)
    await vi.waitFor(() => {
      expect(screen.getByRole('button', { name: 'Sign out' })).toBeTruthy()
      expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy()
    })
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    await vi.waitFor(() => {
      expect(activeHarness.signOut).toHaveBeenCalledWith({ serverId: 'mac', accountId: 'plan-mac' })
      expect(screen.getByRole('button', { name: 'Sign in' }).hasAttribute('disabled')).toBe(false)
    })
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    await vi.waitFor(() => {
      expect(activeHarness.signIn).toHaveBeenCalledWith({ serverId: 'gpu', accountId: 'plan-gpu' })
    })
  })

  it('keeps forced-colors outlines for subscription rings in panel.css', () => {
    expect(panelCss).toMatch(/@media \(forced-colors: active\)\s*\{[\s\S]*\.subscription-avatar/)
    expect(panelCss).toContain('outline: var(--hairline) solid CanvasText')
  })
})
