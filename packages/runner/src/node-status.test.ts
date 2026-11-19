import { describe, expect, it } from 'vitest'
import { nodeStatusFrom, nodeStatusProblem, sameMachine } from './node-status.js'

const node = (fields: Record<string, unknown>) => ({ nodeId: 'n1', ...fields })

describe('nodeStatusFrom', () => {
  it('finds this computer by name and reports it paired and connected', () => {
    const payload = {
      nodes: [
        node({ displayName: 'Test Phone', paired: true, connected: true }),
        node({
          nodeId: 'n2',
          displayName: 'Test-Mac',
          paired: true,
          connected: true,
          approvalState: 'approved',
        }),
      ],
    }
    expect(nodeStatusFrom(payload, 'test-mac.local')).toEqual({
      kind: 'paired',
      name: 'Test-Mac',
      connected: true,
      pendingApproval: false,
    })
  })

  it('reports an offline node and a surface still waiting for approval', () => {
    const payload = {
      nodes: [node({ displayName: 'test-mac', paired: true, approvalState: 'pending-approval' })],
    }
    expect(nodeStatusFrom(payload, 'test-mac')).toEqual({
      kind: 'paired',
      name: 'test-mac',
      connected: false,
      pendingApproval: true,
    })
  })

  it('says not paired when no paired node has this name, or the payload is odd', () => {
    expect(
      nodeStatusFrom({ nodes: [node({ displayName: 'other', paired: true })] }, 'test-mac'),
    ).toEqual({
      kind: 'not-paired',
      hostname: 'test-mac',
    })
    expect(nodeStatusFrom({ nodes: [node({ displayName: 'test-mac' })] }, 'test-mac').kind).toBe(
      'not-paired',
    )
    expect(nodeStatusFrom(null, 'test-mac').kind).toBe('not-paired')
    expect(nodeStatusFrom({ nodes: [42, { displayName: 'test-mac' }] }, 'test-mac').kind).toBe(
      'not-paired',
    )
  })
})

describe('sameMachine', () => {
  it('ignores case, a .local suffix, and spaces against dashes', () => {
    expect(sameMachine('Test Mac', 'test-mac.local')).toBe(true)
    expect(sameMachine('test-mac-2', 'test-mac')).toBe(false)
  })
})

describe('nodeStatusProblem', () => {
  it('names the missing scope and the missing connection', () => {
    const missingScope = nodeStatusProblem(new Error('missing scope: operator.read'))
    expect(missingScope.kind).toBe('unavailable')
    if (missingScope.kind === 'unavailable') expect(missingScope.reason).toContain('operator.read')
    expect(nodeStatusProblem(new Error('Not connected to the Gateway'))).toMatchObject({
      reason: 'Connect to the Gateway to see node pairing.',
    })
  })
})
