import { execFile } from 'node:child_process'

export type TmuxResult =
  | { readonly ok: true; readonly stdout: string }

  | { readonly ok: false; readonly error?: string; readonly unanswered?: true }

export type Tmux = (args: readonly string[]) => Promise<TmuxResult>

export const TMUX_UTF8 = '-u'

const ERROR_MAX_CHARS = 300

export function createTmux(env: NodeJS.ProcessEnv = process.env, timeoutMs = 5000): Tmux {
  return (args) =>
    new Promise((resolve) => {
      execFile(
        'tmux',
        [TMUX_UTF8, ...args],
        { timeout: timeoutMs, encoding: 'utf8', env },
        (error, stdout, stderr) => {
          if (!error) {
            resolve({ ok: true, stdout })
            return
          }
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
