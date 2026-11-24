import type { UsageListView } from '../../shared/usage'

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR

function iso(now: number, offset: number): string {
  return new Date(now + offset).toISOString()
}

/** Synthetic preview for fake mode and tests. Not a reading from a signed-in account. */
export function previewUsage(now: number): UsageListView {
  const checkedAt = new Date(now).toISOString()
  const week = iso(now, 6 * DAY + 19 * HOUR)
  const claudeReset = iso(now, 8 * DAY)
  const soon = iso(now, DAY + 4 * HOUR)
  const agent = {
    device: 'This device',
    checkedAt,
  }
  return {
    checkedAt,
    agents: [
      {
        ...agent,
        agent: 'claude',
        plan: 'Team',
        unknown: null,
        limits: [
          { name: 'All models', usedPercent: 55, resetsAt: claudeReset, window: 10_080 },
          { name: 'Fable', usedPercent: 96, resetsAt: claudeReset, window: 10_080 },
        ],
      },
      {
        ...agent,
        agent: 'cursor',
        plan: 'Unified Ultra',
        unknown: null,
        limits: [{ name: 'Cursor', usedPercent: 18, resetsAt: week, window: null }],
      },
      {
        ...agent,
        agent: 'grok',
        plan: null,
        unknown: null,
        limits: [{ name: 'Grok', usedPercent: 17, resetsAt: week, window: null }],
      },
      {
        ...agent,
        agent: 'antigravity',
        plan: null,
        unknown: null,
        limits: [{ name: 'Gemini', usedPercent: 13, resetsAt: soon, window: 1_440 }],
      },
    ],
  }
}

/** The same preview, with one agent that has no usage source. */
export function unknownPreview(now: number): UsageListView {
  const base = previewUsage(now)
  return {
    ...base,
    agents: base.agents.map((agent) =>
      agent.agent === 'cursor'
        ? { ...agent, limits: [], unknown: 'Cursor CLI reports no usage' }
        : agent,
    ),
  }
}

export function readFakeUsage(search: string, now: number): UsageListView | null {
  const params = new URLSearchParams(search)
  if (params.get('fake') !== '1') return null
  return params.get('fakeUsage') === 'unknown' ? unknownPreview(now) : previewUsage(now)
}
