import { spawn } from 'node:child_process'

export type ShellResult =
  | { readonly ok: true; readonly stdout: string }
  | {
      readonly ok: false
      readonly problem: string
      readonly stdout: string
      readonly exitCode?: number
    }

/** Runs one shell command on a location; `stdin` is often the script itself. */
export type ShellExec = (command: string, stdin?: string) => Promise<ShellResult>

export function shellQuote(value: string): string {
  return /^[A-Za-z0-9._/=:@%+-]+$/.test(value) ? value : `'${value.replaceAll("'", `'\\''`)}'`
}

export function shellJoin(args: readonly string[]): string {
  return args.map(shellQuote).join(' ')
}

/** `/bin/sh -c` on this machine, with the login PATH the caller resolved. */
export function createLocalExec(env: NodeJS.ProcessEnv, timeoutMs = 15_000): ShellExec {
  return (command, stdin) =>
    new Promise((resolve) => {
      const child = spawn('/bin/sh', ['-c', command], { env, stdio: ['pipe', 'pipe', 'pipe'] })
      let stdout = ''
      let timedOut = false
      const timer = setTimeout(() => {
        timedOut = true
        child.kill('SIGKILL')
      }, timeoutMs)
      child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk))
      child.stderr.resume()
      child.on('error', () => {
        clearTimeout(timer)
        resolve({ ok: false, problem: 'Could not start a shell on this computer.', stdout })
      })
      child.on('close', (code) => {
        clearTimeout(timer)
        if (!timedOut && code === 0) resolve({ ok: true, stdout })
        else
          resolve({
            ok: false,
            problem: timedOut
              ? 'A command on this computer timed out.'
              : `A command on this computer failed (exit ${code}).`,
            stdout,
          })
      })
      child.stdin.on('error', () => {})
      child.stdin.end(stdin ?? '')
    })
}
