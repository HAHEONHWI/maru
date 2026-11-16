import { chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LOCAL_LOCATION, parseRunId, type RunId } from '../../shared/runs'
import { createLocalExec, type ShellExec } from './shell'
import {
  launchScript,
  openTerminalScript,
  parseLaunch,
  parseOpenTerminal,
  parseProbe,
  probeScript,
  runKey,
  slugOf,
} from './workspace'

/**
 * Runs the real scripts under /bin/sh with fake `tmux` and agent binaries
 * first on PATH. The fake tmux logs each call, one argument per line, and
 * `has-session` fails so the first window makes the session.
 */
let home: string
let bin: string
let exec: ShellExec

async function fakeBin(name: string, body: string): Promise<void> {
  const path = join(bin, name)
  await writeFile(path, `#!/bin/sh\n${body}\n`)
  await chmod(path, 0o755)
}

async function tmuxCalls(): Promise<string[][]> {
  const log = await readFile(join(home, 'tmux.log'), 'utf8').catch(() => '')
  return log
    .split('\n--\n')
    .filter((call) => call.trim() !== '')
    .map((call) => call.split('\n').filter((line) => line !== ''))
}

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'maru-workspace-'))
  bin = join(home, 'bin')
  await mkdir(bin)
  await mkdir(join(home, 'code', 'app'), { recursive: true })
  await fakeBin(
    'tmux',
    `for a in "$@"; do printf '%s\\n' "$a"; done >> "$HOME/tmux.log"; printf -- '--\\n' >> "$HOME/tmux.log"
[ "$1" = has-session ] && exit 1
exit 0`,
  )
  await fakeBin(
    'claude',
    `printf '%s' "$1" > "$HOME/claude-prompt.txt"; pwd > "$HOME/claude-cwd.txt"; exit 3`,
  )
  exec = createLocalExec({ PATH: `${bin}:/usr/bin:/bin`, HOME: home })
})

afterEach(async () => {
  await rm(home, { recursive: true, force: true })
})

const key = parseRunId('20261116-0900-fix-it') as RunId
const place = { session: 'maru-runs', root: '~/runs' }

async function launchWith(prompt: string, engine: 'claude-code' | 'cursor' = 'claude-code') {
  const result = await exec(
    'sh -s',
    launchScript({ place, key, engine, folder: '~/code/app', prompt }),
  )
  if (!result.ok) throw new Error(result.problem)
  return result.stdout
}

describe('probe', () => {
  it('finds tmux and the installed agent CLIs only', async () => {
    const result = await exec('sh -s', probeScript())
    expect(result.ok && parseProbe(result.stdout, LOCAL_LOCATION)).toEqual({
      location: LOCAL_LOCATION,
      tmux: true,
      engines: { 'claude-code': true, cursor: false },
      problem: null,
    })
  })
})

describe('launch script', () => {
  it('writes the spec 0005 run directory and starts the agent in its own tmux window', async () => {
    const prompt = `Fix it. Keep 'quotes', "doubles", $HOME, \`ticks\` and \\ as typed.\nMARU_PROMPT_x`
    expect(parseLaunch(await launchWith(prompt), 'This Mac', 'claude-code')).toEqual({
      ok: true,
      id: key,
    })

    const dir = join(home, 'runs', key)
    expect((await readdir(dir)).sort()).toEqual(
      ['meta.txt', 'prompt.txt', 'run.sh', 'started_at', 'tmux_target'].sort(),
    )
    expect(await readFile(join(dir, 'started_at'), 'utf8')).toMatch(
      /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ\n$/,
    )
    expect(await readFile(join(dir, 'meta.txt'), 'utf8')).toBe('engine=claude-code\n')
    expect(await readFile(join(dir, 'tmux_target'), 'utf8')).toBe(`maru-runs:${key}\n`)
    const written = await readFile(join(dir, 'prompt.txt'), 'utf8')
    expect(written.startsWith(`${prompt}\n`)).toBe(true)
    expect(written).toContain(`write a summary of at most 15 lines`)
    expect(written).toContain(`${dir}/result.md`)

    const calls = await tmuxCalls()
    const created = calls.find((call) => call[0] === 'new-session') ?? []
    expect(created.slice(0, 8)).toEqual([
      'new-session',
      '-d',
      '-s',
      'maru-runs',
      '-n',
      key,
      '-c',
      join(home, 'code', 'app'),
    ])
    expect(created[8]).toMatch(new RegExp(`^tmux wait-for maru-start-${key}; exec env PATH=`))
    expect(calls.find((call) => call[0] === 'pipe-pane')).toEqual([
      'pipe-pane',
      '-t',
      `=maru-runs:=${key}`,
      `cat >> '${dir}/tty.log'`,
    ])
    expect(calls.at(-1)).toEqual(['wait-for', '-S', `maru-start-${key}`])
  })

  it('runs the agent with the prompt in the folder, then records its exit', async () => {
    await launchWith('Say hi')
    const dir = join(home, 'runs', key)
    const claude = join(bin, 'claude')
    const ran = await exec(`sh '${dir}/run.sh' '${dir}' '${join(home, 'code', 'app')}' '${claude}'`)

    expect(ran.ok).toBe(true)
    expect(await readFile(join(home, 'claude-prompt.txt'), 'utf8')).toMatch(/^Say hi\n/)
    expect((await readFile(join(home, 'claude-cwd.txt'), 'utf8')).trim()).toBe(
      join(home, 'code', 'app'),
    )
    expect(await readFile(join(dir, 'exit_code'), 'utf8')).toBe('3\n')
    expect(await readFile(join(dir, 'ended_at'), 'utf8')).toMatch(/^\d{4}-\d\d-\d\dT/)
  })

  it('picks the next free name when the run folder exists', async () => {
    await launchWith('one')
    expect(parseLaunch(await launchWith('two'), 'This Mac', 'claude-code')).toEqual({
      ok: true,
      id: `${key}-2`,
    })
  })

  it('stops before writing anything when the CLI or the folder is missing', async () => {
    expect(parseLaunch(await launchWith('x', 'cursor'), 'This Mac', 'cursor')).toEqual({
      ok: false,
      reason: 'Cursor CLI is not installed on This Mac.',
    })
    const missing = await exec(
      'sh -s',
      launchScript({ place, key, engine: 'claude-code', folder: '~/nope', prompt: 'x' }),
    )
    expect(missing.ok && parseLaunch(missing.stdout, 'test-box', 'claude-code')).toEqual({
      ok: false,
      reason: 'That folder does not exist on test-box.',
    })
    await expect(readdir(join(home, 'runs'))).rejects.toThrow()
  })
})

describe('terminal script', () => {
  it('opens a window of the maru-term session in the folder', async () => {
    const id = parseRunId('term-abc-123') as RunId
    const result = await exec('sh -s', openTerminalScript(id, '~/code/app'))

    expect(result.ok && parseOpenTerminal(result.stdout)).toEqual({
      ok: true,
      cwd: join(home, 'code', 'app'),
    })
    expect((await tmuxCalls()).find((call) => call[0] === 'new-session')).toEqual([
      'new-session',
      '-d',
      '-s',
      'maru-term',
      '-n',
      id,
      '-c',
      join(home, 'code', 'app'),
    ])
  })

  it('checks the folder before tmux, so a plain shell never starts in a missing folder', async () => {
    await rm(join(bin, 'tmux'))
    const bare = createLocalExec({ PATH: bin, HOME: home })
    const result = await bare('/bin/sh -s', openTerminalScript('term-x' as RunId, '~/nope'))
    expect(result.ok && parseOpenTerminal(result.stdout)).toEqual({ ok: false, missing: 'folder' })
  })

  it('says when tmux is missing, so Maru can fall back to a plain shell', async () => {
    await rm(join(bin, 'tmux'))
    const bare = createLocalExec({ PATH: bin, HOME: home })
    const result = await bare('/bin/sh -s', openTerminalScript('term-x' as RunId, '~'))
    expect(result.ok && parseOpenTerminal(result.stdout)).toEqual({ ok: false, missing: 'tmux' })
  })
})

describe('run keys', () => {
  it('builds a dated key from the first words of the prompt', () => {
    expect(runKey('Fix the flaky login test, please!', new Date(2026, 10, 16, 9, 5))).toBe(
      '20261116-0905-fix-the-flaky-login-test',
    )
    expect(slugOf('한글만')).toBe('run')
  })
})
