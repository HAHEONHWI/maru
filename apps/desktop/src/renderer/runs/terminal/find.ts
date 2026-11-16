/** One match inside the terminal buffer (absolute line index). */
export interface FindMatch {
  readonly line: number
  readonly column: number
  readonly length: number
}

export interface FindSnapshot {
  readonly matches: readonly FindMatch[]
  readonly activeIndex: number
}

/** Collect case-insensitive matches across every buffer line, including scrollback. */
export function findMatches(lines: readonly string[], query: string): FindMatch[] {
  const needle = query.trim()
  if (!needle) return []
  const lower = needle.toLowerCase()
  const matches: FindMatch[] = []
  for (let line = 0; line < lines.length; line++) {
    const text = lines[line] ?? ''
    const haystack = text.toLowerCase()
    let from = 0
    while (from <= haystack.length - lower.length) {
      const column = haystack.indexOf(lower, from)
      if (column < 0) break
      matches.push({ line, column, length: needle.length })
      from = column + Math.max(needle.length, 1)
    }
  }
  return matches
}

/** Move the active match by `step`, wrapping. Empty results stay at -1. */
export function stepMatch(count: number, activeIndex: number, step: 1 | -1): number {
  if (count === 0) return -1
  if (activeIndex < 0) return step === 1 ? 0 : count - 1
  return (activeIndex + step + count) % count
}

/** Visible counter and polite screen-reader line for the current find result. */
export function findStatus(
  count: number,
  activeIndex: number,
  query: string,
): {
  readonly label: string
  readonly announcement: string
} {
  const needle = query.trim()
  if (!needle) {
    return { label: '', announcement: '' }
  }
  if (count === 0) {
    return { label: 'No matches', announcement: 'No matches' }
  }
  const n = activeIndex < 0 ? 1 : activeIndex + 1
  const label = `${n} of ${count}`
  return {
    label,
    announcement: count === 1 ? '1 match' : `Match ${n} of ${count}`,
  }
}

/**
 * Terminal.viewportY is lines scrolled up from the bottom (0 = live edge,
 * scrollbackLength = top). Absolute buffer line 0 is the oldest scrollback.
 * scrollToLine's JSDoc has this backwards; the implementation matches here.
 */
export function viewportYForLine(scrollbackLength: number, line: number): number {
  return Math.max(0, Math.min(scrollbackLength, scrollbackLength - line))
}

/** Viewport-relative row for `select()` after scrolling with {@link viewportYForLine}. */
export function viewportRowForLine(
  scrollbackLength: number,
  rows: number,
  line: number,
  viewportY: number,
): number {
  const top = scrollbackLength - viewportY
  return Math.max(0, Math.min(rows - 1, line - top))
}
