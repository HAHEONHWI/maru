import { execFile } from 'node:child_process'

export type TmuxResult = { readonly ok: true; readonly stdout: string } | { readonly ok: false }

/** Runs one tmux command. Arguments go to tmux as argv, never through a shell. */
export type Tmux = (args: readonly string[]) => Promise<TmuxResult>

/** `env` is read on each call, so a PATH resolved later still applies. */
export function createTmux(env: NodeJS.ProcessEnv = process.env, timeoutMs = 5000): Tmux {
  return (args) =>
    new Promise((resolve) => {
      execFile('tmux', [...args], { timeout: timeoutMs, encoding: 'utf8', env }, (error, stdout) =>
        resolve(error ? { ok: false } : { ok: true, stdout }),
      )
    })
}
