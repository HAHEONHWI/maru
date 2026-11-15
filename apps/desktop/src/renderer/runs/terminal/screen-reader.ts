export const ANNOUNCE_MAX_LINES = 10

/**
 * Lines of the current screen that were not on the previous one. Comparing
 * as a set tolerates scrolling, at the cost of not repeating a duplicate line.
 */
export function newLines(previous: readonly string[], current: readonly string[]): string[] {
  const seen = new Set(previous.map((line) => line.trim()))
  return current
    .map((line) => line.trim())
    .filter((line) => line !== '' && !seen.has(line))
    .slice(-ANNOUNCE_MAX_LINES)
}
