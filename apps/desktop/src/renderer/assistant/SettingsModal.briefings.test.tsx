// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Agent, AssistantApi, Routine } from '../../shared/assistant'
import { AssistantContext } from './context'
import { createFakeModelAccounts } from './fakeModelAccounts'
import { SettingsModal } from './SettingsModal'
import { createAssistantStore } from './store'
import { UiProvider } from './ui'

afterEach(cleanup)

const agent = (id: string, backend?: 'maru-server'): Agent => ({
  id,
  name: id,
  emoji: null,
  title: null,
  isDefault: false,
  status: 'idle',
  unread: 0,
  activity: null,
  ...(backend ? { backend } : {}),
})

const routine = (id: string, agentId: string, backend?: 'maru-server'): Routine => ({
  id,
  name: `Routine ${id}`,
  agentId,
  enabled: true,
  schedule: 'Weekdays at 8:00 AM (Asia/Seoul)',
  cronExpr: backend ? null : '0 8 * * 1-5',
  tz: 'Asia/Seoul',
  nextRunAt: null,
  lastStatus: null,
  sessionKey: null,
  ...(backend
    ? { backend, weekly: { days: [1, 2, 3, 4, 5], times: [{ hour: 8, minute: 0 }] } }
    : {}),
})

async function renderSettings(agents: Agent[], routines: Routine[]) {
  const api = new Proxy(
    {
      snapshot: vi.fn(async () => ({
        index: { connection: { kind: 'connecting' as const }, agents, sessions: [], routines },
        runs: [],
        subagents: [],
      })),
      subscribe: vi.fn(() => () => undefined),
      openSession: vi.fn(async () => []),
      listReactions: vi.fn(async () => ({})),
    },
    {
      get: (target, key) =>
        key in target
          ? target[key as keyof typeof target]
          : vi.fn(async () => ({ ok: false, error: 'unused' })),
    },
  ) as unknown as AssistantApi
  const store = createAssistantStore(api)
  store.start()
  render(
    <AssistantContext.Provider
      value={{
        store,
        platform: 'linux',
        versions: null,
        hasApprovals: false,
        connection: null,
        memory: null,
        workers: null,
        modelAccounts: createFakeModelAccounts(),
        workspaceLayout: null,
      }}
    >
      <UiProvider container={null}>
        <SettingsModal
          section="briefings"
          versions={null}
          connection={null}
          onSectionChange={vi.fn()}
          onClose={vi.fn()}
        />
      </UiProvider>
    </AssistantContext.Provider>,
  )
  await act(async () => undefined)
}

describe('Settings → Briefings by bot kind', () => {
  it('has no Briefings section when every bot is on Maru Server', async () => {
    await renderSettings([agent('scout', 'maru-server')], [routine('s', 'scout', 'maru-server')])
    expect(screen.queryByRole('tab', { name: 'Briefings' })).toBeNull()
    expect(screen.getByRole('tab', { name: 'General', selected: true })).toBeTruthy()
  })

  it("lists only Gateway bots' routines next to Maru Server bots", async () => {
    await renderSettings(
      [agent('jarvis'), agent('scout', 'maru-server')],
      [routine('g', 'jarvis'), routine('s', 'scout', 'maru-server')],
    )
    expect(screen.getByRole('tab', { name: 'Briefings', selected: true })).toBeTruthy()
    expect(screen.getByText('Routine g')).toBeTruthy()
    expect(screen.queryByText('Routine s')).toBeNull()
  })
})
