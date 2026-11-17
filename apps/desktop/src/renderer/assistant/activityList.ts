import type { Agent, Run, Session } from '../../shared/assistant'
import type { LocatedRun } from '../../shared/runs'

export type ActivityFilter = 'all' | 'background'

export type ActivityRunItem =
  | {
      kind: 'chat'
      id: string
      running: boolean
      sortAt: number
      run: Run
      botName: string
      title: string
    }
  | {
      kind: 'background'
      id: string
      running: boolean
      sortAt: number
      run: LocatedRun
      locationLabel: string
      botName: string | null
    }

/** Agent id from `agent:<id>:…` owner session keys. */
export function botIdFromOwnerSession(ownerSession: string | null): string | null {
  if (!ownerSession?.startsWith('agent:')) return null
  const id = ownerSession.slice('agent:'.length).split(':')[0]
  return id || null
}

function agentName(agents: readonly Agent[], agentId: string): string {
  return agents.find((agent) => agent.id === agentId)?.name ?? agentId
}

export function chatActivityItems(
  runs: readonly Run[],
  sessions: ReadonlyMap<string, Session>,
  agents: readonly Agent[],
): ActivityRunItem[] {
  return runs.map((run) => ({
    kind: 'chat' as const,
    id: `chat:${run.runId}`,
    running: run.state === 'running',
    sortAt: run.endedAt ?? run.startedAt,
    run,
    botName: agentName(agents, run.agentId),
    title: sessions.get(run.sessionKey)?.title ?? 'Chat run',
  }))
}

export function backgroundActivityItems(
  runs: readonly LocatedRun[],
  locationLabel: (location: LocatedRun['location']) => string,
  agents: readonly Agent[],
): ActivityRunItem[] {
  return runs.map((run) => {
    const botId = botIdFromOwnerSession(run.ownerSession)
    return {
      kind: 'background' as const,
      id: `background:${run.key}`,
      running: run.state === 'running',
      sortAt: run.endedAt ?? run.lastActivityAt ?? run.startedAt,
      run,
      locationLabel: locationLabel(run.location),
      botName: botId ? agentName(agents, botId) : null,
    }
  })
}

/** Running first, then newest activity. */
export function sortActivityItems(items: readonly ActivityRunItem[]): ActivityRunItem[] {
  return [...items].sort((a, b) => Number(b.running) - Number(a.running) || b.sortAt - a.sortAt)
}

export function filterActivityItems(
  items: readonly ActivityRunItem[],
  filter: ActivityFilter,
): ActivityRunItem[] {
  if (filter === 'background') return items.filter((item) => item.kind === 'background')
  return [...items]
}

export function buildActivityItems(input: {
  chatRuns: readonly Run[]
  backgroundRuns: readonly LocatedRun[]
  sessions: ReadonlyMap<string, Session>
  agents: readonly Agent[]
  locationLabel: (location: LocatedRun['location']) => string
  filter: ActivityFilter
  limit: number
}): ActivityRunItem[] {
  const merged = sortActivityItems([
    ...chatActivityItems(input.chatRuns, input.sessions, input.agents),
    ...backgroundActivityItems(input.backgroundRuns, input.locationLabel, input.agents),
  ])
  return filterActivityItems(merged, input.filter).slice(0, input.limit)
}

/** Whether the Activity Runs card should render (non-empty, loading, or a location problem). */
export function activityRunsVisible(input: {
  chatRuns: readonly Run[]
  backgroundCount: number | null
  hasRunsBridge: boolean
  hasLocationProblem: boolean
}): boolean {
  if (input.chatRuns.length > 0) return true
  if (!input.hasRunsBridge) return false
  if (input.hasLocationProblem) return true
  if (input.backgroundCount === null) return true
  return input.backgroundCount > 0
}
