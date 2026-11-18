/**
 * A long thread mounts its newest rows first and the older ones in small chunks afterwards, so
 * opening a chat with hundreds of messages shows the latest messages and a usable composer at
 * once. After the last chunk the DOM is the same as mounting everything in one go.
 */

/** Rows mounted with the thread. Threads up to this size mount in one go. */
export const FIRST_ROWS = 60

/** Rows kept above the NEW divider in the first mount, so the divider has context around it. */
const ROWS_ABOVE_DIVIDER = 4

const MIN_CHUNK_ROWS = 8
const MAX_CHUNK_ROWS = 80

/** How long one chunk may block the main thread before the next one shrinks. */
export const CHUNK_BUDGET_MS = 24

type Row = { key: string; kind: string }

/** The key of the first row to mount with the thread, or null to mount every row. */
export function firstMountedKey(rows: readonly Row[]): string | null {
  if (rows.length <= FIRST_ROWS) return null
  let start = rows.length - FIRST_ROWS
  // The thread opens scrolled to the NEW divider, so it must be in the first mount.
  const divider = rows.findIndex((row) => row.kind === 'new-divider')
  if (divider >= 0) start = Math.min(start, divider - ROWS_ABOVE_DIVIDER)
  return start > 0 ? (rows[start]?.key ?? null) : null
}

/** Index of the first mounted row. A key that is gone (history was replaced) mounts every row. */
export function mountedStart(rows: readonly Row[], fromKey: string | null): number {
  if (fromKey === null) return 0
  return Math.max(
    0,
    rows.findIndex((row) => row.key === fromKey),
  )
}

/** The first mounted key after `count` more rows are mounted above it; null once all are. */
export function nextMountedKey(
  rows: readonly Row[],
  fromKey: string | null,
  count: number,
): string | null {
  const next = mountedStart(rows, fromKey) - count
  return next > 0 ? (rows[next]?.key ?? null) : null
}

/** Sizes the next chunk from how long the last one took, aiming at the budget. */
export function nextChunkRows(rows: number, elapsedMs: number): number {
  const scaled = elapsedMs > 0 ? Math.round((rows * CHUNK_BUDGET_MS) / elapsedMs) : rows * 2
  return Math.min(MAX_CHUNK_ROWS, Math.max(MIN_CHUNK_ROWS, scaled))
}
