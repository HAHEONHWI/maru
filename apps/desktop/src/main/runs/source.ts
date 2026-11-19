import { writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, posix } from 'node:path'
import {
  LOCAL_LOCATION,
  sshLocation,
  type LocationView,
  type PlaceSettings,
  type RemoteSettings,
  type RunId,
} from '../../shared/runs'
import { findRun, listRecords, type RunRecord } from './discovery'
import { decodeTail, discoveryScript, parseDiscovery, remotePath } from './remote-discovery'
import type { ShellExec } from './shell'
import { createSshExec, sshPtyCommand, sshTmux, type SshTarget } from './ssh'
import { TMUX_UTF8, type Tmux } from './tmux'
import { LOG_VIEW_MAX_BYTES, readTail } from './tty-log'

export interface PtyCommand {
  readonly file: string
  readonly args: string[]
  /** For a local process; a remote one changes folder in its command. */
  readonly cwd?: string
}

/**
 * One location: this machine, or a host reached over ssh. Everything that
 * touches run files, tmux, or a shell goes through its source, so the
 * viewer, stop, launch, and discovery never mix machines.
 */
export interface RunsSource {
  readonly location: LocationView
  readonly tmux: Tmux
  /** Runs a command there. Scripts go to `sh -s` on stdin. */
  readonly exec: ShellExec
  list(): Promise<{ readonly records: RunRecord[]; readonly problem: string | null }>
  find(id: RunId): Promise<RunRecord | null>
  /** Raw tty.log tail with ANSI codes, for a run whose window is gone. */
  readLog(run: RunRecord): Promise<string>
  markStopped(run: RunRecord): Promise<void>
  /** Spec 0005 one-shot report marker; exclusive create so two senders cannot both claim. */
  markReported(run: RunRecord): Promise<boolean>
  /** The pty command that runs `tmux <args>` as an interactive client. */
  ptyCommand(tmuxArgs: readonly string[]): [string, string[]]
  /** A login shell in `folder`, for a terminal where tmux is missing. */
  plainShell(folder: string): PtyCommand
  /**
   * Spec 0005 runs own their window, so a run that ignores Ctrl-C gets its
   * window closed. Remote windows keep a shell after the agent exits, so
   * closing one would take more than the run.
   */
  readonly closeWindowAfterStop: boolean
}

export function expandHome(path: string, home = homedir()): string {
  return path.startsWith('~/') ? join(home, path.slice(2)) : path
}

export function localLabel(platform: NodeJS.Platform = process.platform): string {
  return platform === 'darwin' ? 'This Mac' : 'This computer'
}

export interface LocalSourceDeps {
  readonly tmux: Tmux
  readonly exec: ShellExec
  readonly shell?: string
  readonly home?: string
  readonly label?: string
}

export function createLocalSource(place: PlaceSettings, deps: LocalSourceDeps): RunsSource {
  const home = deps.home ?? homedir()
  const config = { root: expandHome(place.root, home), defaultSession: place.session }
  const { tmux } = deps
  return {
    location: { id: LOCAL_LOCATION, kind: 'local', label: deps.label ?? localLabel() },
    tmux,
    exec: deps.exec,
    list: async () => ({ records: await listRecords(config, tmux), problem: null }),
    find: (id) => findRun(config, tmux, id),
    readLog: async (run) => (await readTail(join(run.dir, 'tty.log'), LOG_VIEW_MAX_BYTES)) ?? '',
    async markStopped(run) {
      try {
        await writeFile(join(run.dir, '.stopped'), `${new Date().toISOString()}\n`, {
          flag: 'wx',
          mode: 0o600,
        })
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      }
    },
    async markReported(run) {
      try {
        await writeFile(join(run.dir, '.reported'), `${new Date().toISOString()}\n`, {
          flag: 'wx',
          mode: 0o600,
        })
        return true
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false
        throw error
      }
    },
    ptyCommand: (args) => ['tmux', [TMUX_UTF8, ...args]],
    plainShell: (folder) => ({
      file: deps.shell || '/bin/sh',
      args: ['-l'],
      cwd: folder === '~' ? home : expandHome(folder, home),
    }),
    closeWindowAfterStop: true,
  }
}

export class RunsSourceError extends Error {}

export function createSshSource(
  remote: RemoteSettings,
  socketDir: string,
  exec: ShellExec = createSshExec({ host: remote.host, socketDir }),
): RunsSource {
  const target: SshTarget = { host: remote.host, socketDir }
  const config = { root: remote.root, defaultSession: remote.session }
  const script = discoveryScript(config)

  async function list() {
    const result = await exec('sh -s', script)
    return result.ok
      ? parseDiscovery(result.stdout, config)
      : { records: [], problem: result.problem }
  }

  return {
    location: { id: sshLocation(remote.host), kind: 'ssh', label: remote.host },
    tmux: sshTmux(exec),
    exec,
    list,
    async find(id) {
      const { records, problem } = await list()
      const run = records.find((record) => record.summary.id === id)
      if (!run && problem) throw new RunsSourceError(problem)
      return run ?? null
    },
    async readLog(run) {
      const log = remotePath(posix.join(run.dir, 'tty.log'))
      const result = await exec(`tail -c ${LOG_VIEW_MAX_BYTES} ${log} 2>/dev/null | base64`)
      if (!result.ok) throw new RunsSourceError(result.problem)
      return decodeTail(result.stdout.replace(/\s/g, ''), LOG_VIEW_MAX_BYTES)
    },
    async markStopped(run) {
      const marker = remotePath(posix.join(run.dir, '.stopped'))
      const result = await exec(
        `(set -C; date -u +%Y-%m-%dT%H:%M:%SZ > ${marker}) 2>/dev/null; true`,
      )
      if (!result.ok) throw new RunsSourceError(result.problem)
    },
    async markReported(run) {
      const marker = remotePath(posix.join(run.dir, '.reported'))
      const result = await exec(
        `if (set -C; date -u +%Y-%m-%dT%H:%M:%SZ > ${marker}) 2>/dev/null; then echo OK; else echo EXISTS; fi`,
      )
      if (!result.ok) throw new RunsSourceError(result.problem)
      return result.stdout.trim() === 'OK'
    },
    ptyCommand: (args) => sshPtyCommand(target, ['tmux', TMUX_UTF8, ...args]),
    plainShell: (folder) => {
      const [file, args] = sshPtyCommand(target, [])
      const cd = folder === '~' ? 'cd' : `cd ${remotePath(folder)}`
      args[args.length - 1] = `${cd} && exec "\${SHELL:-/bin/sh}" -l`
      return { file, args }
    },
    closeWindowAfterStop: false,
  }
}
