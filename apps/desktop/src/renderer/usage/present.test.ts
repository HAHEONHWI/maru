import { describe, expect, it } from 'vitest'
import type { UsageAgentName, UsageListView } from '../../shared/usage'
import { previewUsage, unknownPreview } from './fixture'
import { countdown, headline, sortAgents, windowLabel } from './present'

function agent(list: UsageListView, name: UsageAgentName) {
  const found = list.agents.find((item) => item.agent === name)
  if (!found) throw new Error(name)
  return found
}

const NOW = Date.parse('2026-03-10T09:00:00.000Z')

describe('countdown', () => {
  it('shortens a reset and never shows a zero unit', () => {
    const at = (ms: number) => new Date(NOW + ms).toISOString()
    expect(countdown(at(-1), NOW)).toBe('now')
    expect(countdown(at(30_000), NOW)).toBe('<1m')
    expect(countdown(at(5 * 60_000), NOW)).toBe('5m')
    expect(countdown(at(2 * 60 * 60_000), NOW)).toBe('2h')
    expect(countdown(at((2 * 60 + 5) * 60_000), NOW)).toBe('2h 5m')
    expect(countdown(at(3 * 24 * 60 * 60_000), NOW)).toBe('3d')
    expect(countdown(at((3 * 24 + 4) * 60 * 60_000), NOW)).toBe('3d 4h')
    expect(countdown(at((3 * 24 + 4) * 60 * 60_000 - 1000), NOW)).toBe('3d 4h')
    expect(countdown(at((6 * 24 + 19) * 60 * 60_000 - 1000), NOW)).toBe('6d 19h')
    expect(countdown(at((3 * 24 + 3) * 60 * 60_000 + 20 * 60_000), NOW)).toBe('3d 3h')
    expect(countdown(null, NOW)).toBeNull()
    expect(countdown('not-a-date', NOW)).toBeNull()
  })
})

describe('headline', () => {
  it('uses the generic limit for the bar and a hotter named limit for the callout', () => {
    const line = headline(agent(previewUsage(NOW), 'claude'), NOW)
    expect(line).toMatchObject({
      percent: 55,
      warn: false,
      callout: 'Fable 96%',
      chip: '96% Fable',
    })
    expect(line?.meter.name).toBe('All models')
  })

  it('counts down when no named limit is hotter than the bar', () => {
    const preview = previewUsage(NOW)
    expect(headline(agent(preview, 'cursor'), NOW)?.callout).toBe('6d 19h')
    expect(headline(agent(preview, 'cursor'), NOW)?.chip).toBe('18% 6d 19h')
    expect(headline(agent(preview, 'grok'), NOW)?.chip).toBe('17% 6d 19h')
    expect(headline(agent(preview, 'antigravity'), NOW)).toMatchObject({
      percent: 13,
      warn: false,
      callout: '1d 4h',
      chip: '13% 1d 4h',
    })
  })

  it('has no bar when the agent cannot report usage', () => {
    expect(headline(agent(unknownPreview(NOW), 'cursor'), NOW)).toBeNull()
  })

  it('keeps a reported zero as a real figure', () => {
    const grok = {
      ...agent(previewUsage(NOW), 'grok'),
      limits: [{ name: 'Grok', usedPercent: 0, resetsAt: null, window: 300 }],
    }
    expect(headline(grok, NOW)).toMatchObject({
      percent: 0,
      warn: false,
      callout: 'Grok',
      chip: '0%',
    })
  })
})

describe('sortAgents', () => {
  it('sorts by the fullest limit, by the soonest reset, and by name', () => {
    const agents = previewUsage(NOW).agents
    expect(sortAgents(agents, 'used').map((agent) => agent.agent)).toEqual([
      'claude',
      'cursor',
      'grok',
      'antigravity',
    ])
    expect(sortAgents(agents, 'resets').map((agent) => agent.agent)).toEqual([
      'antigravity',
      'cursor',
      'grok',
      'claude',
    ])
    expect(sortAgents(agents, 'name').map((agent) => agent.agent)).toEqual([
      'antigravity',
      'claude',
      'cursor',
      'grok',
    ])
  })

  it('puts an unknown agent last when sorting by used', () => {
    const agents = unknownPreview(NOW).agents
    expect(sortAgents(agents, 'used').map((agent) => agent.agent)).toEqual([
      'claude',
      'grok',
      'antigravity',
      'cursor',
    ])
  })
})

describe('windowLabel', () => {
  it('names the windows the CLIs report', () => {
    expect(windowLabel(300)).toBe('5-hour')
    expect(windowLabel(1_440)).toBe('daily')
    expect(windowLabel(10_080)).toBe('weekly')
    expect(windowLabel(20_160)).toBe('2-week')
    expect(windowLabel(90)).toBe('90 min')
    expect(windowLabel(null)).toBeNull()
  })
})
