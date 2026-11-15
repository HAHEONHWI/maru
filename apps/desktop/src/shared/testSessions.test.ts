import { describe, expect, it } from 'vitest'
import { filterSessionList, isTestSessionKey } from './testSessions'

describe('isTestSessionKey', () => {
  it('matches maru-test, maru-brief-test, and cron markers', () => {
    expect(isTestSessionKey('agent:chief:maru-test-approvals')).toBe(true)
    expect(isTestSessionKey('agent:brief:maru-brief-test-1')).toBe(true)
    expect(isTestSessionKey('agent:brief:cron:morning')).toBe(true)
  })

  it('leaves ordinary chat keys visible', () => {
    expect(isTestSessionKey('agent:chief:maru-1710000000000abc')).toBe(false)
    expect(isTestSessionKey('agent:chief:main')).toBe(false)
    expect(isTestSessionKey('agent:brief:briefing:daily')).toBe(false)
  })
})

describe('filterSessionList', () => {
  const sessions = [
    { key: 'agent:chief:main' },
    { key: 'agent:chief:maru-test-smoke' },
    { key: 'agent:brief:maru-brief-test-x' },
    { key: 'agent:brief:cron:job-1' },
  ]

  it('hides test keys by default and keeps the open session', () => {
    expect(
      filterSessionList(sessions, {
        showTestSessions: false,
        openSessionKey: 'agent:chief:maru-test-smoke',
      }).map((session) => session.key),
    ).toEqual(['agent:chief:main', 'agent:chief:maru-test-smoke'])
  })

  it('returns the full list when the toggle is on', () => {
    expect(
      filterSessionList(sessions, { showTestSessions: true }).map((session) => session.key),
    ).toEqual(sessions.map((session) => session.key))
  })

  it('hides every test key when none is open', () => {
    expect(
      filterSessionList(sessions, { showTestSessions: false, openSessionKey: null }).map(
        (session) => session.key,
      ),
    ).toEqual(['agent:chief:main'])
  })
})
