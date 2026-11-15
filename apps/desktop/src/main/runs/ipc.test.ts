import { access, mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RUNS_CHANNEL, type RunsListing, type RunsSettings } from '../../shared/runs'
import type { Pty, SpawnPty } from './attachments'
import { createRunsAudit } from './audit'
import { registerRunsIpc, type RunsIpcDeps } from './ipc'
import { createLocalSource } from './source'
import { createFakeTmux, writeRun } from './test-support'

const LIVE = '20261115-1800-alpha'
const ENDED = '20261115-1700-done'

const localSettings = (root: string): RunsSettings => ({
  kind: 'local',
  host: '',
  session: 'maru-runs',
  root,
})

type Listener = (event: unknown, ...args: unknown[]) => unknown

class FakePty implements Pty {
  readonly written: string[] = []
  killed = false
  private readonly dataListeners: ((data: string) => void)[] = []
  private readonly exitListeners: ((e: { exitCode: number }) => void)[] = []

  constructor(
    readonly file: string,
    readonly args: string[],
    readonly options: { cols: number; rows: number; env: Record<string, string> },
  ) {}

  onData = (listener: (data: string) => void) => {
    this.dataListeners.push(listener)
    return { dispose: () => {} }
  }
  onExit = (listener: (e: { exitCode: number }) => void) => {
    this.exitListeners.push(listener)
    return { dispose: () => {} }
  }
  write(data: string) {
    this.written.push(data)
  }
  resize(cols: number, rows: number) {
    this.options.cols = cols
    this.options.rows = rows
  }
  kill() {
    this.killed = true
  }
  emitData(data: string) {
    for (const listener of this.dataListeners) listener(data)
  }
  exit() {
    for (const listener of this.exitListeners) listener({ exitCode: 0 })
  }
}

function setup(
  root: string,
  auditFile: string,
  { windows = [`maru-test:${LIVE}`], sessions = [] as string[] } = {},
) {
  const handlers = new Map<string, Listener>()
  const listeners = new Map<string, Listener>()
  const ipcMain = {
    handle: (channel: string, fn: Listener) => handlers.set(channel, fn),
    on: (channel: string, fn: Listener) => listeners.set(channel, fn),
    removeHandler: (channel: string) => handlers.delete(channel),
    removeListener: (channel: string) => listeners.delete(channel),
  }
  const sent: unknown[][] = []
  const contentsEvents = new Map<string, (details: unknown) => void>()
  const contents = {
    id: 7,
    mainFrame: { name: 'main' },
    send: (...args: unknown[]) => sent.push(args),
    isDestroyed: () => false,
    on: (event: string, fn: (details: unknown) => void) => contentsEvents.set(event, fn),
    removeListener: (event: string) => contentsEvents.delete(event),
  }
  const ptys: FakePty[] = []
  const spawnPty: SpawnPty = (file, args, options) => {
    const pty = new FakePty(file, args, options)
    ptys.push(pty)
    return pty
  }
  const clipboard = {
    text: '',
    writeText: (t: string) => (clipboard.text = t),
    readText: () => clipboard.text,
  }
  const tmux = createFakeTmux(windows)
  tmux.state.sessions = sessions
  const deps = {
    ipcMain,
    clipboard,
    settings: {
      load: async () => ({ settings: localSettings(root), fromEnv: [] }),
      save: async (settings: RunsSettings) => ({ settings, fromEnv: [] }),
    },
    createSource: (settings: RunsSettings) => createLocalSource(settings, tmux.tmux),
    spawnPty,
    audit: createRunsAudit(auditFile),
    env: { PATH: '/usr/bin', TMUX: '/tmp/tmux-1000/default,1,0', TMUX_PANE: '%1' },
    pid: 4242,
  } as unknown as RunsIpcDeps
  const dispose = registerRunsIpc({ window: { webContents: contents } as never, deps })

  const trusted = { sender: contents, senderFrame: contents.mainFrame }
  const otherWindow = { sender: { id: 8 }, senderFrame: {} }
  const childFrame = { sender: contents, senderFrame: { name: 'iframe' } }
  const invoke = (channel: string, ...args: unknown[]) =>
    Promise.resolve().then(() => handlers.get(channel)?.(trusted, ...args))
  const invokeAs = (event: unknown, channel: string, ...args: unknown[]) =>
    Promise.resolve().then(() => handlers.get(channel)?.(event, ...args))
  const send = (channel: string, ...args: unknown[]) => listeners.get(channel)?.(trusted, ...args)
  const sendAs = (event: unknown, channel: string, ...args: unknown[]) =>
    listeners.get(channel)?.(event, ...args)
  const statuses = () => sent.filter((m) => m[0] === RUNS_CHANNEL.status).map((m) => m[2])
  const viewerOf = (pty: FakePty) => pty.args[pty.args.indexOf('-t') + 1]?.slice(1)

  return {
    ...{ tmux, ptys, sent, clipboard, handlers, listeners, contentsEvents, dispose },
    ...{ trusted, otherWindow, childFrame, invoke, invokeAs, send, sendAs, statuses, viewerOf },
  }
}

let root: string
let auditFile: string

async function auditLines(): Promise<{ action: string; runId: string; detail: unknown }[]> {
  const text = await readFile(auditFile, 'utf8').catch(() => '')
  return text
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line))
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'maru-runs-ipc-'))
  auditFile = join(root, 'user-data', 'audit', 'runs.jsonl')
  await writeRun(root, LIVE, {
    started_at: '2026-11-15T18:00:00Z',
    tmux_target: `maru-test:${LIVE}`,
    'tty.log': 'live output\n',
  })
  await writeRun(root, ENDED, {
    started_at: '2026-11-15T17:00:00Z',
    ended_at: '2026-11-15T17:10:00Z',
    'result.md': 'done',
    tmux_target: `maru-test:${ENDED}`,
    'tty.log': 'hello\r\n\x1b[32mworld\x1b[0m\r\n',
  })
})

afterEach(async () => {
  vi.useRealTimers()
  await rm(root, { recursive: true, force: true })
})

describe('runs IPC', () => {
  it('lists runs for the trusted window', async () => {
    const t = setup(root, auditFile)
    const listing = (await t.invoke(RUNS_CHANNEL.list)) as RunsListing
    expect(listing.source).toEqual({ kind: 'local', label: 'This computer' })
    expect(listing.problem).toBeNull()
    expect(listing.runs.map((r) => [r.id, r.state])).toEqual([
      [LIVE, 'running'],
      [ENDED, 'succeeded'],
    ])
  })

  it('switches the source on save and tells open viewers they were disconnected', async () => {
    const t = setup(root, auditFile)
    await t.invoke(RUNS_CHANNEL.attach, LIVE, 80, 24)
    const next = { kind: 'local', host: '', session: 'maru-runs', root: join(root, 'none') }

    expect(await t.invoke(RUNS_CHANNEL.saveSettings, { ...next, root: 'relative' })).toMatchObject({
      ok: false,
    })
    expect(t.ptys[0]?.killed).toBe(false)
    expect(await t.invoke(RUNS_CHANNEL.saveSettings, next)).toEqual({
      ok: true,
      view: { settings: next, fromEnv: [] },
    })

    expect(t.ptys[0]?.killed).toBe(true)
    expect(t.statuses()).toEqual(['disconnected'])
    expect(((await t.invoke(RUNS_CHANNEL.list)) as RunsListing).runs).toEqual([])
    await expect(t.invokeAs(t.otherWindow, RUNS_CHANNEL.saveSettings, next)).rejects.toThrow()
  })

  it('rejects every request from another window or a child frame', async () => {
    const t = setup(root, auditFile)
    for (const event of [t.otherWindow, t.childFrame]) {
      await expect(t.invokeAs(event, RUNS_CHANNEL.list)).rejects.toThrow()
      await expect(t.invokeAs(event, RUNS_CHANNEL.attach, LIVE, 80, 24)).rejects.toThrow()
      await expect(t.invokeAs(event, RUNS_CHANNEL.stop, LIVE)).rejects.toThrow()
      await expect(t.invokeAs(event, RUNS_CHANNEL.readClipboard)).rejects.toThrow()
    }
    expect(t.tmux.callsTo('new-session')).toEqual([])
    expect(t.tmux.callsTo('send-keys')).toEqual([])
    await expect(access(join(root, LIVE, '.stopped'))).rejects.toThrow()
  })

  it('attaches a live run through a pty running tmux attach with ignore-size', async () => {
    const t = setup(root, auditFile)

    expect(await t.invoke(RUNS_CHANNEL.attach, LIVE, 100, 30)).toEqual({
      kind: 'live',
      control: 'watching',
    })

    const [created] = t.tmux.callsTo('new-session')
    const viewer = created?.[created.indexOf('-s') + 1] ?? ''
    expect(viewer).toMatch(/^maru-view-4242-/)
    expect(t.tmux.callsTo('link-window')[0]).toEqual(
      expect.arrayContaining(['-s', `=maru-test:=${LIVE}`]),
    )
    expect(t.ptys).toHaveLength(1)
    const [pty] = t.ptys
    expect(pty?.file).toBe('tmux')
    expect(pty?.args).toEqual(['attach-session', '-f', 'ignore-size,read-only', '-t', `=${viewer}`])
    expect(pty?.options).toMatchObject({ cols: 100, rows: 30 })
    expect(pty?.options.env).toMatchObject({ TERM: 'xterm-256color', COLORTERM: 'truecolor' })
    expect(pty?.options.env).not.toHaveProperty('TMUX')
    expect(pty?.options.env).not.toHaveProperty('TMUX_PANE')
  })

  it('forwards pty output to the window, coalesced', async () => {
    const t = setup(root, auditFile)
    await t.invoke(RUNS_CHANNEL.attach, LIVE, 80, 24)

    t.ptys[0]?.emitData('hello')
    t.ptys[0]?.emitData(' world')

    await vi.waitFor(() =>
      expect(t.sent.filter((m) => m[0] === RUNS_CHANNEL.data)).toEqual([
        [RUNS_CHANNEL.data, LIVE, 'hello world'],
      ]),
    )
  })

  it('rejects invalid attach payloads without touching tmux', async () => {
    const t = setup(root, auditFile)
    for (const args of [
      ['../../etc', 80, 24],
      [LIVE, 1, 24],
      [LIVE, 80, 501],
      [LIVE, 80.5, 24],
      [LIVE, '80', 24],
    ]) {
      await expect(t.invoke(RUNS_CHANNEL.attach, ...args)).rejects.toThrow()
    }
    expect(t.tmux.callsTo('new-session')).toEqual([])
    expect(t.ptys).toEqual([])
  })

  it('shows an ended run as its tty.log tail without a pty', async () => {
    const t = setup(root, auditFile)
    expect(await t.invoke(RUNS_CHANNEL.attach, ENDED, 80, 24)).toEqual({
      kind: 'log',
      text: 'hello\r\n\x1b[32mworld\x1b[0m\r\n',
    })
    expect(t.ptys).toEqual([])
  })

  it('shares one pty between attaches and redraws it for the newcomer', async () => {
    const t = setup(root, auditFile)
    await t.invoke(RUNS_CHANNEL.attach, LIVE, 80, 24)
    await t.invoke(RUNS_CHANNEL.attach, LIVE, 80, 24)

    expect(t.ptys).toHaveLength(1)
    await vi.waitFor(() =>
      expect(t.tmux.callsTo('refresh-client')).toEqual([['refresh-client', '-t', '/dev/pts/9']]),
    )
  })

  it('kills the pty and the viewer session only when the last attach detaches', async () => {
    const t = setup(root, auditFile)
    await t.invoke(RUNS_CHANNEL.attach, LIVE, 80, 24)
    await t.invoke(RUNS_CHANNEL.attach, LIVE, 80, 24)
    const [pty] = t.ptys
    const viewer = pty ? t.viewerOf(pty) : ''

    t.send(RUNS_CHANNEL.detach, LIVE)
    expect(pty?.killed).toBe(false)
    expect(t.tmux.callsTo('kill-session')).toEqual([])

    t.send(RUNS_CHANNEL.detach, LIVE)
    expect(pty?.killed).toBe(true)
    expect(t.tmux.callsTo('kill-session')).toEqual([['kill-session', '-t', `=${viewer}`]])
  })

  it('drops input while watching', async () => {
    const t = setup(root, auditFile)
    await t.invoke(RUNS_CHANNEL.attach, LIVE, 80, 24)

    t.send(RUNS_CHANNEL.input, LIVE, 'ls\r')

    expect(t.ptys[0]?.written).toEqual([])
  })

  it('takes control by re-attaching read-write, and hands it back the same way', async () => {
    const t = setup(root, auditFile)
    await t.invoke(RUNS_CHANNEL.attach, LIVE, 80, 24)
    const watching = t.ptys[0] as FakePty

    expect(await t.invoke(RUNS_CHANNEL.control, LIVE, 'control')).toBe('control')

    expect(watching.killed).toBe(true)
    expect(t.ptys).toHaveLength(2)
    expect(t.ptys[1]?.args).toEqual(expect.arrayContaining(['-f', 'ignore-size']))
    expect(t.statuses()).toEqual(['connected'])
    t.send(RUNS_CHANNEL.input, LIVE, 'y\r')
    expect(t.ptys[1]?.written).toEqual(['y\r'])

    expect(await t.invoke(RUNS_CHANNEL.control, LIVE, 'watching')).toBe('watching')
    expect(t.ptys[2]?.args).toEqual(expect.arrayContaining(['-f', 'ignore-size,read-only']))
    t.send(RUNS_CHANNEL.input, LIVE, 'n\r')
    expect(t.ptys[2]?.written).toEqual([])
    await expect(t.invoke(RUNS_CHANNEL.control, LIVE, 'admin')).rejects.toThrow()
    await expect(t.invokeAs(t.otherWindow, RUNS_CHANNEL.control, LIVE, 'control')).rejects.toThrow()
  })

  it('writes trusted input to the pty and drops untrusted or invalid input', async () => {
    const t = setup(root, auditFile)
    await t.invoke(RUNS_CHANNEL.attach, LIVE, 80, 24)
    await t.invoke(RUNS_CHANNEL.control, LIVE, 'control')
    const pty = t.ptys.at(-1)

    t.send(RUNS_CHANNEL.input, LIVE, 'ls\r')
    t.sendAs(t.otherWindow, RUNS_CHANNEL.input, LIVE, 'rm -rf ~\r')
    t.sendAs(t.childFrame, RUNS_CHANNEL.input, LIVE, 'rm -rf ~\r')
    t.send(RUNS_CHANNEL.input, LIVE, 'x'.repeat(64 * 1024 + 1))
    t.send(RUNS_CHANNEL.input, LIVE, 42)
    t.send(RUNS_CHANNEL.input, 'bad id', 'ls\r')

    expect(pty?.written).toEqual(['ls\r'])
  })

  it('resizes the pty and scrolls tmux history for valid requests only', async () => {
    const t = setup(root, auditFile)
    await t.invoke(RUNS_CHANNEL.attach, LIVE, 80, 24)
    const pane = `=${t.ptys[0] ? t.viewerOf(t.ptys[0]) : ''}:`

    t.send(RUNS_CHANNEL.resize, LIVE, 120, 40)
    t.send(RUNS_CHANNEL.resize, LIVE, 1000, 40)
    t.send(RUNS_CHANNEL.scroll, LIVE, -3)
    t.send(RUNS_CHANNEL.scroll, LIVE, 1001)
    t.send(RUNS_CHANNEL.scroll, LIVE, 0.5)

    expect(t.ptys[0]?.options).toMatchObject({ cols: 120, rows: 40 })
    await vi.waitFor(() =>
      expect(t.tmux.callsTo('send-keys')).toEqual([
        ['send-keys', '-t', pane, '-X', '-N', '3', 'scroll-up'],
      ]),
    )
    expect(t.tmux.callsTo('copy-mode')).toEqual([['copy-mode', '-e', '-t', pane]])
  })

  it('scrolls a full-screen app with arrow keys instead of tmux history', async () => {
    const t = setup(root, auditFile)
    t.tmux.state.alternateScreen = true
    await t.invoke(RUNS_CHANNEL.attach, LIVE, 80, 24)
    t.send(RUNS_CHANNEL.scroll, LIVE, 1)
    await vi.waitFor(() => expect(t.tmux.callsTo('display-message')).toHaveLength(1))
    expect(t.tmux.callsTo('send-keys')).toEqual([])
    await t.invoke(RUNS_CHANNEL.control, LIVE, 'control')

    t.send(RUNS_CHANNEL.scroll, LIVE, 2)

    await vi.waitFor(() =>
      expect(t.tmux.callsTo('send-keys')).toEqual([
        ['send-keys', '-t', expect.stringMatching(/^=maru-view-/), '-N', '2', 'Down'],
      ]),
    )
    expect(t.tmux.callsTo('copy-mode')).toEqual([])
  })

  it('reconnects with backoff when the pty exits while the window is alive', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    const t = setup(root, auditFile)
    await t.invoke(RUNS_CHANNEL.attach, LIVE, 80, 24)

    t.ptys[0]?.exit()
    await vi.waitFor(() => expect(t.statuses()).toEqual(['reconnecting']))
    expect(t.ptys).toHaveLength(1)

    await vi.advanceTimersByTimeAsync(250)
    await vi.waitFor(() => expect(t.statuses()).toEqual(['reconnecting', 'connected']))
    expect(t.ptys).toHaveLength(2)
    expect(t.viewerOf(t.ptys[1] as FakePty)).not.toBe(t.viewerOf(t.ptys[0] as FakePty))

    expect(t.ptys[1]?.args).toEqual(expect.arrayContaining(['ignore-size,read-only']))
  })

  it('gives up after the backoff runs out', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    const t = setup(root, auditFile)
    await t.invoke(RUNS_CHANNEL.attach, LIVE, 80, 24)

    for (const delay of [250, 1000, 3000]) {
      t.ptys.at(-1)?.exit()
      await vi.advanceTimersByTimeAsync(delay)
    }
    t.ptys.at(-1)?.exit()

    await vi.waitFor(() => expect(t.statuses().at(-1)).toBe('disconnected'))
    expect(t.ptys).toHaveLength(4)
  })

  it('stops reconnecting once the last viewer detaches', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    const t = setup(root, auditFile)
    await t.invoke(RUNS_CHANNEL.attach, LIVE, 80, 24)
    t.tmux.state.calls.length = 0

    t.ptys[0]?.exit()
    await vi.waitFor(() => expect(t.statuses()).toEqual(['reconnecting']))
    t.send(RUNS_CHANNEL.detach, LIVE)
    await vi.advanceTimersByTimeAsync(10_000)

    expect(t.ptys).toHaveLength(1)
    expect(t.tmux.callsTo('new-session')).toEqual([])
  })

  it('reports disconnected when the run window is gone', async () => {
    const t = setup(root, auditFile)
    await t.invoke(RUNS_CHANNEL.attach, LIVE, 80, 24)

    t.tmux.state.windows.clear()
    t.ptys[0]?.exit()

    await vi.waitFor(() => expect(t.statuses()).toEqual(['disconnected']))
    expect(t.ptys).toHaveLength(1)
  })

  it('drops the subscriptions of a reloaded page', async () => {
    const t = setup(root, auditFile)
    await t.invoke(RUNS_CHANNEL.attach, LIVE, 80, 24)

    t.contentsEvents.get('did-start-navigation')?.({ isMainFrame: true, isSameDocument: false })

    expect(t.ptys[0]?.killed).toBe(true)
  })

  it('stops a run: .stopped, Ctrl-C, then kill-window after the grace period', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    const t = setup(root, auditFile)
    const target = `=maru-test:=${LIVE}`

    const result = t.invoke(RUNS_CHANNEL.stop, LIVE)

    await vi.waitFor(() =>
      expect(t.tmux.callsTo('send-keys')).toEqual([['send-keys', '-t', target, 'C-c']]),
    )
    expect(await readFile(join(root, LIVE, '.stopped'), 'utf8')).toMatch(/^\d{4}-\d\d-\d\dT/)
    expect(t.tmux.callsTo('kill-window')).toEqual([])

    await vi.advanceTimersByTimeAsync(5000)
    expect(await result).toEqual({ ok: true })
    expect(t.tmux.callsTo('kill-window')).toEqual([['kill-window', '-t', target]])
    await expect(access(join(root, LIVE, 'ended_at'))).rejects.toThrow()
  })

  it('leaves the window alone when Ctrl-C ended it within the grace period', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    const t = setup(root, auditFile)

    const result = t.invoke(RUNS_CHANNEL.stop, LIVE)
    await vi.waitFor(() => expect(t.tmux.callsTo('send-keys')).toHaveLength(1))
    t.tmux.state.windows.clear()
    await vi.advanceTimersByTimeAsync(5000)

    expect(await result).toEqual({ ok: true })
    expect(t.tmux.callsTo('kill-window')).toEqual([])
  })

  it('refuses to stop a run that has ended', async () => {
    const t = setup(root, auditFile, { windows: [`maru-test:${ENDED}`] })
    expect(await t.invoke(RUNS_CHANNEL.stop, ENDED)).toMatchObject({ ok: false })
    await expect(access(join(root, ENDED, '.stopped'))).rejects.toThrow()
    expect(t.tmux.callsTo('send-keys')).toEqual([])
  })

  it('audits attach, detach with the input size, and stop, never the input itself', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    const t = setup(root, auditFile)
    await t.invoke(RUNS_CHANNEL.attach, LIVE, 80, 24)
    await t.invoke(RUNS_CHANNEL.control, LIVE, 'control')
    t.send(RUNS_CHANNEL.input, LIVE, 'secret-token-한글\r')
    t.send(RUNS_CHANNEL.detach, LIVE)
    const stopped = t.invoke(RUNS_CHANNEL.stop, LIVE)
    await vi.waitFor(() => expect(t.tmux.callsTo('send-keys')).toHaveLength(1))
    await vi.advanceTimersByTimeAsync(5000)
    await stopped

    await vi.waitFor(async () => expect(await auditLines()).toHaveLength(4))
    const lines = await auditLines()
    expect(lines.map((l) => [l.action, l.runId])).toEqual([
      ['attach', LIVE],
      ['control', LIVE],
      ['detach', LIVE],
      ['stop', LIVE],
    ])
    expect(lines[1]?.detail).toEqual({ control: 'control' })
    expect(lines[2]?.detail).toEqual({ inputBytes: Buffer.byteLength('secret-token-한글\r') })
    expect(lines.every((l) => (l as unknown as { client: string }).client === 'desktop')).toBe(true)
    expect(await readFile(auditFile, 'utf8')).not.toContain('secret-token')
    expect((await stat(auditFile)).mode & 0o777).toBe(0o600)
    expect((await stat(join(root, 'user-data', 'audit'))).mode & 0o777).toBe(0o700)
  })

  it('copies to and reads from the clipboard through main', async () => {
    const t = setup(root, auditFile)
    await t.invoke(RUNS_CHANNEL.copy, 'selected text')
    expect(t.clipboard.text).toBe('selected text')
    expect(await t.invoke(RUNS_CHANNEL.readClipboard)).toBe('selected text')
    await expect(t.invoke(RUNS_CHANNEL.copy, 42)).rejects.toThrow()
  })

  it('reaps unattached viewer sessions left by other processes only', async () => {
    const t = setup(root, auditFile, {
      sessions: [
        'maru-view-2-1\t1',
        'maru-view-4242-1\t0',
        'maru-test-runviewer\t0',
        'work\t0',
        'maru-view-1-3\t0',
      ],
    })
    await vi.waitFor(() =>
      expect(t.tmux.callsTo('kill-session')).toEqual([['kill-session', '-t', '=maru-view-1-3']]),
    )
  })

  it('closes every attachment and unregisters on dispose', async () => {
    const t = setup(root, auditFile)
    await t.invoke(RUNS_CHANNEL.attach, LIVE, 80, 24)

    t.dispose()
    t.dispose()

    expect(t.ptys[0]?.killed).toBe(true)
    expect(t.handlers.size).toBe(0)
    expect(t.listeners.size).toBe(0)
  })
})
