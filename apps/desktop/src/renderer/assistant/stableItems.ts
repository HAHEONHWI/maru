/**
 * Keeps thread rows referentially stable between renders.
 *
 * The timeline is rebuilt from the store on every change, so each streamed token hands the thread
 * a full list of new row objects even though only the last row differs. Reusing the previous object
 * for a row that did not change lets memoised rows skip their render.
 */

/** How far into a row to compare by value: row → work → steps → the step objects themselves. */
const DEPTH = 3

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false
  const proto: unknown = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

/** Value equality down to `depth` levels; deeper values must be the same reference. */
export function sameValue(a: unknown, b: unknown, depth = DEPTH): boolean {
  if (Object.is(a, b)) return true
  if (depth <= 0) return false
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false
    for (let index = 0; index < a.length; index += 1) {
      if (!sameValue(a[index], b[index], depth - 1)) return false
    }
    return true
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keys = Object.keys(a)
    if (keys.length !== Object.keys(b).length) return false
    for (const key of keys) {
      if (!Object.hasOwn(b, key) || !sameValue(a[key], b[key], depth - 1)) return false
    }
    return true
  }
  return false
}

/**
 * Returns `next` with every row that equals the row of the same key in `previous` replaced by
 * that previous object. Returns `previous` itself when nothing changed at all.
 */
export function reuseItems<T extends { key: string }>(previous: readonly T[], next: T[]): T[] {
  if (previous.length === 0) return next
  const byKey = new Map<string, T>()
  for (const item of previous) byKey.set(item.key, item)
  let changed = previous.length !== next.length
  const out = next.map((item, index) => {
    const before = byKey.get(item.key)
    const kept = before !== undefined && sameValue(before, item) ? before : item
    if (kept !== previous[index]) changed = true
    return kept
  })
  return changed ? out : (previous as T[])
}

/** Returns `previous` when both lists hold the same values in the same order. */
export function reuseList<T>(previous: readonly T[], next: T[]): T[] {
  return sameValue(previous, next, 1) ? (previous as T[]) : next
}
