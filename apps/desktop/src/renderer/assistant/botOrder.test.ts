// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Agent } from '../../shared/assistant'
import {
  BOT_ORDER_KEY,
  clearBotOrder,
  loadBotOrder,
  mergeReorderedIds,
  moveIdBy,
  orderBots,
  reorderIds,
  resetBotOrderCache,
  saveBotOrder,
  subscribeBotOrder,
} from './botOrder'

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

describe('botOrder', () => {
  beforeEach(() => {
    window.localStorage.clear()
    resetBotOrderCache()
  })

  afterEach(() => {
    window.localStorage.clear()
    resetBotOrderCache()
  })

  it('persists and restores saved bot order', () => {
    expect(loadBotOrder()).toEqual([])
    saveBotOrder(['writing', 'chief', 'research'])
    expect(window.localStorage.getItem(BOT_ORDER_KEY)).toBe(
      JSON.stringify(['writing', 'chief', 'research']),
    )
    resetBotOrderCache()
    expect(loadBotOrder()).toEqual(['writing', 'chief', 'research'])
  })

  it('deduplicates, removes cleared ids, notifies listeners, and recovers from invalid JSON', () => {
    let ticks = 0
    const stop = subscribeBotOrder(() => {
      ticks += 1
    })
    saveBotOrder(['a', 'b', 'a', '  '])
    expect(loadBotOrder()).toEqual(['a', 'b'])
    expect(ticks).toBe(1)

    clearBotOrder('a')
    expect(loadBotOrder()).toEqual(['b'])
    expect(ticks).toBe(2)

    clearBotOrder('missing')
    expect(ticks).toBe(2)
    stop()

    window.localStorage.setItem(BOT_ORDER_KEY, '{broken')
    resetBotOrderCache()
    expect(loadBotOrder()).toEqual([])
  })

  it('orders agents by saved ids and appends new agents in original order', () => {
    const list = ['chief', 'research', 'writing', 'study'].map(makeAgent)
    const ordered = orderBots(list, ['writing', 'unknown', 'chief'])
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
