import { describe, expect, it } from 'vitest'
import {
  MEMORY_CANONICAL,
  MEMORY_TARGET,
  MEMORY_TURN_BUDGET_CHARS,
  assessTurnLoading,
  classifyMemoryPath,
  memoryTypeOfPath,
  planMemoryMigration,
  typeReachableViaAgentsFiles,
} from './memory-layout'

describe('classifyMemoryPath', () => {
  it('maps OpenClaw bootstrap names and target aliases', () => {
    expect(classifyMemoryPath('USER.md')).toEqual({ type: 'profile', canonical: true })
    expect(classifyMemoryPath('memory/profile.md')).toEqual({ type: 'profile', canonical: false })
    expect(classifyMemoryPath('MEMORY.md')).toEqual({ type: 'facts', canonical: true })
    expect(classifyMemoryPath('memory/facts.md')).toEqual({ type: 'facts', canonical: false })
  })

  it('maps flat and nested episodic days', () => {
    expect(classifyMemoryPath('memory/2030-01-10.md')).toEqual({
      type: 'episodic',
      date: '2030-01-10',
      nested: false,
    })
    expect(classifyMemoryPath('memory/episodic/2030-01-10.md')).toEqual({
      type: 'episodic',
      date: '2030-01-10',
      nested: true,
    })
  })

  it('maps sites, work, artifacts, shared', () => {
    expect(classifyMemoryPath('memory/sites/example.com.md')).toEqual({
      type: 'site',
      id: 'example.com',
    })
    expect(classifyMemoryPath('work/research/brief.md')).toEqual({
      type: 'work',
      task: 'research',
      file: 'brief',
    })
    expect(classifyMemoryPath('artifacts/cache/tmp.bin')).toEqual({
      type: 'artifacts-cache',
      relative: 'tmp.bin',
    })
    expect(memoryTypeOfPath('shared/handoff.md')).toBe('shared')
  })

  it('rejects unrelated paths', () => {
    expect(classifyMemoryPath('AGENTS.md')).toBeNull()
    expect(classifyMemoryPath('memory/dreaming/x.md')).toBeNull()
  })
})

describe('planMemoryMigration', () => {
  it('plans non-destructive copies for missing targets', () => {
    expect(
      planMemoryMigration(['USER.md', 'MEMORY.md', 'memory/2030-01-10.md', 'AGENTS.md']),
    ).toEqual([
      {
        type: 'profile',
        from: MEMORY_CANONICAL.profile,
        to: MEMORY_TARGET.profile,
        action: 'copy-if-missing',
      },
      {
        type: 'facts',
        from: MEMORY_CANONICAL.facts,
        to: MEMORY_TARGET.facts,
        action: 'copy-if-missing',
      },
      {
        type: 'episodic',
        from: 'memory/2030-01-10.md',
        to: 'memory/episodic/2030-01-10.md',
        action: 'copy-if-missing',
      },
    ])
  })

  it('skips when targets already exist', () => {
    expect(
      planMemoryMigration([
        'USER.md',
        'memory/profile.md',
        'MEMORY.md',
        'memory/facts.md',
        'memory/2030-01-10.md',
        'memory/episodic/2030-01-10.md',
      ]),
    ).toEqual([])
  })
})

describe('assessTurnLoading', () => {
  it('warns at 80% and refuses silent truncation when over budget', () => {
    const profile = { name: 'USER.md', content: 'x'.repeat(3_000) }
    const facts = { name: 'MEMORY.md', content: 'y'.repeat(13_500) }
    const mid = assessTurnLoading({ profile, facts })
    expect(mid.warn).toBe(true)
    expect(mid.exceedsBudget).toBe(false)
    expect(mid.warnings.some((line) => /80%|budget/i.test(line) || mid.ratio >= 0.8)).toBe(true)

    const over = assessTurnLoading({
      profile: { name: 'USER.md', content: 'a'.repeat(10_000) },
      facts: { name: 'MEMORY.md', content: 'b'.repeat(11_000) },
    })
    expect(over.totalChars).toBeGreaterThan(MEMORY_TURN_BUDGET_CHARS)
    expect(over.exceedsBudget).toBe(true)
    expect(over.warnings.some((line) => /will not silently truncate/i.test(line))).toBe(true)
  })

  it('flags soft-cap overruns on profile and facts', () => {
    const result = assessTurnLoading({
      profile: { name: 'USER.md', content: 'p'.repeat(5_000) },
      facts: { name: 'MEMORY.md', content: 'f'.repeat(100) },
    })
    expect(result.parts[0]?.overSoftCap).toBe(true)
    expect(result.warnings.some((line) => line.includes('USER.md'))).toBe(true)
  })
})

describe('typeReachableViaAgentsFiles', () => {
  it('marks profile, facts, and episodic as reachable today', () => {
    expect(typeReachableViaAgentsFiles('profile')).toBe(true)
    expect(typeReachableViaAgentsFiles('facts')).toBe(true)
    expect(typeReachableViaAgentsFiles('episodic')).toBe(true)
    expect(typeReachableViaAgentsFiles('artifacts-cache')).toBe(false)
  })
})
