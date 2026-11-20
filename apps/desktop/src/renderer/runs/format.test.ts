import { describe, expect, it } from 'vitest'
import { parseRunId, type RunId, type RunSummary } from '../../shared/runs'
import { formatAgo, formatDuration, runDetail, runElapsed, serverLocationLabel } from './format'

const run = (overrides: Partial<RunSummary>): RunSummary => ({
  id: parseRunId('20261115-1800-alpha') as RunId,
  name: 'alpha',
  state: 'running',
  startedAt: 0,
  endedAt: null,
  lastActivityAt: null,
  lastLine: 'compiling',
  resultFirstLine: null,
  reported: false,
  live: true,
  engine: null,
  ownerSession: null,
  notifyComplete: true,
  ...overrides,
})

describe('formatDuration', () => {
  it.each([
    [0, '0s'],
    [45_000, '45s'],
    [192_000, '3m 12s'],
    [3_720_000, '1h 02m'],
    [2 * 86_400_000 + 3 * 3_600_000, '2d 3h'],
  ])('%d ms → %s', (ms, text) => {
    expect(formatDuration(ms)).toBe(text)
  })
})

describe('formatAgo', () => {
  it.each([
    [2_000, 'just now'],
    [12_000, '12s ago'],
    [180_000, '3m ago'],
    [7_200_000, '2h ago'],
    [3 * 86_400_000, '3d ago'],
  ])('%d ms ago → %s', (ago, text) => {
    expect(formatAgo(1_000_000_000 - ago, 1_000_000_000)).toBe(text)
  })
})

describe('runElapsed', () => {
  it('counts up while running and freezes at the end time once ended', () => {
    expect(runElapsed(run({ startedAt: 1000 }), 61_000)).toBe(60_000)
    const ended = run({ state: 'succeeded', startedAt: 1000, endedAt: 31_000 })
    expect(runElapsed(ended, 99_000)).toBe(30_000)
    expect(runElapsed(run({ state: 'interrupted' }), 99_000)).toBeNull()
  })
})

describe('runDetail', () => {
  it('shows the terminal line while running and the result once ended', () => {
    expect(runDetail(run({ resultFirstLine: 'Done' }))).toBe('compiling')
    expect(runDetail(run({ state: 'succeeded', resultFirstLine: 'Done' }))).toBe('Done')
    expect(runDetail(run({ state: 'failed', resultFirstLine: null }))).toBe('compiling')
  })
})

describe('serverLocationLabel', () => {
  const locations = [
    { id: 'device:p', device: 'p', kind: 'primary' as const, label: 'home-server' },
    { id: 'device:s', device: 's', kind: 'ssh' as const, label: 'Build box' },
  ]

  it('names a server device location, Automatic for none, and a removed one', () => {
    expect(serverLocationLabel(locations, null)).toBe('Automatic')
    expect(serverLocationLabel(locations, 's')).toBe('Build box')
    expect(serverLocationLabel(locations, 'gone')).toBe('Removed device')
  })
})
