const rings = new Map<string, number>()

export function rememberUsageRing(key: string, used: number | null): void {
  if (typeof used !== 'number' || !Number.isFinite(used)) return
  rings.set(key, clamp(used))
}

export function usageRingFor(key: string, live: number | null, fresh: boolean): number | null {
  if (typeof live === 'number' && Number.isFinite(live)) {
    const used = clamp(live)
    if (fresh) rings.set(key, used)
    return used
  }
  return rings.get(key) ?? null
}

export function forgetUsageRing(key: string): void {
  rings.delete(key)
}

export function clearUsageRings(): void {
  rings.clear()
}

function clamp(used: number): number {
  if (used <= 0) return 0
  if (used >= 1) return 1
  return used
}
