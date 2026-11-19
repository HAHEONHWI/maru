// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AssistantApi } from '../../shared/assistant'
import { LOCAL_LOCATION, sessionKey, type RunId, type RunsListing } from '../../shared/runs'
import { AssistantContext } from '../assistant/context'
import { createAssistantStore } from '../assistant/store'
import { UiProvider } from '../assistant/ui'
import type { SessionPaneApi } from '../runs/SessionTerminal'
import { PaneBody } from './PaneBodies'
import { createPane, resetPaneIds } from './splitTree'
import { resetWorkspaceState } from './workspaceStore'

const KEY = sessionKey({ kind: 'term', location: LOCAL_LOCATION, id: 'shell-1' as RunId })
const setScreenReader = vi.fn()
const reconnect = vi.fn()
const paneState = { interactive: true, canReconnect: false, status: 'Live' }

const LISTING: RunsListing = {
  locations: [{ id: LOCAL_LOCATION, kind: 'local', label: 'This Mac', problem: null }],
  runs: [],
  terminals: [{ key: KEY, location: LOCAL_LOCATION, name: 'shell-1', cwd: '~', persistent: true }],
}

vi.mock('../runs/useRuns', () => ({
  useRuns: () => ({ listing: LISTING, error: false, opening: new Set() }),
  refreshRuns: () => undefined,
  sessionOpened: () => undefined,
}))

const closePane = vi.fn()
vi.mock('./paneWindowContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./paneWindowContext')>()),
  useClosePane: () => closePane,
}))

vi.mock('../runs/SessionTerminal', async () => {
  const { useEffect } = await import('react')
  return {
    ConfirmAction: () => null,
    SessionTerminal: ({ onPaneApi }: { onPaneApi?: (api: SessionPaneApi | null) => void }) => {
      useEffect(() => {
        onPaneApi?.({
          findOpen: false,
          openFind: () => undefined,
          closeFind: () => undefined,
          screenReader: false,
          setScreenReader,
          status: paneState.status,
          canReconnect: paneState.canReconnect,
          reconnect,
          interactive: paneState.interactive,
        })
      }, [onPaneApi])
      return <div data-testid="session-terminal" />
    },
  }
})

const api = new Proxy(
  {},
  { get: (_, name) => (name === 'subscribe' ? () => () => undefined : async () => undefined) },
) as AssistantApi

function renderTerminalPane() {
  return render(
    <AssistantContext.Provider
      value={{
        store: createAssistantStore(api),
        platform: 'linux',
        versions: null,
        hasApprovals: false,
        connection: null,
        memory: null,
        workers: null,
        modelAccounts: null,
        workspaceLayout: null,
      }}
    >
      <UiProvider container={null}>
        <PaneBody
          pane={createPane('terminal', KEY, 'term-1')}
          focused
          maximized={false}
          onOpenConnection={() => undefined}
        />
      </UiProvider>
    </AssistantContext.Provider>,
  )
}

const closeTerminal = vi.fn()
const openTerminal = vi.fn()

beforeEach(() => {
  resetWorkspaceState()
  resetPaneIds()
  Object.assign(paneState, { interactive: true, canReconnect: false, status: 'Live' })
  closeTerminal.mockResolvedValue({ ok: true })
  ;(window as unknown as { maru: unknown }).maru = { runs: { closeTerminal, openTerminal } }
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('terminal pane chrome (#246)', () => {
  it('has exactly one header row with the live status in it', () => {
    const { container } = renderTerminalPane()
    const pane = screen.getByRole('region', { name: /terminal/i })
    expect(pane.querySelectorAll('header')).toHaveLength(1)
    const header = container.querySelector('header')
    if (!header) throw new Error('expected header')
    expect(within(header).getByRole('status').textContent).toBe('Live')
  })

  it('keeps Screen reader mode out of the header and in the overflow menu', async () => {
    renderTerminalPane()
    expect(screen.queryByRole('button', { name: 'Screen reader mode' })).toBeNull()
    const more = screen.getByRole('button', { name: 'More terminal options' })
    await act(async () => {
      fireEvent.pointerDown(more, { button: 0, ctrlKey: false, pointerType: 'mouse' })
    })
    const item = await screen.findByRole('menuitemcheckbox', { name: 'Screen reader mode' })
    expect(screen.getByRole('menuitem', { name: 'Change location or folder…' })).toBeTruthy()
    await act(async () => {
      fireEvent.click(item)
    })
    expect(setScreenReader).toHaveBeenCalledWith(true)
  })
})

describe('closing a terminal pane (#304)', () => {
  function shellExited() {
    Object.assign(paneState, { interactive: false, canReconnect: true, status: 'Disconnected' })
  }

  it('asks to confirm while the shell is live', () => {
    renderTerminalPane()
    fireEvent.click(screen.getByRole('button', { name: /^Close/ }))
    expect(screen.getByText('Maru ends the shell and anything still running in it.')).toBeTruthy()
    expect(closeTerminal).not.toHaveBeenCalled()
    expect(closePane).not.toHaveBeenCalled()
  })

  it('closes at once, without the confirm, when the shell already exited', async () => {
    shellExited()
    renderTerminalPane()
    expect(screen.getByRole('status').textContent).toBe('Shell ended')
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^Close/ }))
    })
    expect(screen.queryByText('Maru ends the shell and anything still running in it.')).toBeNull()
    expect(closeTerminal).toHaveBeenCalledWith(KEY)
    expect(closePane).toHaveBeenCalledTimes(1)
  })

  it('still closes the pane when ending the dead session fails', async () => {
    shellExited()
    closeTerminal.mockRejectedValue(new Error('gone'))
    renderTerminalPane()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^Close/ }))
    })
    expect(closePane).toHaveBeenCalledTimes(1)
  })

  it('offers Close anyway when Maru could not end a live shell', async () => {
    closeTerminal.mockResolvedValue({ ok: false, reason: 'unreachable' })
    renderTerminalPane()
    fireEvent.click(screen.getByRole('button', { name: /^Close/ }))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Close terminal' }))
    })
    expect(screen.getByRole('alert').textContent).toBe('Could not close the terminal.')
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Close anyway' }))
    })
    expect(closePane).toHaveBeenCalledTimes(1)
  })

  it('restarts the shell in the same place, in the same pane', async () => {
    shellExited()
    openTerminal.mockResolvedValue({
      ok: true,
      terminal: { key: 'term/local/shell-2', location: LOCAL_LOCATION, name: 'x', cwd: '~' },
    })
    renderTerminalPane()
    expect(screen.queryByRole('button', { name: 'Reconnect' })).toBeNull()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Restart shell' }))
    })
    expect(openTerminal).toHaveBeenCalledWith({ location: LOCAL_LOCATION, folder: '~' })
    expect(closeTerminal).toHaveBeenCalledWith(KEY)
    expect(closePane).not.toHaveBeenCalled()
  })
})
