import { describe, expect, it } from 'vitest'
import type { Run } from '../../shared/assistant'
import { botHasRunningTurn, botPresence } from './avatarActivity'

function run(agentId: string, state: Run['state']): Run {
  return {
    runId: `${agentId}-${state}`,
    sessionKey: `agent:${agentId}:main`,
    agentId,
    state,
    startedAt: 1,
    endedAt: state === 'running' ? null : 2,
    progress: null,
    draft: '',
    error: null,
    steps: [],
  }
}

describe('botHasRunningTurn', () => {
  it('is true only for a running turn of that bot', () => {
    const runs = [run('writing', 'done'), run('research', 'running'), run('writing', 'aborted')]
    expect(botHasRunningTurn(runs, 'research')).toBe(true)
    expect(botHasRunningTurn(runs, 'writing')).toBe(false)
    expect(botHasRunningTurn(runs, 'chief')).toBe(false)
  })
})

describe('botPresence', () => {
  it('prefers the live action, then Working, and says nothing while idle', () => {
    expect(botPresence({ activity: 'Reading notes' }, true)).toBe('Reading notes')
    expect(botPresence({ activity: null }, true)).toBe('Working')
    expect(botPresence({ activity: null }, false)).toBeNull()
  })
})
