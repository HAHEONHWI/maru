import { describe, expect, it } from 'vitest'
import { configObjectFromSnapshot, readAgentToAgentPolicy } from './agent-to-agent'

describe('agent-to-agent policy', () => {
  it('defaults to enabled when tools.agentToAgent is omitted', () => {
    const policy = readAgentToAgentPolicy(
      { hash: 'h1', config: { models: {} } },
      ['operator.admin'],
      ['config.get', 'config.patch'],
    )
    expect(policy).toEqual({ enabled: true, allow: null, canPatch: true })
  })

  it('reads enabled: false and allow lists', () => {
    const policy = readAgentToAgentPolicy(
      {
        hash: 'h2',
        config: { tools: { agentToAgent: { enabled: false, allow: ['chief', 'research'] } } },
      },
      ['operator.read'],
      ['config.get'],
    )
    expect(policy.enabled).toBe(false)
    expect(policy.allow).toEqual(['chief', 'research'])
    expect(policy.canPatch).toBe(false)
  })

  it('finds nested config objects in common snapshot shapes', () => {
    expect(configObjectFromSnapshot({ parsed: { tools: {} } })).toEqual({ tools: {} })
    expect(configObjectFromSnapshot({ tools: { agentToAgent: { enabled: true } } })).toMatchObject({
      tools: { agentToAgent: { enabled: true } },
    })
  })
})
