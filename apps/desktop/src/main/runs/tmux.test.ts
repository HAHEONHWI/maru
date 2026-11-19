import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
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
