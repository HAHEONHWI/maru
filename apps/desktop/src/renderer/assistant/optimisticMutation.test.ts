import { afterEach, describe, expect, it, vi } from 'vitest'
import { runOptimisticMutation } from './optimisticMutation'
import { listToasts, resetToasts } from './toasts'

afterEach(() => {
  resetToasts()
})

describe('runOptimisticMutation', () => {
  it('keeps the apply on success', async () => {
    const rollback = vi.fn()
    let value = 0
    const ok = await runOptimisticMutation({
      failureLabel: "Couldn't save",
      apply() {
        value = 1
        return 0
      },
      rollback,
      commit: async () => ({ ok: true as const }),
    })
    expect(ok).toBe(true)
    expect(value).toBe(1)
    expect(rollback).not.toHaveBeenCalled()
    expect(listToasts()).toHaveLength(0)
  })

  it('rolls back and toasts with Retry on failure', async () => {
    let value = 0
    const ok = await runOptimisticMutation({
      failureLabel: "Couldn't delete Research",
      apply() {
        value = 1
        return 0
      },
      rollback(snapshot) {
        value = snapshot
      },
      commit: async () => ({ ok: false as const, error: 'missing scope operator.admin' }),
    })
    expect(ok).toBe(false)
    expect(value).toBe(0)
    const toasts = listToasts()
    expect(toasts).toHaveLength(1)
    expect(toasts[0]?.message).toContain("Couldn't delete Research")
    expect(toasts[0]?.message).toContain('missing scope operator.admin')
    expect(toasts[0]?.action?.label).toBe('Retry')
  })

  it('Retry re-runs the mutation', async () => {
    const commit = vi
      .fn()
      .mockResolvedValueOnce({ ok: false as const, error: 'offline' })
      .mockResolvedValueOnce({ ok: true as const })
    let value = 0
    await runOptimisticMutation({
      failureLabel: "Couldn't update",
      apply() {
        value += 1
        return value - 1
      },
      rollback(snapshot) {
        value = snapshot
      },
      commit,
    })
    expect(value).toBe(0)
    listToasts()[0]?.action?.run()
    await vi.waitFor(() => expect(commit).toHaveBeenCalledTimes(2))
    await vi.waitFor(() => expect(value).toBe(1))
  })
})
