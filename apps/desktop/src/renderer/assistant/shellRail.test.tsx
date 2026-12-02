// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AssistantApi, AssistantIndex } from '../../shared/assistant'
import { AssistantApp } from './AssistantPanel'

afterEach(cleanup)

const index: AssistantIndex = {
  server: { kind: 'connected' },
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
      title: 'Weekly plan',
      preview: '',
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

function stubApi(): AssistantApi {
  return {
    snapshot: vi.fn(async () => ({ index, runs: [], subagents: [] })),
    openSession: vi.fn(async () => []),
    readSession: vi.fn(async () => []),
    send: vi.fn(async () => ({ ok: true as const, runId: 'run-1' })),
    abort: vi.fn(async () => undefined),
    controls: vi.fn(() => new Promise<never>(() => undefined)),
    patchSession: vi.fn(async () => ({ ok: false as const, error: 'unused' })),
    react: vi.fn(async () => ({ ok: true as const, reactions: [] })),
    listReactions: vi.fn(async () => ({})),
    setRoutineEnabled: vi.fn(async () => ({ ok: true as const })),
    updateRoutineSchedule: vi.fn(async () => ({ ok: true as const })),
    runRoutine: vi.fn(async () => ({ ok: true as const })),
    deleteAgent: vi.fn(async () => ({ ok: false as const, error: 'unavailable' })),
    openRoutineSession: vi.fn(async () => ({ ok: false as const, error: 'No session yet' })),
    subscribe: vi.fn(() => () => undefined),
  }
}

describe('shell rail', () => {
  it('draws no right sidebar when a layout saved the rail open', async () => {
    const { container } = render(
      <AssistantApp
        api={stubApi()}
        platform="linux"
        versions={null}
        hasApprovals={false}
        connection={null}
      />,
    )
    const toolbar = await screen.findByRole('banner', { name: 'Toolbar' })
    const root = container.querySelector('.assistant')
    expect(root?.getAttribute('data-rail')).toBe('closed')
    expect(container.querySelector('.right-rail')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Show activity' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Hide activity' })).toBeNull()

    fireEvent.click(within(toolbar).getByRole('button', { name: 'Chief' }))
    expect(await screen.findByRole('complementary', { name: 'Chief' })).toBeTruthy()
    expect(screen.getByRole('region', { name: 'Routines' })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'Bot info' })).toBeNull()
  })
})
