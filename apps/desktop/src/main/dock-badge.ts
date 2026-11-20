/** Each part of the app that counts something for the Dock badge. */
export type DockBadgeSource = 'approvals' | 'unread' | 'server-unread'

export type DockBadge = {
  set(source: DockBadgeSource, count: number): void
}

/** The single owner of the app badge: it shows the sum of every source's count. */
export function createDockBadge(show: (count: number) => void): DockBadge {
  const counts = new Map<DockBadgeSource, number>()
  let shown: number | null = null
  return {
    set(source, count) {
      counts.set(source, count)
      const total = [...counts.values()].reduce((sum, value) => sum + value, 0)
      if (total === shown) return
      shown = total
      show(total)
    },
  }
}
