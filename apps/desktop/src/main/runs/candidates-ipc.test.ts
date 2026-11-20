import { describe, expect, it, vi } from 'vitest'
import {
  LOCAL_LOCATION,
  NOTIFY_DEFAULTS,
  PLACE_DEFAULTS,
  type WorkspacesSettings,
} from '../../shared/runs'
import type { SshRunner, SshRunResult, WorkspacesStore } from '@chaeyn/maru-runner'
import { registerCandidatesIpc } from './candidates-ipc'

const settings = (): WorkspacesSettings => ({
  local: PLACE_DEFAULTS.local,
  remotes: [],
  defaultLocation: LOCAL_LOCATION,
  ...NOTIFY_DEFAULTS,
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
      ssh: { socketDir: '/tmp/s', hostKeys: 'ssh-config' },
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
    expect(runSsh.mock.calls[0]?.[0].join(' ')).not.toContain('StrictHostKeyChecking')
    expect(await handlers.get('runs:test-host')?.({}, 42)).toMatchObject({ ok: false })
  })
})
