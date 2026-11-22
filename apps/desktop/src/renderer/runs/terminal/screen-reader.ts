export const ANNOUNCE_MAX_LINES = 10

export function newLines(previous: readonly string[], current: readonly string[]): string[] {
  const seen = new Set(previous.map((line) => line.trim()))
  return current
    .map((line) => line.trim())
    .filter((line) => line !== '' && !seen.has(line))
    .slice(-ANNOUNCE_MAX_LINES)
}
