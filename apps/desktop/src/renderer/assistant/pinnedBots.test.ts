// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  clearPinnedBot,
  isPinned,
  loadPinnedBots,
  pinBot,
  PINNED_BOTS_KEY,
  resetPinnedBotsCache,
  savePinnedBots,
  subscribePinnedBots,
  unpinBot,
} from './pinnedBots'

describe('pinnedBots', () => {
  beforeEach(() => {
    window.localStorage.clear()
    resetPinnedBotsCache()
  })

  afterEach(() => {
    window.localStorage.clear()
    resetPinnedBotsCache()
  })

  it('starts empty and persists pin order', () => {
    expect(loadPinnedBots()).toEqual([])
    pinBot('research')
    pinBot('writing')
    expect(loadPinnedBots()).toEqual(['research', 'writing'])
    expect(window.localStorage.getItem(PINNED_BOTS_KEY)).toBe(
      JSON.stringify(['research', 'writing']),
    )
  })

  it('ignores duplicate pins and unpins by id', () => {
    pinBot('research')
    pinBot('research')
    expect(loadPinnedBots()).toEqual(['research'])
    expect(isPinned('research')).toBe(true)
    unpinBot('research')
    expect(isPinned('research')).toBe(false)
    clearPinnedBot('missing')
    expect(loadPinnedBots()).toEqual([])
  })

  it('notifies subscribers and recovers from bad storage', () => {
    let ticks = 0
    const stop = subscribePinnedBots(() => {
      ticks += 1
    })
    savePinnedBots(['a'])
    expect(ticks).toBe(1)
    stop()
    window.localStorage.setItem(PINNED_BOTS_KEY, '{not-json')
    resetPinnedBotsCache()
    expect(loadPinnedBots()).toEqual([])
  })
})
