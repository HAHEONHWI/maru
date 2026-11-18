import { describe, expect, it } from 'vitest'
import type { Agent, AssistantIndex } from '../../shared/assistant'
import {
  addPlaceholder,
  addRemovedAgent,
  clearPlaceholder,
  emptyOptimistic,
  makePlaceholderAgent,
  projectIndex,
  reconcileOverlay,
  setRoutineOptimistic,
} from './optimisticOverlay'

const agent = (id: string): Agent => ({
  id,
  name: id,
  emoji: null,
  title: null,
  isDefault: id === 'main',
  status: 'idle',
  unread: 0,
  activity: null,
})

const index = (agents: Agent[], routines: AssistantIndex['routines'] = []): AssistantIndex => ({
  connection: { kind: 'connected', serverVersion: 'test', methods: [], scopes: [] },
  agents,
  sessions: agents.map((row) => ({
    key: `agent:${row.id}:main`,
    agentId: row.id,
    title: row.name,
    preview: '',
    updatedAt: 1,
    unread: false,
    unreadCount: 0,
    readThrough: null,
    running: false,
    briefing: false,
  })),
  routines,
})

describe('optimisticOverlay', () => {
  it('hides removed agents and keeps them pending until the server drops them', () => {
    const base = index([agent('main'), agent('research')])
    let overlay = addRemovedAgent(emptyOptimistic, 'research')
    expect(projectIndex(base, overlay).agents.map((row) => row.id)).toEqual(['main'])
    expect(overlay.pendingKeys).toContain('agent:research')

    overlay = reconcileOverlay(overlay, base)
    expect(overlay.removedAgentIds).toEqual(['research'])

    overlay = reconcileOverlay(overlay, index([agent('main')]))
    expect(overlay.removedAgentIds).toEqual([])
    expect(overlay.pendingKeys).not.toContain('agent:research')
  })

  it('shows create-bot placeholders until cleared', () => {
    const base = index([agent('main')])
    const placeholder = makePlaceholderAgent('pending:1', 'Analyst', 'Review')
    let overlay = addPlaceholder(emptyOptimistic, placeholder)
    expect(projectIndex(base, overlay).agents.map((row) => row.id)).toEqual(['main', 'pending:1'])
    overlay = clearPlaceholder(overlay, 'pending:1')
    expect(projectIndex(base, overlay).agents.map((row) => row.id)).toEqual(['main'])
  })

  it('keeps routine enabled flips until the server matches', () => {
    const routines = [
      {
        id: 'r1',
        name: 'Morning',
        agentId: 'main',
        enabled: true,
        schedule: 'Weekdays',
        cronExpr: null,
        tz: null,
        nextRunAt: null,
        lastStatus: null,
        sessionKey: null,
      },
    ]
    const base = index([agent('main')], routines)
    let overlay = setRoutineOptimistic(emptyOptimistic, 'r1', false)
    expect(projectIndex(base, overlay).routines[0]?.enabled).toBe(false)

    overlay = reconcileOverlay(overlay, base)
    expect(overlay.routineEnabled.r1).toBe(false)

    const morning = routines[0]
    if (!morning) throw new Error('expected morning routine')
    overlay = reconcileOverlay(overlay, index([agent('main')], [{ ...morning, enabled: false }]))
    expect(overlay.routineEnabled).toEqual({})
  })
})
