import { writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, posix } from 'node:path'
import type { RunId, RunsSettings, RunsSourceKind } from '../../shared/runs'
import { findRun, listRecords, type RunRecord } from './discovery'
import { decodeTail, discoveryScript, parseDiscovery, remotePath } from './remote-discovery'
import { createSshExec, sshPtyCommand, sshTmux, type SshExec, type SshTarget } from './ssh'
import type { Tmux } from './tmux'
import { LOG_VIEW_MAX_BYTES, readTail } from './tty-log'

/**
 * Where runs live: this machine, or a host reached over ssh. Everything that
 * touches run files or tmux goes through one source, so the viewer, stop,
 * and discovery never mix machines.
 */
export interface RunsSource {
  readonly kind: RunsSourceKind
  readonly label: string
  readonly tmux: Tmux
  list(): Promise<{ readonly records: RunRecord[]; readonly problem: string | null }>
  find(id: RunId): Promise<RunRecord | null>
  /** Raw tty.log tail with ANSI codes, for a run whose window is gone. */
  readLog(run: RunRecord): Promise<string>
  markStopped(run: RunRecord): Promise<void>
  /** The pty command that runs `tmux <args>` as an interactive client. */
  ptyCommand(tmuxArgs: readonly string[]): [string, string[]]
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

export function createLocalSource(settings: RunsSettings, tmux: Tmux): RunsSource {
  const config = { root: expandHome(settings.root), defaultSession: settings.session }
  return {
    kind: 'local',
    label: 'This computer',
    tmux,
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
    ptyCommand: (args) => ['tmux', [...args]],
    closeWindowAfterStop: true,
  }
}

export class RunsSourceError extends Error {}

export function createSshSource(
  settings: RunsSettings,
  socketDir: string,
  exec: SshExec = createSshExec({ host: settings.host, socketDir }),
): RunsSource {
  const target: SshTarget = { host: settings.host, socketDir }
  const config = { root: settings.root, defaultSession: settings.session }
  const script = discoveryScript(config)

  async function list() {
    const result = await exec('sh -s', script)
    return result.ok
      ? parseDiscovery(result.stdout, config)
      : { records: [], problem: result.problem }
  }

  return {
    kind: 'ssh',
    label: settings.host,
    tmux: sshTmux(exec),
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
    ptyCommand: (args) => sshPtyCommand(target, ['tmux', ...args]),
    closeWindowAfterStop: false,
  }
}
