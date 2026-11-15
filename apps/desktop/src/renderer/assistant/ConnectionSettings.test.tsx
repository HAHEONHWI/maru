// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AssistantApi } from '../../shared/assistant'
import type { ConnectionApi, ConnectionView } from '../../shared/connection'
import { AssistantApp } from './AssistantPanel'

afterEach(cleanup)

const view = (extra: Partial<ConnectionView> = {}): ConnectionView => ({
  url: 'ws://127.0.0.1:18789',
  hasToken: false,
  source: 'default',
  status: { kind: 'unavailable', reason: 'AUTH_TOKEN_MISSING' },
  canSaveToken: true,
  ...extra,
})

function connectionApi(initial = view()) {
  let current = initial
  const api = {
    get: vi.fn(async () => current),
    save: vi.fn(async () => {
      current = { ...current, hasToken: true, source: 'saved' as const }
      return { ok: true as const, view: current }
    }),
    test: vi.fn(async () => ({
      kind: 'auth-failed' as const,
      reason: 'The Gateway rejected this token.',
    })),
    onChange: vi.fn(() => () => undefined),
  } satisfies ConnectionApi
  return api
}

function disconnectedAssistant(): AssistantApi {
  return {
    snapshot: vi.fn(async () => ({
      index: {
        connection: { kind: 'unavailable', reason: 'AUTH_TOKEN_MISSING' } as const,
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
  expect(await screen.findByRole('heading', { name: 'Connect to your Gateway' })).toBeTruthy()
  expect(screen.getByRole('status').textContent).toContain('Authentication failed')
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
    })
    expect(screen.queryByLabelText('New Gateway token')).toBeNull()
  })

  it('shows the test result and clears a saved token on save', async () => {
    const api = connectionApi(view({ hasToken: true, source: 'saved' }))
    await openConnectionFromEmptyState(api)

    fireEvent.click(screen.getByRole('button', { name: 'Test connection' }))
    expect(
      await screen.findByText('Authentication failed. The Gateway rejected this token.'),
    ).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText('Saved. Reconnecting with the new settings.')
    expect(api.save).toHaveBeenCalledWith({ url: 'ws://127.0.0.1:18789', token: { kind: 'clear' } })
  })

  it('blocks saving a URL that is not a WebSocket URL', async () => {
    const url = await openConnectionFromEmptyState(connectionApi())
    fireEvent.change(url, { target: { value: 'http://gateway.example.com' } })
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true)
  })
})
