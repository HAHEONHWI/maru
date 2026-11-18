import { describe, expect, it, vi } from 'vitest'
import {
  LOCAL_LOCATION,
  NOTIFY_DEFAULTS,
  PLACE_DEFAULTS,
  type WorkspacesSettings,
} from '../../shared/runs'
import {
  gatewayHost,
  isLoopback,
  testSshHost,
  WORKER_RUNS_ROOT,
  workspaceCandidates,
  type SshRunner,
  type SshRunResult,
} from './candidates'
import { registerCandidatesIpc } from './candidates-ipc'
import type { WorkspacesStore } from './settings'

const settings = (hosts: string[] = []): WorkspacesSettings => ({
  local: PLACE_DEFAULTS.local,
  remotes: hosts.map((host) => ({ host, ...PLACE_DEFAULTS.ssh })),
  defaultLocation: LOCAL_LOCATION,
  ...NOTIFY_DEFAULTS,
})

const node = (fields: Record<string, unknown>) => ({ nodeId: 'n1', paired: true, ...fields })

describe('gatewayHost', () => {
  it('takes the host of a remote Gateway URL', () => {
    expect(gatewayHost('ws://gateway-box:18789', 'test-mac')).toBe('gateway-box')
    expect(gatewayHost('wss://gw.example.com/ws', 'test-mac')).toBe('gw.example.com')
    expect(gatewayHost('ws://192.0.2.10:18789', 'test-mac')).toBe('192.0.2.10')
  })

  it('ignores this computer, loopback, IPv6 literals, and junk', () => {
    expect(gatewayHost('ws://127.0.0.1:18789', 'test-mac')).toBeNull()
    expect(gatewayHost('ws://localhost:18789', 'test-mac')).toBeNull()
    expect(gatewayHost('ws://[::1]:18789', 'test-mac')).toBeNull()
    expect(gatewayHost('ws://Test-Mac.local:18789', 'test-mac')).toBeNull()
    expect(gatewayHost('ws://[2001:db8::1]:18789', 'test-mac')).toBeNull()
    expect(gatewayHost('not a url', 'test-mac')).toBeNull()
    expect(gatewayHost(null, 'test-mac')).toBeNull()
  })

  it('knows loopback addresses', () => {
    expect(isLoopback('127.0.1.1')).toBe(true)
    expect(isLoopback('[::1]')).toBe(true)
    expect(isLoopback('192.0.2.1')).toBe(false)
  })
})

describe('workspaceCandidates', () => {
  it('recommends the Gateway host with the Worker runs folder', () => {
    const result = workspaceCandidates({
      gatewayUrl: 'ws://gateway-box:18789',
      nodes: null,
      hostname: 'test-mac',
      settings: settings(),
    })
    expect(result).toEqual([
      {
        source: 'gateway',
        label: 'gateway-box',
        detail: expect.stringContaining('Gateway'),
        suggested: {
          host: 'gateway-box',
          session: PLACE_DEFAULTS.ssh.session,
          root: WORKER_RUNS_ROOT,
        },
      },
    ])
  })

  it('adds paired computers other than this one, by address or by name', () => {
    const result = workspaceCandidates({
      gatewayUrl: 'ws://127.0.0.1:18789',
      nodes: {
        nodes: [
          node({ displayName: 'Test Mac', platform: 'macos' }),
          node({ nodeId: 'n2', displayName: 'Test Laptop', platform: 'macos' }),
          node({
            nodeId: 'n3',
            displayName: 'build-box',
            platform: 'linux',
            remoteIp: '192.0.2.7',
          }),
          node({ nodeId: 'n4', displayName: 'lab', platform: 'linux' }),
          node({ nodeId: 'n5', displayName: 'Unpaired', paired: false }),
          node({ nodeId: 'n6', displayName: 'gateway-node', remoteIp: '127.0.0.1' }),
          node({
            nodeId: 'n7',
            displayName: 'Test Phone',
            platform: 'ios',
            remoteIp: '::ffff:192.0.2.9',
          }),
        ],
      },
      hostname: 'test-mac.local',
      settings: settings(),
    })
    expect(result.map((c) => [c.source, c.label, c.suggested.host])).toEqual([
      ['node', 'Test Laptop', 'test-laptop.local'],
      ['node', 'build-box', '192.0.2.7'],
      ['node', 'lab', 'lab'],
    ])
  })

  it('never suggests a host that is already a location or found twice', () => {
    const result = workspaceCandidates({
      gatewayUrl: 'ws://gateway-box:18789',
      nodes: {
        nodes: [
          node({ displayName: 'gateway-box', platform: 'linux' }),
          node({ nodeId: 'n2', displayName: 'lab', platform: 'linux' }),
        ],
      },
      hostname: 'test-mac',
      settings: settings(['me@LAB']),
    })
    expect(result.map((c) => c.suggested.host)).toEqual(['gateway-box'])
  })

  it('suggests nothing for a local Gateway and an odd node list', () => {
    expect(
      workspaceCandidates({
        gatewayUrl: 'ws://localhost:18789',
        nodes: { nodes: [42, { displayName: 'x' }, node({ displayName: '!!!' })] },
        hostname: 'test-mac',
        settings: settings(),
      }),
    ).toEqual([])
  })
})

const ran =
  (fields: Partial<SshRunResult>): SshRunner =>
  async () => ({
    code: 0,
    stdout: '',
    stderr: '',
    timedOut: false,
    ...fields,
  })

describe('testSshHost', () => {
  const target = { host: 'test-box', socketDir: '/tmp/s' }

  it('logs in once without prompting and reports tmux', async () => {
    const run = vi.fn<SshRunner>(ran({ stdout: 'maru-tmux=1\n' }))
    expect(await testSshHost(target, run)).toEqual({ ok: true, tmux: true })
    const args = run.mock.calls[0]?.[0] ?? []
    expect(args).toContain('BatchMode=yes')
    expect(args.at(-2)).toBe('test-box')
    expect(await testSshHost(target, ran({ stdout: 'maru-tmux=0\n' }))).toEqual({
      ok: true,
      tmux: false,
    })
  })

  it.each([
    ['me@test-box: Permission denied (publickey).', 'no-key', /refused the ssh key/],
    ['Host key verification failed.', 'host-key-unknown', /not a known host/],
    [
      '@ WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED! @\nHost key verification failed.',
      'host-key-changed',
      /host key of test-box changed/,
    ],
    [
      'ssh: Could not resolve hostname test-box: Name or service not known',
      'unknown-host',
      /Could not find/,
    ],
    ['ssh: connect to host test-box port 22: Connection refused', 'unreachable', /Could not reach/],
  ])('explains %s', async (stderr, problem, reason) => {
    const result = await testSshHost(target, ran({ code: 255, stderr }))
    expect(result).toMatchObject({ ok: false, problem })
    expect(result.ok ? '' : result.reason).toMatch(reason)
  })

  it('reports a timeout, a missing ssh, and a bad host without running ssh', async () => {
    expect(await testSshHost(target, ran({ code: null, timedOut: true }))).toMatchObject({
      ok: false,
      problem: 'timeout',
    })
    expect(await testSshHost(target, ran({ code: null }))).toMatchObject({
      ok: false,
      problem: 'no-ssh',
    })
    const run = vi.fn<SshRunner>(ran({}))
    expect(await testSshHost({ ...target, host: '-oProxyCommand=x' }, run)).toMatchObject({
      ok: false,
      problem: 'unknown-host',
    })
    expect(run).not.toHaveBeenCalled()
  })
})

describe('registerCandidatesIpc', () => {
  function setup(listNodes: () => Promise<unknown>) {
    const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
    const ipcMain = {
      handle: vi.fn((channel: string, handler: (event: unknown, ...args: unknown[]) => unknown) => {
        handlers.set(channel, handler)
      }),
      removeHandler: vi.fn((channel: string) => handlers.delete(channel)),
    }
    const store = { load: async () => ({ settings: settings(), recentFolders: {}, fromEnv: [] }) }
    const runSsh = vi.fn<SshRunner>(ran({ stdout: 'maru-tmux=1\n' }))
    const dispose = registerCandidatesIpc({
      ipcMain: ipcMain as never,
      settings: store as unknown as WorkspacesStore,
      gatewayUrl: () => 'ws://gateway-box:18789',
      listNodes,
      hostname: 'test-mac',
      socketDir: '/tmp/s',
      runSsh,
    })
    return { handlers, dispose, runSsh }
  }

  it('lists the Gateway host even when the node list is not allowed', async () => {
    const { handlers, dispose } = setup(() => Promise.reject(new Error('missing scope')))
    const list = (await handlers.get('runs:candidates')?.({})) as { label: string }[]
    expect(list.map((c) => c.label)).toEqual(['gateway-box'])
    dispose()
    expect(handlers.size).toBe(0)
  })

  it('tests a host through ssh', async () => {
    const { handlers, runSsh } = setup(async () => ({ nodes: [] }))
    expect(await handlers.get('runs:test-host')?.({}, ' test-box ')).toEqual({
      ok: true,
      tmux: true,
    })
    expect(runSsh.mock.calls[0]?.[0]).toContain('test-box')
    expect(await handlers.get('runs:test-host')?.({}, 42)).toMatchObject({ ok: false })
  })
})
