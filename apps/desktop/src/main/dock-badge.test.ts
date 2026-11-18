import { describe, expect, it } from 'vitest'
import { createDockBadge } from './dock-badge'

describe('createDockBadge', () => {
  it('shows the sum of unread replies and pending approvals', () => {
    const shown: number[] = []
    const badge = createDockBadge((count) => shown.push(count))

    badge.set('approvals', 2)
    badge.set('unread', 3)
    badge.set('unread', 0)

    expect(shown).toEqual([2, 5, 2])
  })

  it('leaves the badge alone when the total does not change', () => {
    const shown: number[] = []
    const badge = createDockBadge((count) => shown.push(count))

    badge.set('unread', 1)
    badge.set('unread', 1)
    badge.set('approvals', 0)

    expect(shown).toEqual([1])
  })
})
