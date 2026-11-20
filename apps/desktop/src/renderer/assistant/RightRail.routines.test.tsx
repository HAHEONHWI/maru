// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AssistantApi, AssistantIndex, Message, Routine } from '../../shared/assistant'
import { AssistantApp } from './AssistantPanel'

afterEach(cleanup)

const MAIN = 'agent:briefing:main'
const CRON = 'agent:briefing:cron:morning-today'
const now = Date.now()

const routines: Routine[] = [
  {
    id: 'r-morning',
    name: 'Morning briefing',
    agentId: 'briefing',
    enabled: true,
    schedule: 'Weekdays at 7:30 AM',
    cronExpr: '30 7 * * 1-5',
    tz: 'Asia/Seoul',
    nextRunAt: now + 60_000,
    lastStatus: 'ok',
    sessionKey: CRON,
  },
  {
    id: 'r-inbox',
    name: 'Inbox triage',
    agentId: 'briefing',
    enabled: false,
    schedule: 'Every day at 8:00 AM',
    cronExpr: '0 8 * * *',
    tz: 'Asia/Seoul',
    nextRunAt: null,
    lastStatus: 'skipped',
    sessionKey: null,
  },
]

const index: AssistantIndex = {
  connection: { kind: 'connected', serverVersion: 'test', scopes: [], methods: [] },
  agents: [
    {
      id: 'briefing',
      name: 'Briefing',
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
      key: MAIN,
      agentId: 'briefing',
      title: 'Briefing desk',
      preview: '',
      updatedAt: now,
      unread: false,
      unreadCount: 0,
      readThrough: null,
      running: false,
      briefing: false,
    },
    {
      key: CRON,
      agentId: 'briefing',
      title: 'Morning briefing',
      preview: 'Calendar clear.',
      updatedAt: now - 3_600_000,
      unread: false,
      unreadCount: 0,
      readThrough: null,
      running: false,
      briefing: true,
    },
  ],
  routines,
}

function stubApi(overrides: Partial<AssistantApi> = {}) {
  return {
    snapshot: vi.fn(async () => ({ index, runs: [], subagents: [] })),
    openSession: vi.fn(async () => [] as Message[]),
    readSession: vi.fn(async () => [] as Message[]),
    send: vi.fn(async () => ({ ok: true as const, runId: 'run-1' })),
    abort: vi.fn(async () => undefined),
    react: vi.fn(async () => ({ ok: true as const, reactions: [] })),
    listReactions: vi.fn(async () => ({})),
    setRoutineEnabled: vi.fn(async () => ({ ok: true as const })),
    updateRoutineSchedule: vi.fn(async () => ({ ok: true as const })),
    runRoutine: vi.fn(async () => ({ ok: true as const })),
    deleteAgent: vi.fn(async () => ({ ok: false as const, error: 'unavailable' })),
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
    openRoutineSession: vi.fn(async () => ({ ok: true as const, sessionKey: CRON })),
    requestScopeUpgrade: vi.fn(async () => undefined),
    controls: vi.fn(() => new Promise<never>(() => undefined)),
    patchSession: vi.fn(async () => ({ ok: false as const, error: 'unused' })),
    subscribe: vi.fn(() => () => undefined),
    ...overrides,
  } satisfies AssistantApi
}

async function renderPanel(api: AssistantApi = stubApi()) {
  render(
    <AssistantApp
      api={api}
      platform="linux"
      versions={null}
      hasApprovals={false}
      connection={null}
    />,
  )
  await screen.findByRole('heading', { name: 'Upcoming routines' })
  return api
}

describe('Upcoming routines', () => {
  it('shows schedule, next run, and last status on each row', async () => {
    await renderPanel()
    const section = screen.getByRole('heading', { name: 'Upcoming routines' }).closest('section')
    expect(section).toBeTruthy()
    const list = within(section as HTMLElement)
    expect(list.getByText('Morning briefing')).toBeTruthy()
    expect(list.getByText('Weekdays at 7:30 AM')).toBeTruthy()
    expect(list.getByText('Last run ok')).toBeTruthy()
    expect(list.getByText('Inbox triage')).toBeTruthy()
    expect(list.getByText('Paused')).toBeTruthy()
    expect(list.getByText('Last run skipped')).toBeTruthy()
    expect(screen.queryByText(/Turn routines on or off in the Gateway config/)).toBeNull()
  })

  it('toggles a routine optimistically and rolls back on error', async () => {
    const setRoutineEnabled = vi.fn().mockResolvedValueOnce({
      ok: false as const,
      error: 'Gateway denied cron.update: missing scope operator.admin (requires operator.admin)',
    })
    const api = stubApi({ setRoutineEnabled })
    await renderPanel(api)

    const toggle = screen.getByRole('switch', { name: 'Morning briefing enabled' })
    expect(toggle.getAttribute('data-state')).toBe('checked')
    fireEvent.click(toggle)
    expect(toggle.getAttribute('data-state')).toBe('unchecked')
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toContain('missing scope operator.admin'),
    )
    expect(toggle.getAttribute('data-state')).toBe('checked')
    expect(setRoutineEnabled).toHaveBeenCalledWith('r-morning', false)
  })

  it('confirms Run now before calling the Gateway', async () => {
    const runRoutine = vi.fn(async () => ({ ok: true as const }))
    await renderPanel(stubApi({ runRoutine }))

    fireEvent.click(screen.getByRole('button', { name: 'Run Morning briefing now' }))
    expect(screen.getByRole('heading', { name: 'Run Morning briefing now?' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Run now' }))
    await waitFor(() => expect(runRoutine).toHaveBeenCalledWith('r-morning'))
  })

  it('opens the bot main conversation for a routine row (spec 0018)', async () => {
    const openRoutineSession = vi.fn(async () => ({ ok: true as const, sessionKey: CRON }))
    const openSession = vi.fn(async () => [] as Message[])
    await renderPanel(stubApi({ openRoutineSession, openSession }))

    const section = screen.getByRole('heading', { name: 'Upcoming routines' }).closest('section')
    const open = within(section as HTMLElement)
      .getByText('Morning briefing')
      .closest('button.routine-row-open')
    expect(open).toBeTruthy()
    fireEvent.click(open as HTMLElement)
    await waitFor(() => expect(openRoutineSession).toHaveBeenCalledWith('r-morning'))
    await waitFor(() => expect(openSession).toHaveBeenCalledWith(MAIN))
  })

  it('edits the schedule and rolls back the label when the Gateway denies the update', async () => {
    const updateRoutineSchedule = vi.fn().mockResolvedValueOnce({
      ok: false as const,
      error: 'Gateway denied cron.update: missing scope operator.admin (requires operator.admin)',
    })
    await renderPanel(stubApi({ updateRoutineSchedule }))

    fireEvent.click(screen.getByRole('button', { name: 'Edit schedule for Morning briefing' }))
    expect(screen.getByRole('heading', { name: /Edit schedule · Morning briefing/ })).toBeTruthy()
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Time hour' }), {
      target: { value: '08' },
    })
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Time minute' }), {
      target: { value: '15' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(updateRoutineSchedule).toHaveBeenCalledWith('r-morning', {
        days: [1, 2, 3, 4, 5],
        times: [{ hour: 8, minute: 15 }],
      }),
    )
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toContain('missing scope operator.admin'),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('heading', { name: /Edit schedule/ })).toBeNull())
    expect(screen.getByText('Weekdays at 7:30 AM')).toBeTruthy()
  })
})

describe('Upcoming routines for a Maru Server bot', () => {
  const serverRoutine: Routine = {
    id: 'srv-brief',
    name: 'Server brief',
    agentId: 'briefing',
    enabled: true,
    schedule: 'Weekdays at 8:15 AM (Asia/Seoul)',
    cronExpr: null,
    tz: 'Asia/Seoul',
    scheduleKind: 'cron',
    weekly: { days: [1, 2, 3, 4, 5], times: [{ hour: 8, minute: 15 }] },
    nextRunAt: now + 60_000,
    lastStatus: null,
    sessionKey: MAIN,
    backend: 'maru-server',
    prompt: 'Brief me',
  }
  const serverIndex = (list: Routine[]): AssistantIndex => ({
    ...index,
    agents: index.agents.map((agent) => ({ ...agent, backend: 'maru-server' as const })),
    sessions: index.sessions.filter((session) => !session.briefing),
    routines: list,
  })
  const serverApi = (list: Routine[], overrides: Partial<AssistantApi> = {}) =>
    stubApi({
      snapshot: vi.fn(async () => ({ index: serverIndex(list), runs: [], subagents: [] })),
      createRoutine: vi.fn(async () => ({ ok: true as const })),
      editRoutine: vi.fn(async () => ({ ok: true as const })),
      deleteRoutine: vi.fn(async () => ({ ok: true as const })),
      ...overrides,
    })

  it('offers New routine with no routines yet and creates one on the server', async () => {
    const api = serverApi([])
    await renderPanel(api)
    expect(screen.getByText('No routines yet.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'New routine' }))
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Alerts' } })
    fireEvent.change(screen.getByLabelText('Prompt'), { target: { value: 'Check my inbox' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create routine' }))
    await waitFor(() =>
      expect(api.createRoutine).toHaveBeenCalledWith(
        expect.objectContaining({ agentId: 'briefing', name: 'Alerts', prompt: 'Check my inbox' }),
      ),
    )
  })

  it('edits name, prompt, and schedule of a server routine and runs it on the server', async () => {
    const api = serverApi([serverRoutine])
    await renderPanel(api)
    fireEvent.click(screen.getByRole('button', { name: 'Run Server brief now' }))
    expect(screen.getByText(/asks the Maru Server to start this routine now/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Run now' }))
    await waitFor(() => expect(api.runRoutine).toHaveBeenCalledWith('srv-brief'))

    fireEvent.click(screen.getByRole('button', { name: 'Edit Server brief' }))
    expect(screen.getByRole('heading', { name: 'Edit Server brief' })).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Prompt'), { target: { value: 'Brief me shorter' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(api.editRoutine).toHaveBeenCalledWith({
        id: 'srv-brief',
        name: 'Server brief',
        prompt: 'Brief me shorter',
        schedule: { days: [1, 2, 3, 4, 5], times: [{ hour: 8, minute: 15 }] },
      }),
    )
    expect(api.updateRoutineSchedule).not.toHaveBeenCalled()
  })
})
