import { mkdir, mkdtemp, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { applyCleanup } from './apply'
import { refuseRun, refuseWorktree, type GitRunner } from './safety'
import { scanCleanup } from './scan'
import { CLEANUP_DEFAULTS } from '../../shared/cleanup'

const cleanups: string[] = []

afterEach(async () => {
  const { rm } = await import('node:fs/promises')
  for (const dir of cleanups.splice(0)) await rm(dir, { recursive: true, force: true })
})

async function tempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  cleanups.push(dir)
  return dir
}

describe('refuseWorktree', () => {
  it('refuses a dirty worktree', async () => {
    const git: GitRunner = async (args) => {
      if (args[0] === 'status') return { ok: true, stdout: ' M README.md\n' }
      return { ok: true, stdout: '' }
    }
    expect(await refuseWorktree('/tmp/test-box', git)).toBe('dirty-worktree')
  })

  it('refuses when there is no upstream', async () => {
    const git: GitRunner = async (args) => {
      if (args[0] === 'status') return { ok: true, stdout: '' }
      if (args[0] === 'rev-parse') return { ok: false, stdout: 'fatal: no upstream\n' }
      return { ok: true, stdout: '' }
    }
    expect(await refuseWorktree('/tmp/test-box', git)).toBe('no-upstream')
  })

  it('refuses unpushed commits', async () => {
    const git: GitRunner = async (args) => {
      if (args[0] === 'status') return { ok: true, stdout: '' }
      if (args[0] === 'rev-parse') return { ok: true, stdout: 'origin/main\n' }
      if (args[0] === 'rev-list') return { ok: true, stdout: '2\n' }
      return { ok: true, stdout: '' }
    }
    expect(await refuseWorktree('/tmp/test-box', git)).toBe('unpushed-commits')
  })

  it('allows a clean worktree that matches its upstream', async () => {
    const git: GitRunner = async (args) => {
      if (args[0] === 'status') return { ok: true, stdout: '' }
      if (args[0] === 'rev-parse') return { ok: true, stdout: 'origin/main\n' }
      if (args[0] === 'rev-list') return { ok: true, stdout: '0\n' }
      return { ok: true, stdout: '' }
    }
    expect(await refuseWorktree('/tmp/test-box', git)).toBeNull()
  })
})

describe('refuseRun', () => {
  it('refuses running runs and allows finished ones', () => {
    expect(refuseRun('running')).toBe('running-run')
    expect(refuseRun('succeeded')).toBeNull()
    expect(refuseRun('failed')).toBeNull()
    expect(refuseRun('stopped')).toBeNull()
    expect(refuseRun('interrupted')).toBeNull()
  })
})

describe('scanCleanup safety', () => {
  it('marks a dirty worktree and a running run as refused, and apply will not delete them', async () => {
    const root = await tempDir('maru-cleanup-')
    const repo = join(root, 'repo')
    const worktree = join(repo, '.claude', 'worktrees', 'feature-a')
    await mkdir(worktree, { recursive: true })
    await writeFile(join(worktree, 'note.txt'), 'x')
    // Old enough for the age rule on any day the test runs, so only the rule under test may refuse an item.
    const longAgo = new Date('2026-11-01T00:00:00.000Z')
    await utimes(worktree, longAgo, longAgo)

    const runsRoot = join(root, 'runs')
    const running = join(runsRoot, '20261116-0900-live-job')
    await mkdir(running, { recursive: true })
    await writeFile(join(running, 'started_at'), '2026-11-16T00:00:00.000Z\n')

    const finished = join(runsRoot, '20261101-0900-old-job')
    await mkdir(finished, { recursive: true })
    await writeFile(join(finished, 'started_at'), '2026-11-01T00:00:00.000Z\n')
    await writeFile(join(finished, 'ended_at'), '2026-11-01T01:00:00.000Z\n')
    await writeFile(join(finished, 'result.md'), 'done\n')
    await utimes(finished, longAgo, longAgo)
    const now = Date.parse('2026-12-01T00:00:00.000Z')

    const git: GitRunner = async (args, cwd) => {
      if (cwd !== worktree) return { ok: false, stdout: '' }
      if (args[0] === 'status') return { ok: true, stdout: ' M note.txt\n' }
      return { ok: true, stdout: '' }
    }

    const plan = await scanCleanup({
      runsRoot,
      worktreeRoots: [repo],
      settings: { ...CLEANUP_DEFAULTS, maxAgeDays: 7 },
      now: () => now,
      git,
      listTmuxWindows: async () => ['20261116-0900-live-job'],
    })

    const dirty = plan.items.find((item) => item.path === worktree)
    const liveRun = plan.items.find((item) => item.path === running)
    const oldRun = plan.items.find((item) => item.path === finished)

    expect(dirty?.refuse).toBe('dirty-worktree')
    expect(liveRun?.refuse).toBe('running-run')
    expect(oldRun?.refuse).toBeNull()
    expect(dirty && liveRun && oldRun).toBeTruthy()
    if (!dirty || !liveRun || !oldRun) return

    const blocked = await applyCleanup(plan, plan.scannedAt, [dirty.id, liveRun.id, oldRun.id])
    expect(blocked.ok).toBe(false)
    if (!blocked.ok) expect(blocked.reason).toMatch(/Refused/)

    const onlySafe = await applyCleanup(plan, plan.scannedAt, [oldRun.id])
    expect(onlySafe).toEqual({
      ok: true,
      removed: [finished],
      bytes: expect.any(Number),
    })
    await expect(import('node:fs/promises').then((fs) => fs.access(finished))).rejects.toThrow()
    await expect(
      import('node:fs/promises').then((fs) => fs.access(running)),
    ).resolves.toBeUndefined()
    await expect(
      import('node:fs/promises').then((fs) => fs.access(worktree)),
    ).resolves.toBeUndefined()
  })

  it('refuses unpushed worktrees during scan', async () => {
    const root = await tempDir('maru-cleanup-unpushed-')
    const repo = join(root, 'repo')
    const worktree = join(repo, '.claude', 'worktrees', 'branch-b')
    await mkdir(worktree, { recursive: true })
    await writeFile(join(worktree, 'a.txt'), 'a')

    const git: GitRunner = async (args) => {
      if (args[0] === 'status') return { ok: true, stdout: '' }
      if (args[0] === 'rev-parse') return { ok: true, stdout: 'origin/main\n' }
      if (args[0] === 'rev-list') return { ok: true, stdout: '3\n' }
      return { ok: true, stdout: '' }
    }

    const plan = await scanCleanup({
      runsRoot: join(root, 'runs'),
      worktreeRoots: [repo],
      settings: { ...CLEANUP_DEFAULTS, maxAgeDays: 1 },
      now: () => Date.parse('2026-12-01T00:00:00.000Z'),
      git,
    })
    expect(plan.items.find((item) => item.path === worktree)?.refuse).toBe('unpushed-commits')
  })
})
