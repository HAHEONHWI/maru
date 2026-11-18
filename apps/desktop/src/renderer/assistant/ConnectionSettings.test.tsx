// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AssistantApi, ConnectionState } from '../../shared/assistant'
import type {
  ConnectionApi,
  ConnectionView,
  MaruServerView,
  TestResult,
} from '../../shared/connection'
import { AssistantApp } from './AssistantPanel'

afterEach(cleanup)

const DEVICE_ID = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90'
const WAITING: ConnectionState = {
  kind: 'pairing-required',
  requestId: 'req-1',
  deviceId: DEVICE_ID,
}

const view = (extra: Partial<ConnectionView> = {}): ConnectionView => ({
  url: 'ws://127.0.0.1:18789',
  hasToken: false,
  hasCfAccessClientId: false,
  hasCfAccessClientSecret: false,
  source: 'default',
  status: {
    kind: 'unavailable',
    problem: { code: 'gateway-auth-failed', detail: 'AUTH_TOKEN_MISSING: token missing' },
  },
  canSaveToken: true,
  deviceId: DEVICE_ID,
  deviceUnsavedReason: null,
  ...extra,
})

function connectionApi(initial = view()) {
  let current = initial
  const api = {
    get: vi.fn(async () => current),
    save: vi.fn(async () => {
      current = {
        ...current,
        hasToken: true,
        hasCfAccessClientId: true,
        hasCfAccessClientSecret: true,
        source: 'saved' as const,
      }
      return { ok: true as const, view: current }
    }),
    test: vi.fn(async (): Promise<TestResult> => ({
      kind: 'failed',
      problem: { code: 'gateway-auth-failed', detail: 'AUTH_TOKEN_MISMATCH: token mismatch' },
    })),
    copyDiagnostics: vi.fn(async () => undefined),
    openLogs: vi.fn(async () => undefined),
    onChange: vi.fn(() => () => undefined),
    maruServer: maruServerApi(),
  } satisfies ConnectionApi
  return api
}

function maruServerApi() {
  let current: MaruServerView = { url: null, status: { kind: 'off' } }
  let listener: ((view: MaruServerView) => void) | null = null
  const set = (next: MaruServerView) => {
    current = next
    listener?.(next)
  }
  return {
    get: vi.fn(async () => current),
    pair: vi.fn(async ({ url, code }: { url: string; code: string }) => {
      if (code !== 'GOOD01') {
        return { ok: false as const, error: 'The pairing code is unknown, used, or expired.' }
      }
      set({ url, status: { kind: 'connecting' } })
      return { ok: true as const, view: current }
    }),
    remove: vi.fn(async () => {
      set({ url: null, status: { kind: 'off' } })
      return current
    }),
    onChange: vi.fn((next: (view: MaruServerView) => void) => {
      listener = next
      return () => {
        listener = null
      }
    }),
    set,
  }
}

function disconnectedAssistant(
  connection: ConnectionState = {
    kind: 'unavailable',
    problem: { code: 'gateway-auth-failed', detail: 'AUTH_TOKEN_MISSING: token missing' },
  },
): AssistantApi {
  return {
    snapshot: vi.fn(async () => ({
      index: {
        connection,
        agents: [],
        sessions: [],
        routines: [],
      },
      runs: [],
      subagents: [],
    })),
    openSession: vi.fn(async () => []),
    readSession: vi.fn(async () => []),
    send: vi.fn(async () => ({ ok: true as const, runId: 'run-1' })),
    abort: vi.fn(async () => undefined),
    controls: vi.fn(() => new Promise<never>(() => undefined)),
    patchSession: vi.fn(async () => ({ ok: false as const, error: 'unused' })),
    react: vi.fn(async () => ({ ok: true as const, reactions: [] })),
    listReactions: vi.fn(async () => ({})),
    setRoutineEnabled: vi.fn(async () => ({ ok: true as const })),
    updateRoutineSchedule: vi.fn(async () => ({ ok: true as const })),
    runRoutine: vi.fn(async () => ({ ok: true as const })),
    deleteAgent: vi.fn(async () => ({ ok: false as const, error: 'unavailable' })),
    createGroupSession: vi.fn(async (input) => ({
      ok: true as const,
      sessionKey: input.sessionKey,
    })),
    deleteGroupSession: vi.fn(async () => ({ ok: true as const })),
    setSessionLabel: vi.fn(async () => ({ ok: true as const })),
    agentToAgentPolicy: vi.fn(async () => ({
      ok: true as const,
      policy: { enabled: true, allow: null, canPatch: true },
    })),
    enableAgentToAgent: vi.fn(async () => ({ ok: true as const })),
    openRoutineSession: vi.fn(async () => ({ ok: false as const, error: 'No session yet' })),
    requestScopeUpgrade: vi.fn(async () => undefined),
    subscribe: vi.fn(() => () => undefined),
  }
}

async function openConnectionFromEmptyState(connection: ConnectionApi) {
  render(
    <AssistantApp
      api={disconnectedAssistant()}
      platform="linux"
      versions={null}
      hasApprovals={false}
      connection={connection}
    />,
  )
  expect(
    await screen.findByRole('heading', { name: 'The Gateway rejected the token.' }),
  ).toBeTruthy()
  expect(screen.getByRole('status').textContent).toContain('The Gateway rejected the token.')
  fireEvent.click(screen.getByRole('button', { name: 'Open Connection settings' }))
  return screen.findByRole('textbox', { name: 'Gateway URL' })
}

describe('Connection settings', () => {
  it('opens from the disconnected empty state and saves a new URL and token', async () => {
    const api = connectionApi()
    const url = await openConnectionFromEmptyState(api)

    fireEvent.change(url, { target: { value: 'wss://gateway.example.com' } })
    fireEvent.click(screen.getByRole('button', { name: 'Set token' }))
    fireEvent.change(screen.getByLabelText('New Gateway token'), {
      target: { value: 'synthetic-token' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByText('Saved. Reconnecting with the new settings.')).toBeTruthy()
    expect(api.save).toHaveBeenCalledWith({
      url: 'wss://gateway.example.com',
      token: { kind: 'replace', value: 'synthetic-token' },
      cfAccessClientId: { kind: 'keep' },
      cfAccessClientSecret: { kind: 'keep' },
    })
    expect(screen.queryByLabelText('New Gateway token')).toBeNull()
  })

  it('saves Cloudflare Access credentials from the optional section', async () => {
    const api = connectionApi()
    await openConnectionFromEmptyState(api)

    expect(screen.getByRole('heading', { name: 'Cloudflare Access (optional)' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Set Client ID' }))
    fireEvent.change(screen.getByLabelText('Cloudflare Access Client ID'), {
      target: { value: 'client.access' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Set Client Secret' }))
    fireEvent.change(screen.getByLabelText('Cloudflare Access Client Secret'), {
      target: { value: 'client-secret' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByText('Saved. Reconnecting with the new settings.')).toBeTruthy()
    expect(api.save).toHaveBeenCalledWith({
      url: 'ws://127.0.0.1:18789',
      token: { kind: 'keep' },
      cfAccessClientId: { kind: 'replace', value: 'client.access' },
      cfAccessClientSecret: { kind: 'replace', value: 'client-secret' },
    })
  })

  it('shows the test result and clears a saved token on save', async () => {
    const api = connectionApi(view({ hasToken: true, source: 'saved' }))
    await openConnectionFromEmptyState(api)

    fireEvent.click(screen.getByRole('button', { name: 'Test connection' }))
    expect(await screen.findByText('AUTH_TOKEN_MISMATCH: token mismatch')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText('Saved. Reconnecting with the new settings.')
    expect(api.save).toHaveBeenCalledWith({
      url: 'ws://127.0.0.1:18789',
      token: { kind: 'clear' },
      cfAccessClientId: { kind: 'keep' },
      cfAccessClientSecret: { kind: 'keep' },
    })
  })

  it('shows Access rejected from Test connection', async () => {
    const api = connectionApi()
    api.test.mockResolvedValue({
      kind: 'failed' as const,
      problem: { code: 'access-rejected', detail: 'Cloudflare Access rejected the request.' },
    })
    await openConnectionFromEmptyState(api)
    fireEvent.click(screen.getByRole('button', { name: 'Test connection' }))
    expect(
      await screen.findByText('Cloudflare Access rejected the request.', { selector: 'p' }),
    ).toBeTruthy()
    expect(
      screen.getAllByText('Check the Access client id and secret in Connection settings.').length,
    ).toBeGreaterThan(0)
  })

  it('names the cause and the next step instead of a bare connection lost', async () => {
    render(
      <AssistantApp
        api={disconnectedAssistant({
          kind: 'reconnecting',
          retryInMs: null,
          problem: { code: 'dns', detail: 'getaddrinfo ENOTFOUND gateway.example.com' },
        })}
        platform="linux"
        versions={null}
        connection={connectionApi()}
        hasApprovals={false}
      />,
    )
    expect(
      await screen.findByRole('heading', { name: 'Can’t find the Gateway host.' }),
    ).toBeTruthy()
    expect(screen.getByText('getaddrinfo ENOTFOUND gateway.example.com')).toBeTruthy()
    const banner = screen.getByRole('status')
    expect(banner.textContent).toContain('Can’t find the Gateway host.')
    expect(banner.textContent).toContain('Check the host name in the Gateway URL')
    expect(banner.textContent).not.toContain('Connection lost')
  })

  it('shows the approve command and device code while the Gateway waits for approval', async () => {
    render(
      <AssistantApp
        api={disconnectedAssistant(WAITING)}
        platform="linux"
        versions={null}
        hasApprovals={false}
        connection={connectionApi(view({ status: WAITING }))}
      />,
    )

    expect(
      await screen.findByRole('heading', { name: 'Waiting for approval on your Gateway' }),
    ).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'Connect to your Gateway' })).toBeNull()
    const banner = screen.getByRole('status')
    expect(banner.textContent).toBe('Waiting for approval on your Gateway')
    expect(screen.getByText('Approve device a1b2c3d4 on the Gateway host:')).toBeTruthy()
    expect(screen.getByText('openclaw devices approve req-1')).toBeTruthy()
    expect(screen.getByText(/connects once you approve it/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Open Connection settings' }))
    await screen.findByRole('textbox', { name: 'Gateway URL' })
    const settings = within(screen.getByRole('dialog'))
    expect(settings.getByText('This device')).toBeTruthy()
    expect(settings.getByText('a1b2c3d4')).toBeTruthy()
    expect(settings.getByText('openclaw devices approve req-1')).toBeTruthy()
  })

  it('copies diagnostics, opens the log folder, and says why the identity is not saved', async () => {
    const api = connectionApi(
      view({ deviceUnsavedReason: 'secure storage did not answer within 10 s' }),
    )
    await openConnectionFromEmptyState(api)
    const settings = within(screen.getByRole('dialog'))
    expect(settings.getByText('This run only')).toBeTruthy()
    expect(settings.getByText(/secure storage did not answer within 10 s/)).toBeTruthy()
    fireEvent.click(settings.getByRole('button', { name: 'Copy diagnostics' }))
    expect(await settings.findByRole('button', { name: 'Copied' })).toBeTruthy()
    fireEvent.click(settings.getByRole('button', { name: 'Open logs folder' }))
    expect(api.copyDiagnostics).toHaveBeenCalledTimes(1)
    expect(api.openLogs).toHaveBeenCalledTimes(1)
  })

  it('shows the pairing hint from Test connection', async () => {
    const api = connectionApi()
    api.test.mockResolvedValue({
      kind: 'pairing-required' as const,
      requestId: null,
      deviceId: DEVICE_ID,
    })
    await openConnectionFromEmptyState(api)
    fireEvent.click(screen.getByRole('button', { name: 'Test connection' }))

    const result = await screen.findByText('openclaw devices list')
    expect(result.closest('[role="status"]')?.textContent).toContain(
      'Waiting for approval on your Gateway',
    )
    expect(
      screen.getByText('Find the request from device a1b2c3d4 on the Gateway host:'),
    ).toBeTruthy()
  })

  it('blocks saving a URL that is not a WebSocket URL', async () => {
    const url = await openConnectionFromEmptyState(connectionApi())
    fireEvent.change(url, { target: { value: 'http://gateway.example.com' } })
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('pairs a Maru Server, shows its live status, and removes it', async () => {
    const api = connectionApi()
    await openConnectionFromEmptyState(api)
    const settings = within(screen.getByRole('dialog'))
    const address = await settings.findByRole('textbox', { name: 'Maru Server address' })
    expect(settings.getByText(/^Off\. Pair a Maru Server/)).toBeTruthy()
    const pair = settings.getByRole('button', { name: 'Pair' }) as HTMLButtonElement
    expect(pair.disabled).toBe(true)

    fireEvent.change(address, { target: { value: 'https://maru.example.com' } })
    fireEvent.change(settings.getByRole('textbox', { name: 'Pairing code' }), {
      target: { value: 'USED01' },
    })
    expect(pair.disabled).toBe(true)
    fireEvent.change(address, { target: { value: 'wss://maru.example.com' } })
    fireEvent.click(pair)
    expect(await settings.findByText('The pairing code is unknown, used, or expired.')).toBeTruthy()

    fireEvent.change(settings.getByRole('textbox', { name: 'Pairing code' }), {
      target: { value: 'GOOD01' },
    })
    fireEvent.click(settings.getByRole('button', { name: 'Pair' }))
    expect(await settings.findByText('wss://maru.example.com')).toBeTruthy()
    expect(api.maruServer.pair).toHaveBeenLastCalledWith({
      url: 'wss://maru.example.com',
      code: 'GOOD01',
    })

    act(() => api.maruServer.set({ url: 'wss://maru.example.com', status: { kind: 'connected' } }))
    expect(settings.getByText('Connected')).toBeTruthy()
    act(() =>
      api.maruServer.set({
        url: 'wss://maru.example.com',
        status: {
          kind: 'refused',
          code: 'revoked',
          reason: 'This device was revoked on the server. Pair it again to reconnect.',
        },
      }),
    )
    expect(settings.getByText(/was revoked on the server/)).toBeTruthy()

    fireEvent.click(settings.getByRole('button', { name: 'Remove' }))
    expect(await settings.findByRole('textbox', { name: 'Maru Server address' })).toBeTruthy()
  })
})
