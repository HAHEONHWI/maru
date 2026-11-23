// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AssistantApi } from '../../shared/assistant'
import type { MaruServerView } from '../../shared/connection'
import { AssistantApp } from './AssistantPanel'
import { ConnectionSettings } from './ConnectionSettings'

afterEach(cleanup)

const URL = 'wss://maru.example.com'
const REVOKED: MaruServerView = {
  url: URL,
  status: {
    kind: 'refused',
    code: 'revoked',
    reason: 'This device was revoked on the server. Pair it again to reconnect.',
  },
}

function maruServerApi(initial: MaruServerView = { url: null, status: { kind: 'off' } }) {
  let current = initial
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
    move: vi.fn(async (url: string) => {
      set({ url, status: { kind: 'connecting' } })
      return { ok: true as const, view: current }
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

function disconnectedAssistant(): AssistantApi {
  return {
    snapshot: vi.fn(async () => ({
      index: {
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
    openRoutineSession: vi.fn(async () => ({ ok: false as const, error: 'No session yet' })),
    subscribe: vi.fn(() => () => undefined),
  }
}

function expectNoGatewayRows() {
  expect(screen.queryByRole('textbox', { name: 'Gateway URL' })).toBeNull()
  expect(screen.queryByText('Token')).toBeNull()
  expect(screen.queryByText('Cloudflare Access (optional)')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Test connection' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Copy diagnostics' })).toBeNull()
  expect(screen.queryByText('This device')).toBeNull()
}

describe('Connection settings', () => {
  it('opens from the empty state with the Maru Server card only', async () => {
    const maruServer = maruServerApi()
    render(
      <AssistantApp
        api={disconnectedAssistant()}
        platform="linux"
        versions={null}
        hasApprovals={false}
        connection={{ maruServer }}
      />,
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Open Connection settings' }))
    const settings = within(await screen.findByRole('dialog'))
    expect(await settings.findByRole('textbox', { name: 'Maru Server address' })).toBeTruthy()
    expect(settings.getAllByRole('heading').map((item) => item.textContent)).toContain(
      'Maru Server',
    )
    expectNoGatewayRows()
  })

  it('pairs a Maru Server while off and shows a refused code', async () => {
    const maruServer = maruServerApi()
    render(<ConnectionSettings api={{ maruServer }} />)
    const address = await screen.findByRole('textbox', { name: 'Maru Server address' })
    expect(screen.getByText(/^Off\. Pair a Maru Server/)).toBeTruthy()
    const pair = screen.getByRole('button', { name: 'Pair' }) as HTMLButtonElement
    expect(pair.disabled).toBe(true)

    fireEvent.change(address, { target: { value: 'https://maru.example.com' } })
    fireEvent.change(screen.getByRole('textbox', { name: 'Pairing code' }), {
      target: { value: 'USED01' },
    })
    expect(pair.disabled).toBe(true)
    fireEvent.change(address, { target: { value: URL } })
    fireEvent.click(pair)
    expect(await screen.findByText('The pairing code is unknown, used, or expired.')).toBeTruthy()

    fireEvent.change(screen.getByRole('textbox', { name: 'Pairing code' }), {
      target: { value: 'GOOD01' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Pair' }))
    expect(await screen.findByText(URL)).toBeTruthy()
    expect(maruServer.pair).toHaveBeenLastCalledWith({ url: URL, code: 'GOOD01' })
    expectNoGatewayRows()
  })

  it('shows the paired server, its live status, and removes it', async () => {
    const maruServer = maruServerApi({ url: URL, status: { kind: 'connected' } })
    render(<ConnectionSettings api={{ maruServer }} />)
    expect(await screen.findByText(URL)).toBeTruthy()
    expect(screen.getByText('Connected')).toBeTruthy()
    expect(screen.getByText('Every bot in the sidebar runs on this server.')).toBeTruthy()
    expectNoGatewayRows()

    act(() =>
      maruServer.set({
        url: URL,
        status: { kind: 'reconnecting', retryInMs: 4000, reason: 'socket closed' },
      }),
    )
    expect(screen.getByText('Reconnecting in 4 s')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    expect(await screen.findByRole('textbox', { name: 'Maru Server address' })).toBeTruthy()
    expect(maruServer.remove).toHaveBeenCalledTimes(1)
  })

  it('points the paired server at a new address without pairing again', async () => {
    const maruServer = maruServerApi({ url: URL, status: { kind: 'connected' } })
    render(<ConnectionSettings api={{ maruServer }} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Change address' }))
    const address = screen.getByRole('textbox', { name: 'New server address' })
    const save = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement
    expect(save.disabled).toBe(true)
    fireEvent.change(address, { target: { value: 'not an address' } })
    expect(save.disabled).toBe(true)
    fireEvent.change(address, { target: { value: 'wss://new.example.com' } })
    fireEvent.click(save)
    expect(await screen.findByText('wss://new.example.com')).toBeTruthy()
    expect(maruServer.move).toHaveBeenCalledWith('wss://new.example.com')
    expect(maruServer.pair).not.toHaveBeenCalled()
  })

  it('shows why the server refused this device', async () => {
    render(<ConnectionSettings api={{ maruServer: maruServerApi(REVOKED) }} />)
    expect(await screen.findByText(/was revoked on the server/)).toBeTruthy()
    expect(screen.getByText(/was revoked on the server/).closest('.status-line')).toBeTruthy()
    expect(
      screen
        .getByText(/was revoked on the server/)
        .closest('[data-tone]')
        ?.getAttribute('data-tone'),
    ).toBe('error')
    expect(screen.getByRole('button', { name: 'Remove' })).toBeTruthy()
  })

  it('says pairing needs the desktop app in the browser preview', () => {
    render(<ConnectionSettings api={null} />)
    expect(screen.getByText('Browser preview')).toBeTruthy()
    expectNoGatewayRows()
  })
})
