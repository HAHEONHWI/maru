// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Agent, AssistantApi, Routine } from '../../shared/assistant'
import { AssistantContext } from './context'
import { SettingsModal } from './SettingsModal'
import { createAssistantStore } from './store'
import { UiProvider } from './ui'

afterEach(cleanup)

const agent = (id: string): Agent => ({
  id,
  name: id,
  emoji: null,
  title: null,
  isDefault: false,
  status: 'idle',
  unread: 0,
  activity: null,
})

const routine = (id: string, agentId: string): Routine => ({
  id,
  name: `Routine ${id}`,
  agentId,
  enabled: true,
  schedule: 'Weekdays at 8:00 AM (Asia/Seoul)',
  cronExpr: '0 8 * * 1-5',
  tz: 'Asia/Seoul',
  nextRunAt: null,
  lastStatus: null,
  sessionKey: null,
})

async function renderSettings(agents: Agent[], routines: Routine[]) {
  const api = new Proxy(
    {
      snapshot: vi.fn(async () => ({
        index: { agents, sessions: [], routines },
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
        workspaceLayout: null,
      }}
    >
      <UiProvider container={null}>
        <SettingsModal
          section="general"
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

describe('Settings sections', () => {
  it('has no Briefings section', async () => {
    await renderSettings([agent('scout')], [routine('s', 'scout')])
    expect(screen.queryByRole('tab', { name: 'Briefings' })).toBeNull()
    expect(screen.getByRole('tab', { name: 'General', selected: true })).toBeTruthy()
  })

  it('does not list routines from Settings', async () => {
    await renderSettings(
      [agent('jarvis'), agent('scout')],
      [routine('g', 'jarvis'), routine('s', 'scout')],
    )
    expect(screen.queryByRole('tab', { name: 'Briefings' })).toBeNull()
    expect(screen.queryByText('Routine g')).toBeNull()
    expect(screen.queryByText('Routine s')).toBeNull()
  })
})
