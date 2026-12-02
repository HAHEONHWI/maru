// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Agent } from '../../shared/assistant'
import {
  AGENT_ORDER_KEY,
  clearAgentOrder,
  loadAgentOrder,
  mergeReorderedIds,
  moveIdBy,
  orderAgents,
  reorderIds,
  resetAgentOrderCache,
  saveAgentOrder,
  subscribeAgentOrder,
} from './agentOrder'

const makeAgent = (id: string): Agent => ({
  id,
  name: id,
  emoji: null,
  title: null,
  isDefault: id === 'chief',
  status: 'idle',
  unread: 0,
  activity: null,
})

describe('agentOrder', () => {
  beforeEach(() => {
    window.localStorage.clear()
    resetAgentOrderCache()
  })

  afterEach(() => {
    window.localStorage.clear()
    resetAgentOrderCache()
  })

  it('persists and restores saved bot order', () => {
    expect(loadAgentOrder()).toEqual([])
    saveAgentOrder(['writing', 'chief', 'research'])
    expect(window.localStorage.getItem(AGENT_ORDER_KEY)).toBe(
      JSON.stringify(['writing', 'chief', 'research']),
    )
    resetAgentOrderCache()
    expect(loadAgentOrder()).toEqual(['writing', 'chief', 'research'])
  })

  it('deduplicates, removes cleared ids, notifies listeners, and recovers from invalid JSON', () => {
    let ticks = 0
    const stop = subscribeAgentOrder(() => {
      ticks += 1
    })
    saveAgentOrder(['a', 'b', 'a', '  '])
    expect(loadAgentOrder()).toEqual(['a', 'b'])
    expect(ticks).toBe(1)

    clearAgentOrder('a')
    expect(loadAgentOrder()).toEqual(['b'])
    expect(ticks).toBe(2)

    clearAgentOrder('missing')
    expect(ticks).toBe(2)
    stop()

    window.localStorage.setItem(AGENT_ORDER_KEY, '{broken')
    resetAgentOrderCache()
    expect(loadAgentOrder()).toEqual([])
  })

  it('orders agents by saved ids and appends new agents in original order', () => {
    const list = ['chief', 'research', 'writing', 'study'].map(makeAgent)
    const ordered = orderAgents(list, ['writing', 'unknown', 'chief'])
    expect(ordered.map((item) => item.id)).toEqual(['writing', 'chief', 'research', 'study'])
  })

  it('reorders and moves ids within bounds while preserving hidden stored ids', () => {
    const ids = ['a', 'b', 'c', 'd']
    expect(reorderIds(ids, 'a', 'c', 'after')).toEqual(['b', 'c', 'a', 'd'])
    expect(reorderIds(ids, 'a', 'c', 'before')).toEqual(['b', 'a', 'c', 'd'])
    expect(reorderIds(ids, 'd', 'b', 'before')).toEqual(['a', 'd', 'b', 'c'])
    expect(reorderIds(ids, 'd', 'b', 'after')).toEqual(['a', 'b', 'd', 'c'])
    expect(reorderIds(ids, 'a', 'a', 'before')).toEqual(ids)
    expect(moveIdBy(['a', 'b', 'c'], 'b', -1)).toEqual(['b', 'a', 'c'])
    expect(moveIdBy(['a', 'b', 'c'], 'b', 1)).toEqual(['a', 'c', 'b'])
    expect(moveIdBy(['a', 'b', 'c'], 'a', -1)).toEqual(['a', 'b', 'c'])
    expect(moveIdBy(['a', 'b', 'c'], 'c', 1)).toEqual(['a', 'b', 'c'])
    expect(mergeReorderedIds(['c', 'b'], ['a', 'b', 'c', 'd'])).toEqual(['c', 'b', 'a', 'd'])
  })
})
