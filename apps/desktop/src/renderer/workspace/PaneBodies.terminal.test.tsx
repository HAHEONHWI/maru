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

const LISTING: RunsListing = {
  locations: [{ id: LOCAL_LOCATION, kind: 'local', label: 'This Mac', problem: null }],
  runs: [],
  terminals: [{ key: KEY, location: LOCAL_LOCATION, name: 'shell-1', cwd: '~', persistent: true }],
}

vi.mock('../runs/useRuns', () => ({
  useRuns: () => ({ listing: LISTING, error: false }),
  refreshRuns: () => undefined,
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
          status: 'Live',
          canReconnect: false,
          reconnect: () => undefined,
          interactive: true,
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
        jobs: null,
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

beforeEach(() => {
  resetWorkspaceState()
  resetPaneIds()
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
