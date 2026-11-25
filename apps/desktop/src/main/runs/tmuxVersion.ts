import type { RunsSource } from '@chaeyn/maru-runner'

export type TmuxVersionSource = Pick<RunsSource, 'location' | 'tmux'>

/**
 * `tmux -V` is only for a log line. One lookup per location, started when a
 * terminal opens, so the open can return before it finishes.
 */
export function createTmuxVersionCache(): {
  version(source: TmuxVersionSource): Promise<string>
} {
  const cache = new Map<string, Promise<string>>()
  return {
    version(source) {
      const id = source.location.id
      const cached = cache.get(id)
      if (cached) return cached
      const pending = source.tmux(['-V']).then((result) => {
        if (!result.ok) return `failed: ${result.error ?? 'no detail'}`
        const text = result.stdout.trim()
        return text === '' ? 'unknown' : text
      })
      cache.set(id, pending)
      return pending
    },
  }
}
