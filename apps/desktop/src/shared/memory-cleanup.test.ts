import { describe, expect, it } from 'vitest'
import { planMemoryCleanup, retentionCutoffMs } from './memory-cleanup'

describe('retentionCutoffMs', () => {
  it('returns null for never', () => {
    expect(retentionCutoffMs('never', 1_000_000)).toBeNull()
  })

  it('returns a cutoff for 30 and 90 days', () => {
    const now = Date.UTC(2030, 0, 31)
    expect(retentionCutoffMs('30', now)).toBe(now - 30 * 24 * 60 * 60 * 1000)
    expect(retentionCutoffMs('90', now)).toBe(now - 90 * 24 * 60 * 60 * 1000)
  })
})

describe('planMemoryCleanup', () => {
  const now = Date.UTC(2030, 5, 1)

  it('clears old cache and oversized logs, never code or facts', () => {
    const plan = planMemoryCleanup({
      agentId: 'chief',
      nowMs: now,
      retention: 'never',
      dreamingReady: true,
      files: [
        {
          name: 'MEMORY.md',
          type: 'facts',
          size: 100,
          updatedAtMs: now - 200 * 24 * 60 * 60 * 1000,
        },
        {
          name: 'artifacts/code/app.ts',
          type: 'artifacts-code',
          size: 9_000_000,
          updatedAtMs: now - 200 * 24 * 60 * 60 * 1000,
        },
        {
          name: 'artifacts/cache/old.bin',
          type: 'artifacts-cache',
          size: 10,
          updatedAtMs: now - 10 * 24 * 60 * 60 * 1000,
        },
        {
          name: 'artifacts/logs/old.log',
          type: 'artifacts-logs',
          size: 10,
          updatedAtMs: now - 20 * 24 * 60 * 60 * 1000,
        },
      ],
    })
    const cleared = plan.actions
      .filter((action) => action.kind === 'clear')
      .map((action) => action.name)
    expect(cleared).toContain('artifacts/cache/old.bin')
    expect(cleared).toContain('artifacts/logs/old.log')
    expect(cleared).not.toContain('MEMORY.md')
    expect(cleared).not.toContain('artifacts/code/app.ts')
    expect(plan.protectedSkipped).toEqual(
      expect.arrayContaining(['MEMORY.md', 'artifacts/code/app.ts']),
    )
  })

  it('defers episodic retention until dreaming is ready', () => {
    const deferred = planMemoryCleanup({
      agentId: 'chief',
      nowMs: now,
      retention: '30',
      dreamingReady: false,
      files: [
        {
          name: 'memory/2029-01-01.md',
          type: 'episodic',
          size: 20,
          updatedAtMs: now - 60 * 24 * 60 * 60 * 1000,
        },
      ],
    })
    expect(deferred.actions.some((action) => action.kind === 'report')).toBe(true)
    expect(deferred.actions.some((action) => action.kind === 'clear')).toBe(false)

    const ready = planMemoryCleanup({
      agentId: 'chief',
      nowMs: now,
      retention: '30',
      dreamingReady: true,
      files: [
        {
          name: 'memory/2029-01-01.md',
          type: 'episodic',
          size: 20,
          updatedAtMs: now - 60 * 24 * 60 * 60 * 1000,
        },
      ],
    })
    expect(
      ready.actions.some(
        (action) => action.kind === 'clear' && action.name === 'memory/2029-01-01.md',
      ),
    ).toBe(true)
  })

  it('asks before acting when the bot exceeds the warn threshold', () => {
    const plan = planMemoryCleanup({
      agentId: 'chief',
      nowMs: now,
      retention: 'never',
      thresholds: {
        cacheMaxBytes: 100,
        cacheUnusedDays: 7,
        logsMaxBytes: 100,
        logsKeepDays: 14,
        logsGzipAfterDays: 2,
        botWarnBytes: 50,
      },
      files: [
        {
          name: 'artifacts/cache/big.bin',
          type: 'artifacts-cache',
          size: 80,
          updatedAtMs: now,
        },
      ],
    })
    expect(plan.actions.some((action) => action.kind === 'ask')).toBe(true)
  })
})
