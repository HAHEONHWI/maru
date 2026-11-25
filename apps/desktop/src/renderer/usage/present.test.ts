import { describe, expect, it } from 'vitest'
import type { UsageAgentName, UsageListView } from '../../shared/usage'
import { previewUsage, unknownPreview } from './fixture'
import {
  barLabel,
  countdown,
  limitCaption,
  nextResetAt,
  resetsIn,
  sortAgents,
  topLimit,
  updatedLabel,
  windowLabel,
} from './present'

function agent(list: UsageListView, name: UsageAgentName) {
  const found = list.agents.find((item) => item.agent === name)
  if (!found) throw new Error(name)
  return found
}

const NOW = Date.parse('2026-03-10T09:00:00.000Z')

describe('countdown', () => {
  it('shortens a reset and never shows a zero unit', () => {
    const at = (ms: number) => new Date(NOW + ms).toISOString()
    expect(countdown(at(-1), NOW)).toBeNull()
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

describe('barLabel', () => {
  it('names a generic window, a repeated family, and a single model', () => {
    const claude = agent(previewUsage(NOW), 'claude')
    const labels = claude.limits.map((limit) => barLabel(limit, claude.limits))
    expect(labels).toEqual(['5h', 'wk', 'Fable'])
    const anti = agent(previewUsage(NOW), 'antigravity')
    expect(anti.limits.map((limit) => barLabel(limit, anti.limits))).toEqual([
      'Gemini wk',
      'Gemini 5h',
      'Claude/GPT wk',
      'Claude/GPT 5h',
    ])
    const cursor = agent(previewUsage(NOW), 'cursor')
    expect(cursor.limits.map((limit) => barLabel(limit, cursor.limits))).toEqual([
      'Cursor Models',
      'wk',
    ])
    const grok = agent(previewUsage(NOW), 'grok')
    const grokLimit = grok.limits[0]
    if (!grokLimit) throw new Error('missing grok limit')
    expect(barLabel(grokLimit, grok.limits)).toBe('wk')
  })
})

describe('topLimit', () => {
  it('picks the fullest limit and nothing when the agent cannot report', () => {
    expect(topLimit(agent(previewUsage(NOW), 'claude'))?.name).toBe('Fable')
    expect(topLimit(agent(unknownPreview(NOW), 'cursor'))).toBeNull()
  })
})

describe('resetsIn', () => {
  it('names the soonest reset', () => {
    expect(resetsIn(agent(previewUsage(NOW), 'claude').limits, NOW)).toBe('Resets in 3h 22m')
    expect(resetsIn([], NOW)).toBeNull()
  })

  it('rolls a past reset forward by its window and omits one with no window', () => {
    const past = new Date(NOW - 60_000).toISOString()
    const weekly = [{ name: 'Weekly', usedPercent: 0, resetsAt: past, window: 10_080 }]
    const open = [{ name: 'Weekly', usedPercent: 0, resetsAt: past, window: null }]
    expect(nextResetAt(past, 10_080, NOW)).toBe(Date.parse(past) + 10_080 * 60_000)
    expect(resetsIn(weekly, NOW)).toBe('Resets in 7d')
    expect(resetsIn(open, NOW)).toBeNull()
    const openLimit = open[0]
    if (!openLimit) throw new Error('missing limit')
    expect(limitCaption(openLimit, open, NOW)).toBe('Weekly')
    expect(resetsIn(weekly, NOW)).not.toContain('now')
  })
})

describe('limitCaption', () => {
  it('joins the short name and the reset', () => {
    const claude = agent(previewUsage(NOW), 'claude')
    const first = claude.limits[0]
    if (!first) throw new Error('missing limit')
    expect(limitCaption(first, claude.limits, NOW)).toBe('5h · resets in 3h 22m')
  })
})

describe('updatedLabel', () => {
  it('says just now inside a minute and a duration after that', () => {
    expect(updatedLabel(new Date(NOW).toISOString(), NOW)).toBe('Updated just now')
    expect(updatedLabel(new Date(NOW - 5 * 60_000).toISOString(), NOW)).toBe('Updated 5m ago')
    expect(updatedLabel('not-a-date', NOW)).toBe('Updated')
  })
})

describe('sortAgents', () => {
  it('sorts by the fullest limit, by the soonest reset, and by name', () => {
    const agents = previewUsage(NOW).agents
    expect(sortAgents(agents, 'used', NOW).map((item) => item.agent)).toEqual([
      'claude',
      'antigravity',
      'cursor',
      'grok',
      'codex',
    ])
    expect(sortAgents(agents, 'resets', NOW).map((item) => item.agent)).toEqual([
      'antigravity',
      'claude',
      'cursor',
      'grok',
      'codex',
    ])
    expect(sortAgents(agents, 'name', NOW).map((item) => item.agent)).toEqual([
      'antigravity',
      'claude',
      'codex',
      'cursor',
      'grok',
    ])
  })

  it('sorts a past reset by the next window', () => {
    const agents = previewUsage(NOW).agents.map((item) =>
      item.agent === 'codex'
        ? {
            ...item,
            unknown: null,
            limits: [
              {
                name: 'Codex',
                usedPercent: 1,
                resetsAt: new Date(NOW - 60_000).toISOString(),
                window: 300,
              },
            ],
          }
        : item,
    )
    expect(sortAgents(agents, 'resets', NOW).map((item) => item.agent)).toEqual([
      'antigravity',
      'claude',
      'codex',
      'cursor',
      'grok',
    ])
  })

  it('puts an unknown agent last when sorting by used', () => {
    const agents = unknownPreview(NOW).agents
    expect(sortAgents(agents, 'used', NOW).map((item) => item.agent)).toEqual([
      'claude',
      'antigravity',
      'grok',
      'codex',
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
