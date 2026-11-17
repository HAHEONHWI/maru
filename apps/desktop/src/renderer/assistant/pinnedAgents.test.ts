// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  clearPinnedAgent,
  isPinned,
  loadPinnedAgents,
  pinAgent,
  PINNED_AGENTS_KEY,
  resetPinnedAgentsCache,
  savePinnedAgents,
  subscribePinnedAgents,
  unpinAgent,
} from './pinnedAgents'

describe('pinnedAgents', () => {
  beforeEach(() => {
    window.localStorage.clear()
    resetPinnedAgentsCache()
  })

  afterEach(() => {
    window.localStorage.clear()
    resetPinnedAgentsCache()
  })

  it('starts empty and persists pin order', () => {
    expect(loadPinnedAgents()).toEqual([])
    pinAgent('research')
    pinAgent('writing')
    expect(loadPinnedAgents()).toEqual(['research', 'writing'])
    expect(window.localStorage.getItem(PINNED_AGENTS_KEY)).toBe(
      JSON.stringify(['research', 'writing']),
    )
  })

  it('ignores duplicate pins and unpins by id', () => {
    pinAgent('research')
    pinAgent('research')
    expect(loadPinnedAgents()).toEqual(['research'])
    expect(isPinned('research')).toBe(true)
    unpinAgent('research')
    expect(isPinned('research')).toBe(false)
    clearPinnedAgent('missing')
    expect(loadPinnedAgents()).toEqual([])
  })

  it('notifies subscribers and recovers from bad storage', () => {
    let ticks = 0
    const stop = subscribePinnedAgents(() => {
      ticks += 1
    })
    savePinnedAgents(['a'])
    expect(ticks).toBe(1)
    stop()
    window.localStorage.setItem(PINNED_AGENTS_KEY, '{not-json')
    resetPinnedAgentsCache()
    expect(loadPinnedAgents()).toEqual([])
  })
})
