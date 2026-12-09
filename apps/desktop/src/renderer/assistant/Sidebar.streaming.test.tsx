// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import { Profiler } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  Agent,
  AssistantApi,
  AssistantIndex,
  AssistantPush,
  Run,
} from '../../shared/assistant'
import { AssistantContext } from './context'
import { resetBotOrderCache } from './botOrder'
import { resetHiddenBotsCache } from './hiddenBots'
import { SIDEBAR_WIDTH } from './panelWidths'
import { resetPinnedBotsCache } from './pinnedBots'
import { Sidebar } from './Sidebar'
import { createAssistantStore } from './store'
import { UiProvider } from './ui'

const agent = (id: string, name: string): Agent => ({
  id,
  name,
  emoji: null,
  title: `${name} title`,
  isDefault: id === 'study',
  status: 'idle',
  unread: 0,
  activity: null,
})

const session = (agentId: string, updatedAt: number) => ({
  key: `agent:${agentId}:main`,
  agentId,
  title: 'Main',
  preview: 'Hello',
  updatedAt,
  unread: false,
  unreadCount: 0,
  readThrough: null,
  running: false,
  briefing: false,
})

const index: AssistantIndex = {
  server: { kind: 'connected' },
  agents: [agent('study', 'Study'), agent('writing', 'Writing')],
  sessions: [session('study', 2), session('writing', 1)],
  routines: [],
}

function stubApi(onPush: (listener: (event: AssistantPush) => void) => void): AssistantApi {
  return {
    snapshot: vi.fn(async () => ({ index, runs: [], subagents: [] })),
    openSession: vi.fn(async () => []),
    readSession: vi.fn(async () => []),
    send: vi.fn(async () => ({ ok: true as const, runId: 'r' })),
    abort: vi.fn(async () => undefined),
    controls: vi.fn(() => new Promise<never>(() => undefined)),
    patchSession: vi.fn(async () => ({ ok: false as const, error: 'unused' })),
    react: vi.fn(async () => ({ ok: true as const, reactions: [] })),
    listReactions: vi.fn(async () => ({})),
    setRoutineEnabled: vi.fn(async () => ({ ok: true as const })),
    updateRoutineSchedule: vi.fn(async () => ({ ok: true as const })),
    runRoutine: vi.fn(async () => ({ ok: true as const })),
    openRoutineSession: vi.fn(async () => ({ ok: false as const, error: 'No session yet' })),
    deleteAgent: vi.fn(async () => ({ ok: true as const })),
    subscribe: vi.fn((listener: (event: AssistantPush) => void) => {
      onPush(listener)
      return () => undefined
    }),
  } satisfies AssistantApi
}

function reply(draft: string): Run {
  return {
    runId: 'run-study',
    sessionKey: 'agent:study:main',
    agentId: 'study',
    state: 'running',
    startedAt: 1,
    endedAt: null,
    progress: null,
    draft,
    error: null,
    steps: [],
  }
}

function reset() {
  window.localStorage.clear()
  resetPinnedBotsCache()
  resetHiddenBotsCache()
  resetBotOrderCache()
}

describe('sidebar while a reply streams', () => {
  beforeEach(reset)
  afterEach(() => {
    cleanup()
    reset()
  })

  it('stays still for every streamed token and keeps the working label', async () => {
    let push: (event: AssistantPush) => void = () => {
      throw new Error('store has not subscribed')
    }
    const store = createAssistantStore(
      stubApi((listener) => {
        push = listener
      }),
    )
    store.start()
    await vi.waitFor(() => expect(store.getState().view?.session?.key).toBe('agent:study:main'))

    let commits = 0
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
        <UiProvider container={document.body}>
          <Profiler id="sidebar" onRender={() => (commits += 1)}>
            <Sidebar
              collapsed={false}
              onOpenSettings={() => {}}
              width={272}
              widthMin={SIDEBAR_WIDTH.min}
              widthMax={SIDEBAR_WIDTH.max}
              onWidthChange={() => {}}
              onWidthReset={() => {}}
              onCollapseToRail={() => {}}
              onResizeDragChange={() => {}}
            />
          </Profiler>
        </UiProvider>
      </AssistantContext.Provider>,
    )

    let text = ''
    act(() => push({ type: 'run', run: reply(text) }))
    const study = () => screen.getByRole('button', { name: /Study/ })
    expect(study().getAttribute('aria-label')).toMatch(/Working/)

    const sidebar = document.querySelector('aside') as Element
    const mutations: MutationRecord[] = []
    const observer = new MutationObserver((records) => mutations.push(...records))
    observer.observe(sidebar, { attributes: true, childList: true, subtree: true })
    const settled = commits

    for (let token = 0; token < 100; token += 1) {
      text += `word${token} `
      act(() => push({ type: 'run', run: reply(text) }))
    }
    await act(async () => {})
    mutations.push(...observer.takeRecords())
    observer.disconnect()

    expect(commits - settled).toBe(0)
    expect(
      mutations.map((record) =>
        record.type === 'attributes'
          ? `${(record.target as Element).className} ${record.attributeName}`
          : `${record.type}`,
      ),
    ).toEqual([])
    expect(study().getAttribute('aria-label')).toMatch(/Working/)
  })
})
