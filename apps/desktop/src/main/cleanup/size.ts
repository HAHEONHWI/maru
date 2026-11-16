import { lstat, readdir } from 'node:fs/promises'
import { join } from 'node:path'

/** Best-effort recursive byte size. Symlinks count as themselves, not targets. */
export async function directoryBytes(root: string): Promise<number> {
  let total = 0
  const stack = [root]
  while (stack.length > 0) {
    const current = stack.pop()
    if (!current) break
    let entries
    try {
      entries = await readdir(current, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      const path = join(current, entry.name)
      try {
        if (entry.isSymbolicLink()) {
          const stats = await lstat(path)
          total += stats.size
        } else if (entry.isDirectory()) {
          stack.push(path)
        } else if (entry.isFile()) {
          const stats = await lstat(path)
          total += stats.size
        }
      } catch {
        // Skip unreadable entries; the listing still shows what we could measure.
      }
    }
  }
  return total
}

export function ageDays(mtimeMs: number, nowMs: number): number {
  return Math.max(0, (nowMs - mtimeMs) / (24 * 60 * 60 * 1000))
}
