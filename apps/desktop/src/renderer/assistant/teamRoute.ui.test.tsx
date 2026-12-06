// @vitest-environment jsdom
import type { TeamRoute } from '@chaeyn/maru-protocol'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TeamMemberName } from '../../shared/teamRouting'
import { AssistantContext, type AssistantEnvironment } from './context'
import type { AssistantStore } from './store'
import { TeamRouteRow } from './TeamRouteRow'
import { EMPTY_ARTIFACT_VERSIONS, ThreadContext, type ThreadServices } from './thread-context'
import { UiProvider } from './ui'

const MEMBERS: TeamMemberName[] = [
  { id: 'lead', name: 'Lead', displayName: 'Lead' },
  { id: 'ada', name: 'Ada', displayName: 'Ada' },
  { id: 'scout', name: 'Scout', displayName: 'Scout' },
]

const ROUTE: TeamRoute = {
  backend: 'jev',
  roles: [
    { bot: 'ada', role: 'answer' },
    { bot: 'scout', role: 'work' },
    { bot: 'lead', role: 'read' },
  ],
  done: ['ada', 'lead'],
}

afterEach(() => {
  cleanup()
})

function renderRow(route: TeamRoute, reroute = vi.fn()) {
  const state = { index: { agents: [] } }
  const store = {
    getState: () => state,
    subscribe: () => () => undefined,
    rerouteTeamPost: reroute,
  } as unknown as AssistantStore
  const services: ThreadServices = {
    actions: null,
    mentionMembers: MEMBERS,
    mentionTeams: [],
    artifactVersions: EMPTY_ARTIFACT_VERSIONS,
    has: () => false,
    jumpTo: () => undefined,
    announce: () => undefined,
  }
  render(
    <AssistantContext.Provider value={{ store } as AssistantEnvironment}>
      <UiProvider container={null}>
        <ThreadContext.Provider value={services}>
          <TeamRouteRow post="post-1" route={route} />
        </ThreadContext.Provider>
      </UiProvider>
    </AssistantContext.Provider>,
  )
  return reroute
}

describe('TeamRouteRow', () => {
  it('names each role, the router, and the members that finished', () => {
    renderRow(ROUTE)
    const line = screen.getByText('Ada answers · Scout works on it · Lead reads')
    expect(line.getAttribute('title')).toBe('Routed by Jev')
    expect(screen.getByRole('img', { name: 'Read by Ada, Lead' })).toBeTruthy()
  })

  it('lets another member answer instead', async () => {
    const rerouted: TeamRoute = {
      ...ROUTE,
      roles: [
        { bot: 'lead', role: 'answer' },
        { bot: 'ada', role: 'read' },
        { bot: 'scout', role: 'work' },
      ],
      corrections: [{ bot: 'lead', at: '2026-12-06T10:00:00.000Z' }],
    }
    const reroute = renderRow(ROUTE, vi.fn().mockResolvedValue({ ok: true, route: rerouted }))
    const trigger = screen.getByRole('button', { name: 'Let another bot answer' })
    fireEvent.pointerDown(trigger, { button: 0, pointerType: 'mouse' })
    expect(screen.queryByRole('menuitem', { name: 'Let Ada answer instead' })).toBeNull()
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Let Lead answer instead' }))
    expect(reroute).toHaveBeenCalledWith('post-1', 'lead')
    await waitFor(() => {
      expect(screen.getByText('Lead answers · Ada reads · Scout works on it')).toBeTruthy()
    })
  })
})
