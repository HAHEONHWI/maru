import { execFile } from 'node:child_process'

export type TmuxResult =
  | { readonly ok: true; readonly stdout: string }
  /** `error` is the exit code or spawn error and tmux's stderr, for the main log. */
  | { readonly ok: false; readonly error?: string; readonly unanswered?: true }

/** Runs one tmux command. Arguments go to tmux as argv, never through a shell. */
export type Tmux = (args: readonly string[]) => Promise<TmuxResult>

/**
 * `-u` before every tmux command Maru parses or attaches with. An app started
 * from the Dock or Finder has no LANG or LC_*, and a tmux client without a
 * UTF-8 locale prints control characters as `_`, so the tabs in `-F` output
 * never split and every terminal and run window drops from the lists.
 */
export const TMUX_UTF8 = '-u'

const ERROR_MAX_CHARS = 300

/** `env` is read on each call, so a PATH resolved later still applies. */
export function createTmux(env: NodeJS.ProcessEnv = process.env, timeoutMs = 5000): Tmux {
  return (args) =>
    new Promise((resolve) => {
      execFile(
        'tmux',
        [TMUX_UTF8, ...args],
        { timeout: timeoutMs, encoding: 'utf8', env },
        (error, stdout, stderr) => {
          if (!error) return resolve({ ok: true, stdout })
          const code = (error as NodeJS.ErrnoException).code ?? 'failed'
          const detail = `${code} ${stderr.trim()}`.trim().slice(0, ERROR_MAX_CHARS)
          resolve(
            error.killed
              ? { ok: false, error: detail, unanswered: true }
              : { ok: false, error: detail },
          )
        },
      )
    })
}
