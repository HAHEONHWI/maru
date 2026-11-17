import { describe, expect, it } from 'vitest'
import {
  distanceFromBottom,
  isNearBottom,
  reduceStick,
  STICK_THRESHOLD_PX,
  touchScrollsAway,
  trailingUserMessageId,
  wheelScrollsAway,
  type StickState,
} from './stickToBottom'

const following: StickState = { following: true, hasNew: false }
const paused: StickState = { following: false, hasNew: false }
const pausedWithNew: StickState = { following: false, hasNew: true }

describe('stickToBottom metrics', () => {
  it('measures distance from the bottom and the near-bottom threshold', () => {
    expect(distanceFromBottom({ scrollTop: 400, scrollHeight: 1000, clientHeight: 500 })).toBe(100)
    expect(isNearBottom({ scrollTop: 404, scrollHeight: 1000, clientHeight: 500 })).toBe(true)
    expect(
      isNearBottom({ scrollTop: 400, scrollHeight: 1000, clientHeight: 500 }, STICK_THRESHOLD_PX),
    ).toBe(false)
  })

  it('treats wheel up and finger-down as scroll-away intent', () => {
    expect(wheelScrollsAway(-12)).toBe(true)
    expect(wheelScrollsAway(12)).toBe(false)
    expect(touchScrollsAway(8)).toBe(true)
    expect(touchScrollsAway(-8)).toBe(false)
  })
})

describe('reduceStick', () => {
  it('opens following the bottom, or pinned to a NEW divider without follow', () => {
    expect(reduceStick(paused, { type: 'opened', pinToNewDivider: false })).toEqual(following)
    expect(reduceStick(following, { type: 'opened', pinToNewDivider: true })).toEqual(paused)
  })

  it('pauses immediately on user scroll-away and keeps any pending-new flag', () => {
    expect(reduceStick(following, { type: 'user-scroll-away' })).toEqual(paused)
    expect(reduceStick(pausedWithNew, { type: 'user-scroll-away' })).toEqual(pausedWithNew)
  })

  it('resumes and clears pending-new when the viewport returns near the bottom', () => {
    expect(reduceStick(pausedWithNew, { type: 'near-bottom-changed', near: true })).toEqual(
      following,
    )
    expect(reduceStick(following, { type: 'near-bottom-changed', near: false })).toEqual(paused)
  })

  it('marks new content only while paused; following ignores growth for the badge', () => {
    expect(reduceStick(following, { type: 'content-grew' })).toEqual(following)
    expect(reduceStick(paused, { type: 'content-grew' })).toEqual(pausedWithNew)
  })

  it('resumes on Jump to latest and on a new user send', () => {
    expect(reduceStick(pausedWithNew, { type: 'jump-to-latest' })).toEqual(following)
    expect(reduceStick(pausedWithNew, { type: 'user-sent' })).toEqual(following)
  })
})

describe('trailingUserMessageId', () => {
  it('returns the latest user bubble id, skipping later assistant / system items', () => {
    expect(
      trailingUserMessageId([
        { kind: 'bubble', message: { id: 'u1', role: 'user' } },
        { kind: 'bubble', message: { id: 'a1', role: 'assistant' } },
        { kind: 'streaming-run' },
      ]),
    ).toBe('u1')
    expect(trailingUserMessageId([{ kind: 'day-stamp' }, { kind: 'streaming-run' }])).toBeNull()
  })
})
