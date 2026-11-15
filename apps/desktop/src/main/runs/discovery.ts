import { access, lstat, open, readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parseRunId, runName, type RunId, type RunSummary } from '../../shared/runs'
import { computeRunState } from './state'
import type { Tmux } from './tmux'
import {
  DEFAULT_RUNS_SESSION,
  liveWindows,
  parseTmuxTarget,
  windowKey,
  type TmuxTarget,
} from './tmux-target'
import { readLastLine } from './tty-log'

export interface RunsConfig {
  readonly root: string
  readonly defaultSession: string
}

export function runsConfigFromEnv(env: NodeJS.ProcessEnv): RunsConfig {
  return {
    root: env['MARU_RUNS_ROOT'] || join(homedir(), '.maru', 'runs'),
    defaultSession: env['MARU_RUNS_TMUX_SESSION'] || DEFAULT_RUNS_SESSION,
  }
}

export interface RunRecord {
  readonly summary: RunSummary
  readonly dir: string
  readonly target: TmuxTarget | null
}

const SMALL_FILE_BYTES = 4096
const RESULT_LINE_MAX_CHARS = 200

async function readHead(path: string): Promise<string | null> {
  let handle
  try {
    handle = await open(path, 'r')
  } catch {
    return null
  }
  try {
    const buffer = Buffer.alloc(SMALL_FILE_BYTES)
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
    return buffer.subarray(0, bytesRead).toString('utf8')
  } finally {
    await handle.close()
  }
}

async function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false,
  )
}

async function mtime(path: string): Promise<number | null> {
  return lstat(path).then(
    (stats) => stats.mtimeMs,
    () => null,
  )
}

function parseTime(raw: string | null): number | null {
  if (raw === null) return null
  const time = Date.parse(raw.trim())
  return Number.isNaN(time) ? null : time
}

/** Local time encoded in the run id, used when started_at is unreadable. */
function idTime(id: RunId): number {
  const n = (from: number, to: number) => Number(id.slice(from, to))
  return new Date(n(0, 4), n(4, 6) - 1, n(6, 8), n(9, 11), n(11, 13)).getTime()
}

function firstLine(text: string | null): string | null {
  const line = text
    ?.split('\n')
    .map((l) => l.trim())
    .find((l) => l !== '')
  return line ? line.slice(0, RESULT_LINE_MAX_CHARS) : null
}

async function readRun(
  config: RunsConfig,
  id: RunId,
  windows: Set<string>,
): Promise<RunRecord | null> {
  const dir = join(config.root, id)
  const file = (name: string) => join(dir, name)
  const startedRaw = await readHead(file('started_at'))
  if (startedRaw === null) return null

  const [endedRaw, exitRaw, targetRaw, result, stopped, reported, lastActivityAt, lastLine] =
    await Promise.all([
      readHead(file('ended_at')),
      readHead(file('exit_code')),
      readHead(file('tmux_target')),
      readHead(file('result.md')),
      exists(file('.stopped')),
      exists(file('.reported')),
      mtime(file('tty.log')),
      readLastLine(file('tty.log')),
    ])

  const target = parseTmuxTarget(targetRaw, id, config.defaultSession)
  const live = target !== null && windows.has(windowKey(target.session, target.window))
  const exitCode = exitRaw === null ? 'absent' : exitRaw.trim() === '0' ? 'zero' : 'nonzero'
  const state = computeRunState({
    stopped,
    ended: endedRaw !== null,
    hasResult: result !== null,
    exitCode,
    windowAlive: live,
  })

  return {
    dir,
    target,
    summary: {
      id,
      name: runName(id),
      state,
      startedAt: parseTime(startedRaw) ?? idTime(id),
      endedAt: parseTime(endedRaw),
      lastActivityAt,
      lastLine,
      resultFirstLine: firstLine(result),
      reported,
      live,
    },
  }
}

export async function listRuns(config: RunsConfig, tmux: Tmux): Promise<RunSummary[]> {
  const [entries, windows] = await Promise.all([
    readdir(config.root, { withFileTypes: true }).catch(() => []),
    liveWindows(tmux),
  ])
  const ids = entries.flatMap((entry) => {
    const id = entry.isDirectory() ? parseRunId(entry.name) : null
    return id ? [id] : []
  })
  const records = await Promise.all(ids.map((id) => readRun(config, id, windows)))
  return records
    .flatMap((record) => (record ? [record.summary] : []))
    .sort((a, b) => b.startedAt - a.startedAt || b.id.localeCompare(a.id))
}

export async function findRun(
  config: RunsConfig,
  tmux: Tmux,
  id: RunId,
): Promise<RunRecord | null> {
  const isDir = await lstat(join(config.root, id)).then(
    (stats) => stats.isDirectory(),
    () => false,
  )
  if (!isDir) return null
  return readRun(config, id, await liveWindows(tmux))
}
