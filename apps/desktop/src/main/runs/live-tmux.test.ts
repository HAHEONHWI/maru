import { spawn } from 'node-pty'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { ConnectionStatus, RunId } from '../../shared/runs'
import { parseRunId } from '../../shared/runs'
import { createAttachments, VIEWER_PREFIX, type RunSink } from './attachments'
import { createLocalSource } from './source'
import { createTmux } from './tmux'
import type { TmuxTarget } from './tmux-target'

/**
 * Drives real tmux and node-pty. Opt in with MARU_TMUX_IT=1; it only creates
 * and kills its own `maru-test-it-<pid>` and `maru-view-<pid>-*` sessions.
 */
const enabled = process.env['MARU_TMUX_IT'] === '1'
const session = `maru-test-it-${process.pid}`
const one = parseRunId('20261115-1900-one') as RunId
const two = parseRunId('20261115-1901-two') as RunId
const tmux = createTmux()

async function run(...args: string[]): Promise<string> {
  const result = await tmux(args)
  if (!result.ok) throw new Error(`tmux ${args.join(' ')} failed`)
  return result.stdout.trim()
}

const windowSize = (id: RunId) =>
  run('display-message', '-p', '-t', `=${session}:=${id}`, '#{window_width}x#{window_height}')

async function viewers(): Promise<string[]> {
  const names = await run('list-sessions', '-F', '#{session_name}')
  return names.split('\n').filter((name) => name.startsWith(`${VIEWER_PREFIX}${process.pid}-`))
}

async function settled(sink: { output: string }, quietMs = 300): Promise<void> {
  let seen = -1
  while (seen !== sink.output.length) {
    seen = sink.output.length
    await new Promise((resolve) => setTimeout(resolve, quietMs))
  }
}

function recordingSink(id: number) {
  const sink = {
    id,
    output: '',
    statuses: [] as ConnectionStatus[],
    data(_runId: RunId, data: string) {
      sink.output += data
    },
    status(_runId: RunId, status: ConnectionStatus) {
      sink.statuses.push(status)
    },
  } satisfies RunSink & Record<string, unknown>
  return sink
}

describe.skipIf(!enabled)('attachments against real tmux', () => {
  const target = (window: RunId): TmuxTarget => ({ session, window })
  const source = createLocalSource({ kind: 'local', host: '', session, root: '/nonexistent' }, tmux)
  const attachments = createAttachments({
    spawnPty: spawn,
    audit: async () => {},
    env: process.env,
    pid: process.pid,
  })

  beforeAll(async () => {
    await run(
      'new-session',
      '-d',
      '-s',
      session,
      '-x',
      '100',
      '-y',
      '30',
      '-n',
      one,
      'sh',
      '-c',
      'stty -echo; echo ready; exec cat -v',
    )
    await run('new-window', '-d', '-t', `=${session}:`, '-n', two, 'sleep', '600')
  })

  afterAll(async () => {
    attachments.dispose()
    await tmux(['kill-session', '-t', `=${session}`])
  })

  it('streams output, takes input, and keeps a user client’s size', async () => {
    const user = spawn('tmux', ['attach-session', '-t', `=${session}`], {
      name: 'xterm-256color',
      cols: 100,
      rows: 30,
      env: Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== 'TMUX')),
    })
    await vi.waitFor(async () =>
      expect(await run('display-message', '-p', '-t', `=${session}:`, '#{session_attached}')).toBe(
        '1',
      ),
    )
    const sink = recordingSink(1)

    await attachments.attach(sink, one, target(one), { cols: 70, rows: 20 }, source)

    await vi.waitFor(() => expect(sink.output).toContain('ready'))
    attachments.input(one, 'ignored while watching\r')
    expect(await attachments.setControl(one, 'control')).toBe('control')
    await vi.waitFor(async () =>
      expect(
        await run('list-clients', '-t', `=${(await viewers())[0]}`, '-F', '#{client_readonly}'),
      ).toBe('0'),
    )
    attachments.input(one, 'hello 한글\r')
    await vi.waitFor(async () =>
      expect(await run('capture-pane', '-p', '-t', `=${session}:=${one}`)).toContain('hello'),
    )
    expect(await run('capture-pane', '-p', '-t', `=${session}:=${one}`)).not.toContain('ignored')
    // The user's client keeps its status line, so its window is one row short.
    expect(await windowSize(one)).toBe('100x29')

    user.kill()
    await vi.waitFor(async () => expect(await windowSize(one)).toBe('70x20'))
    attachments.detach(1, one)
  })

  it('redraws the whole screen for a second subscriber', async () => {
    const first = recordingSink(1)
    await attachments.attach(first, one, target(one), { cols: 70, rows: 20 }, source)
    await vi.waitFor(() => expect(first.output).toContain('ready'))
    await settled(first)

    const second = recordingSink(2)
    await attachments.attach(second, one, target(one), { cols: 70, rows: 20 }, source)

    await vi.waitFor(() => expect(second.output).toContain('ready'))
    expect(await viewers()).toHaveLength(1)
    attachments.detach(2, one)
    attachments.detach(1, one)
  })

  it('ends the viewer with the run window instead of moving to another run', async () => {
    const sink = recordingSink(3)
    await attachments.attach(sink, one, target(one), { cols: 70, rows: 20 }, source)

    await run('kill-window', '-t', `=${session}:=${one}`)

    await vi.waitFor(() => expect(sink.statuses).toEqual(['disconnected']), { timeout: 3000 })
    await vi.waitFor(async () => expect(await viewers()).toEqual([]))
    expect(await run('list-windows', '-t', `=${session}`, '-F', '#{window_name}')).toBe(two)
  })
})
