import { describe, expect, it } from 'vitest'
import { readHistoryCursor } from './historyPage'

describe('readHistoryCursor', () => {
  it('reads an older page when nextOffset moves forward', () => {
    expect(readHistoryCursor({ hasMore: true, nextOffset: 200 })).toEqual({
      hasMore: true,
      nextOffset: 200,
      windowReset: false,
    })
    expect(readHistoryCursor({ hasMore: true, nextOffset: 400 }, 200)).toEqual({
      hasMore: true,
      nextOffset: 400,
      windowReset: false,
    })
  })

  it('stops when the Gateway reports no older page', () => {
    expect(readHistoryCursor({ hasMore: false, nextOffset: 200 })).toEqual({
      hasMore: false,
      nextOffset: null,
      windowReset: false,
    })
    expect(readHistoryCursor({ messages: [] })).toEqual({
      hasMore: false,
      nextOffset: null,
      windowReset: false,
    })
  })

  it('stops when nextOffset does not move forward', () => {
    expect(readHistoryCursor({ hasMore: true, nextOffset: 200 }, 200)).toEqual({
      hasMore: false,
      nextOffset: null,
      windowReset: false,
    })
    expect(readHistoryCursor({ hasMore: true, nextOffset: 1.5 })).toEqual({
      hasMore: false,
      nextOffset: null,
      windowReset: false,
    })
  })

  it('keeps a windowReset tail separate from an older page', () => {
    expect(readHistoryCursor({ hasMore: true, nextOffset: 80, windowReset: true })).toEqual({
      hasMore: true,
      nextOffset: 80,
      windowReset: true,
    })
  })
})
