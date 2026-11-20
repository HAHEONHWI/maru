import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createLocalExec } from './shell'
import { createLocalSource } from './source'
import { createTmux } from './tmux'
import { listTerminals } from './workspace'

let bin: string

beforeAll(async () => {
  bin = await mkdtemp(join(tmpdir(), 'maru-tmux-'))
  // Like real tmux with no LANG or LC_* (an app opened from the Dock): control
  // characters in -F output, tabs included, print as `_` unless -u is given.
  await writeFile(
    join(bin, 'tmux'),
    [
      '#!/bin/sh',
      `if [ "$1" = -u ]; then shift; out() { cat; }; else out() { tr '\\t' _; }; fi`,
      'case "$1" in',
      `list-windows) printf 'term-abc\\tterm-abc\\t/home/test/work\\n' | out ;;`,
      'esac',
      '',
    ].join('\n'),
  )
  await chmod(join(bin, 'tmux'), 0o755)
})

afterAll(async () => {
  await rm(bin, { recursive: true, force: true })
})

async function fakeTmux(name: string, body: string): Promise<string> {
  const dir = join(bin, name)
  await mkdir(dir)
  await writeFile(join(dir, 'tmux'), `#!/bin/sh\n${body}\n`)
  await chmod(join(dir, 'tmux'), 0o755)
  return dir
}

function sourceOn(dir: string, timeoutMs?: number, path = `${dir}:/usr/bin:/bin`) {
  const env = { PATH: path }
  return createLocalSource(
    { session: 'maru-runs', root: '/nonexistent' },
    { tmux: createTmux(env, timeoutMs), exec: createLocalExec(env), home: '/home/test' },
  )
}

describe('listTerminals when tmux fails', () => {
  it('lists none when tmux answers that there is no server', async () => {
    const dir = await fakeTmux('no-server', "echo 'no server running on /tmp/x' >&2; exit 1")
    expect(await createTmux({ PATH: `${dir}:/usr/bin:/bin` })(['list-windows'])).not.toHaveProperty(
      'unanswered',
    )
    expect(await listTerminals(sourceOn(dir))).toEqual([])
  })

  it('lists none when tmux is not installed', async () => {
    const empty = join(bin, 'empty')
    await mkdir(empty)
    expect(await listTerminals(sourceOn(empty, undefined, empty))).toEqual([])
  })

  it('does not know the terminals when tmux times out', async () => {
    const dir = await fakeTmux('stalled', 'sleep 5')
    expect(await listTerminals(sourceOn(dir, 100))).toBeNull()
  })
})

describe('createTmux without a UTF-8 locale', () => {
  it('still lists a terminal from tab-separated tmux output', async () => {
    const env = { PATH: `${bin}:/usr/bin:/bin` }
    const source = createLocalSource(
      { session: 'maru-runs', root: '/nonexistent' },
      { tmux: createTmux(env), exec: createLocalExec(env), home: '/home/test' },
    )
    expect(await listTerminals(source)).toMatchObject([
      { key: 'term/local/term-abc', cwd: '/home/test/work', persistent: true },
    ])
  })
})
