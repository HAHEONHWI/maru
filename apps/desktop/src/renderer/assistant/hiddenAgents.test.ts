// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  clearHiddenAgent,
  HIDDEN_AGENTS_KEY,
  hideAgent,
  isHidden,
  loadHiddenAgents,
  resetHiddenAgentsCache,
  saveHiddenAgents,
  subscribeHiddenAgents,
  unhideAgent,
} from './hiddenAgents'

describe('hiddenAgents', () => {
  beforeEach(() => {
    window.localStorage.clear()
    resetHiddenAgentsCache()
  })

  afterEach(() => {
    window.localStorage.clear()
    resetHiddenAgentsCache()
  })

  it('starts empty and persists hide order', () => {
    expect(loadHiddenAgents()).toEqual([])
    hideAgent('research')
    hideAgent('writing')
    expect(loadHiddenAgents()).toEqual(['research', 'writing'])
    expect(window.localStorage.getItem(HIDDEN_AGENTS_KEY)).toBe(
      JSON.stringify(['research', 'writing']),
    )
  })

  it('ignores duplicates and unhides by id', () => {
    hideAgent('research')
    hideAgent('research')
    expect(loadHiddenAgents()).toEqual(['research'])
    expect(isHidden('research')).toBe(true)
    unhideAgent('research')
    expect(isHidden('research')).toBe(false)
    clearHiddenAgent('missing')
    expect(loadHiddenAgents()).toEqual([])
  })

  it('notifies subscribers and recovers from bad storage', () => {
    let ticks = 0
    const stop = subscribeHiddenAgents(() => {
      ticks += 1
    })
    saveHiddenAgents(['a'])
    expect(ticks).toBe(1)
    stop()
    window.localStorage.setItem(HIDDEN_AGENTS_KEY, '{not-json')
    resetHiddenAgentsCache()
    expect(loadHiddenAgents()).toEqual([])
  })
})
