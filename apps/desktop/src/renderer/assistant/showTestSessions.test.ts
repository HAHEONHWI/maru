// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import {
  SHOW_TEST_SESSIONS_KEY,
  loadShowTestSessions,
  resetShowTestSessionsCache,
  saveShowTestSessions,
} from './showTestSessions'

afterEach(() => {
  window.localStorage.removeItem(SHOW_TEST_SESSIONS_KEY)
  resetShowTestSessionsCache()
})

describe('show test sessions preference', () => {
  it('defaults to off when nothing is stored', () => {
    expect(loadShowTestSessions()).toBe(false)
  })

  it('round-trips true and false', () => {
    saveShowTestSessions(true)
    expect(window.localStorage.getItem(SHOW_TEST_SESSIONS_KEY)).toBe('1')
    expect(loadShowTestSessions()).toBe(true)

    saveShowTestSessions(false)
    expect(window.localStorage.getItem(SHOW_TEST_SESSIONS_KEY)).toBe('0')
    expect(loadShowTestSessions()).toBe(false)
  })

  it('treats the string true as on and ignores other values', () => {
    window.localStorage.setItem(SHOW_TEST_SESSIONS_KEY, 'true')
    resetShowTestSessionsCache()
    expect(loadShowTestSessions()).toBe(true)

    window.localStorage.setItem(SHOW_TEST_SESSIONS_KEY, 'yes')
    resetShowTestSessionsCache()
    expect(loadShowTestSessions()).toBe(false)
  })
})
