import { describe, expect, it } from 'vitest'
import type { Pty, SpawnPty } from './attachments.js'
import { createPlainTerminals } from './plain-terminals.js'
import type { ShellExec } from './shell.js'
import { createLocalSource } from './source.js'
import { createFakeTmux } from './test-support.js'

function fakePty(pid: number) {
  let exit = () => {}
  const pty: Pty = {
    pid,
    onData: () => ({ dispose: () => {} }),
    onExit: (listener) => {
      exit = () => {
        listener({ exitCode: 0 })
      }
      return { dispose: () => {} }
    },
    write: () => {},
    resize: () => {},
    kill: () => {},
  }
  return {
    pty,
    exit: () => {
      exit()
    },
  }
}

describe('plain terminals', () => {
  it('reports the shell pid of an open terminal until it exits', () => {
    const shell = fakePty(4242)
    const spawnPty: SpawnPty = () => shell.pty
    const terminals = createPlainTerminals({ spawnPty, env: () => ({}) })
    const exec: ShellExec = () => Promise.resolve({ ok: true, stdout: '' })
    const source = createLocalSource(
      { session: 'maru-runs', root: '~/.maru/runs' },
      { tmux: createFakeTmux().tmux, exec, shell: '/bin/sh', home: '/home/test' },
    )

    const { key } = terminals.open(source, '~', { cols: 80, rows: 24 })

    expect(terminals.pid(key)).toBe(4242)
    shell.exit()
    expect(terminals.pid(key)).toBeNull()
  })
})
