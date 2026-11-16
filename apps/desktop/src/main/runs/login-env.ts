import { execFile } from 'node:child_process'

/** Where Homebrew and the usual installers put tmux, claude, and cursor-agent. */
const FALLBACK_DIRS = ['/opt/homebrew/bin', '/usr/local/bin', '~/.local/bin']

const MARK = '__maru_path__'

export function withFallbackPath(path: string, home: string): string {
  const dirs = path.split(':').filter((dir) => dir !== '')
  for (const dir of FALLBACK_DIRS.map((d) => d.replace('~', home))) {
    if (!dirs.includes(dir)) dirs.push(dir)
  }
  return dirs.join(':')
}

/**
 * An app started from the Dock or Finder gets launchd's PATH, which leaves
 * out Homebrew. The user's login shell knows the PATH their terminal has, so
 * local tmux, ptys, and launched runs use that one. Interactive, like
 * VS Code, because zsh users often set PATH in ~/.zshrc.
 */
export function resolveLoginPath(env: NodeJS.ProcessEnv, timeoutMs = 4000): Promise<string> {
  const home = env['HOME'] ?? ''
  const current = env['PATH'] ?? '/usr/bin:/bin'
  const shell = env['SHELL'] || '/bin/sh'
  return new Promise((resolve) => {
    execFile(
      shell,
      ['-i', '-l', '-c', `printf '${MARK}%s${MARK}' "$PATH"`],
      { timeout: timeoutMs, encoding: 'utf8', env: { ...env, TERM: 'dumb' } },
      (error, stdout) => {
        const match = new RegExp(`${MARK}(.*)${MARK}`).exec(stdout)
        const path = !error && match?.[1] ? match[1] : current
        resolve(withFallbackPath(path, home))
      },
    )
  })
}
