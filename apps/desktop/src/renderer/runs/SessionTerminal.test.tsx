// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LOCAL_LOCATION, sessionKey, type RunId } from '../../shared/runs'
import { SessionTerminal } from './SessionTerminal'

vi.mock('./runTransport', () => ({
  sessionTransport: () => ({ attach: async () => ({ kind: 'live', control: 'control' }) }),
}))
vi.mock('./terminal/TerminalScreen', () => ({ TerminalScreen: () => <div /> }))
vi.mock('./terminal/useGhosttyTerminal', async () => {
  const { useEffect } = await import('react')
  return {
    useGhosttyTerminal: (transport: {
      attach: (cols: number, rows: number) => Promise<unknown>
    }) => {
      useEffect(() => {
        void transport.attach(80, 24)
      }, [transport])
      return {
        mount: () => undefined,
        session: { kind: 'live', status: 'connected' },
        announcement: '',
        screenReader: false,
        background: null,
        find: { open: false, openFind: vi.fn(), closeFind: vi.fn() },
        linkMenu: null,
        send: vi.fn(),
        reconnect: vi.fn(),
      }
    },
  }
})

const KEY = sessionKey({ kind: 'term', location: LOCAL_LOCATION, id: 'shell-1' as RunId })

function pointer(coarse: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: coarse && query === '(pointer: coarse)',
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }))
}

function renderShell(variant: 'pane' | 'rail') {
  render(
    <SessionTerminal
      sessionKey={KEY}
      kind="term"
      variant={variant}
      label="Terminal shell-1"
      screenLabel="Shell"
      title={null}
    />,
  )
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('SessionTerminal on desktop and touch (#246)', () => {
  it('hides the quick key bar on a desktop pointer', async () => {
    pointer(false)
    renderShell('pane')
    await act(async () => undefined)
    expect(screen.queryByRole('group', { name: 'Quick keys' })).toBeNull()
  })

  it('shows the quick key bar on a touch screen', async () => {
    pointer(true)
    renderShell('pane')
    expect(await screen.findByRole('group', { name: 'Quick keys' })).toBeTruthy()
  })

  it('has no Screen reader mode button inside a pane', () => {
    pointer(false)
    renderShell('pane')
    expect(screen.queryByRole('button', { name: 'Screen reader mode' })).toBeNull()
  })
})
