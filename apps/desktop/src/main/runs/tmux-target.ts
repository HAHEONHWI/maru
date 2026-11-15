import type { RunId } from '../../shared/runs'
import type { Tmux } from './tmux'

export const DEFAULT_RUNS_SESSION = 'maru-runs'

const NAME = /^[A-Za-z0-9._-]{1,128}$/

/** A run's tmux window. The window name is the run id (spec 0005). */
export interface TmuxTarget {
  readonly session: string
  readonly window: RunId
}

function isName(value: string): boolean {
  return NAME.test(value) && !value.startsWith('-')
}

/**
 * Parses `tmux_target` content (`session:window`). A missing file falls back
 * to `<defaultSession>:<runId>`. Returns null when the run is not attachable.
 */
export function parseTmuxTarget(
  content: string | null,
  runId: RunId,
  defaultSession: string,
): TmuxTarget | null {
  const parts = (content ?? `${defaultSession}:${runId}`).trim().split(':')
  if (parts.length !== 2) return null
  const [session = '', window = ''] = parts
  if (!isName(session) || window !== runId) return null
  return { session, window: runId }
}

/** `=` makes tmux match the names exactly instead of as prefixes or patterns. */
export function windowArg(target: TmuxTarget): string {
  return `=${target.session}:=${target.window}`
}

export function windowKey(session: string, window: string): string {
  return `${session}\t${window}`
}

/** Every `session<TAB>window` pair tmux has. No tmux or no server means none. */
export async function liveWindows(tmux: Tmux): Promise<Set<string>> {
  const result = await tmux(['list-windows', '-a', '-F', '#{session_name}\t#{window_name}'])
  if (!result.ok) return new Set()
  return new Set(result.stdout.split('\n').filter((line) => line !== ''))
}

export async function isWindowAlive(tmux: Tmux, target: TmuxTarget): Promise<boolean> {
  return (await liveWindows(tmux)).has(windowKey(target.session, target.window))
}
