export const FIRST_ROWS = 60

const ROWS_ABOVE_DIVIDER = 4

const MIN_CHUNK_ROWS = 8
const MAX_CHUNK_ROWS = 80

export const CHUNK_BUDGET_MS = 24

type Row = { key: string; kind: string }

export function firstMountedKey(rows: readonly Row[]): string | null {
  if (rows.length <= FIRST_ROWS) return null
  let start = rows.length - FIRST_ROWS
  const divider = rows.findIndex((row) => row.kind === 'new-divider')
  if (divider >= 0) start = Math.min(start, divider - ROWS_ABOVE_DIVIDER)
  return start > 0 ? (rows[start]?.key ?? null) : null
}

export function mountedStart(rows: readonly Row[], fromKey: string | null): number {
  if (fromKey === null) return 0
  return Math.max(
    0,
    rows.findIndex((row) => row.key === fromKey),
  )
}

export function nextMountedKey(
  rows: readonly Row[],
  fromKey: string | null,
  count: number,
): string | null {
  const next = mountedStart(rows, fromKey) - count
  return next > 0 ? (rows[next]?.key ?? null) : null
}

export function nextChunkRows(rows: number, elapsedMs: number): number {
  const scaled = elapsedMs > 0 ? Math.round((rows * CHUNK_BUDGET_MS) / elapsedMs) : rows * 2
  return Math.min(MAX_CHUNK_ROWS, Math.max(MIN_CHUNK_ROWS, scaled))
}
