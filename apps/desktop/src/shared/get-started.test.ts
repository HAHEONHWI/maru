import { describe, expect, it } from 'vitest'
import {
  closedGetStarted,
  firstGetStarted,
  GET_STARTED_OPEN,
  GET_STARTED_UNSEEN,
  getStartedComplete,
  getStartedShown,
  getStartedSteps,
  normalizeGetStarted,
} from './get-started'

describe('get started prefs', () => {
  it('reads a missing or empty record as never seen', () => {
    expect(normalizeGetStarted(undefined)).toEqual(GET_STARTED_UNSEEN)
    expect(normalizeGetStarted('closed')).toEqual(GET_STARTED_UNSEEN)
    expect(normalizeGetStarted({})).toEqual(GET_STARTED_UNSEEN)
    expect(normalizeGetStarted({ flowVersion: 1, closedAt: null, outcome: null })).toEqual(
      GET_STARTED_OPEN,
    )
  })

  it('keeps a closed flow closed when one field is damaged', () => {
    expect(normalizeGetStarted({ closedAt: 'soon', outcome: 'completed' })).toEqual({
      flowVersion: 1,
      closedAt: 1,
      outcome: 'completed',
    })
    expect(normalizeGetStarted({ closedAt: 42, outcome: 'gone' })).toEqual({
      flowVersion: 1,
      closedAt: 42,
      outcome: 'dismissed',
    })
  })

  it('skips the flow on an install that already has a server', () => {
    expect(firstGetStarted(false, 5)).toEqual(GET_STARTED_OPEN)
    expect(firstGetStarted(true, 5)).toEqual(closedGetStarted('completed', 5))
  })

  it('shows only an open flow', () => {
    expect(getStartedShown(null)).toBe(false)
    expect(getStartedShown(GET_STARTED_OPEN)).toBe(true)
    expect(getStartedShown(closedGetStarted('dismissed', 5))).toBe(false)
  })
})

describe('get started steps', () => {
  it('starts on the server step and leaves the rest for later', () => {
    const steps = getStartedSteps({ server: { kind: 'off' }, accounts: [], bots: 0 })
    expect(steps.map((step) => [step.id, step.state])).toEqual([
      ['server', 'current'],
      ['account', 'waiting'],
      ['bot', 'waiting'],
    ])
    expect(getStartedComplete(steps)).toBe(false)
  })

  it('moves to the account step once the server is connected', () => {
    const steps = getStartedSteps({
      server: { kind: 'connected' },
      accounts: [{ label: 'Claude', tone: 'warn' }],
      bots: 0,
    })
    expect(steps.map((step) => step.state)).toEqual(['done', 'current', 'waiting'])
    expect(steps[1]?.detail).toBe('Claude is added. Finish signing in to use it.')
  })

  it('skips ahead to the first step that is not done', () => {
    const steps = getStartedSteps({
      server: { kind: 'refused', code: 'revoked', reason: 'This device was revoked.' },
      accounts: [{ label: 'OpenAI API key', tone: 'ok' }],
      bots: 1,
    })
    expect(steps.map((step) => step.state)).toEqual(['current', 'done', 'done'])
    expect(steps[0]?.detail).toBe('This device was revoked.')
  })

  it('is complete when all three are done', () => {
    const steps = getStartedSteps({
      server: { kind: 'connected' },
      accounts: [
        { label: 'Claude', tone: 'muted' },
        { label: 'ChatGPT', tone: 'ok' },
      ],
      bots: 2,
    })
    expect(getStartedComplete(steps)).toBe(true)
    expect(steps[1]?.detail).toBe('ChatGPT is ready.')
  })
})
