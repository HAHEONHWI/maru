/** @vitest-environment jsdom */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LOCAL_LOCATION, sessionKey, type RunId, type RunsApi } from '../../shared/runs'
import { resetLaunchRequests, subscribeRunLaunch } from '../runs/launchRequests'
import { createDefaultWorkspaceLayout } from '../../shared/workspace-layout'
import { AssistantContext, type AssistantEnvironment } from '../assistant/context'
import type { AssistantStore } from '../assistant/store'
import { NewPanePicker } from './NewPanePicker'
import { createPane, findPane, listPanes } from './splitTree'
import {
  getWorkspaceState,
  hydrateWorkspace,
  resetWorkspaceState,
  splitFocusedPane,
} from './workspaceStore'

afterEach(() => {
  cleanup()
  resetWorkspaceState()
  resetLaunchRequests()
  window.localStorage.clear()
})

const TERM = sessionKey({ kind: 'term', location: LOCAL_LOCATION, id: 'shell-9' as RunId })

function stubRuns(): RunsApi['openTerminal'] {
  const openTerminal = vi.fn(async () => ({
    ok: true as const,
    terminal: { key: TERM, location: LOCAL_LOCATION, name: 'shell-9', cwd: '~', persistent: true },
  })) as unknown as RunsApi['openTerminal']
  Object.defineProperty(window, 'maru', {
    configurable: true,
    value: { runs: { openTerminal, list: vi.fn(async () => null) } },
  })
  return openTerminal
}

function chatAndPicker(): string {
  hydrateWorkspace(createDefaultWorkspaceLayout(createPane('chat', null, 'chat-1')), null)
  const newId = splitFocusedPane('row')
  if (!newId) throw new Error('expected picker')
  return newId
}

function renderPicker(paneId: string) {
  const store = {
    getState: () => ({ view: null }),
    dispatch: vi.fn(),
    subscribe: () => () => undefined,
  } as unknown as AssistantStore
  const environment: AssistantEnvironment = {
    store,
    platform: 'linux',
    versions: null,
    hasApprovals: false,
    connection: null,
    memory: null,
    jobs: null,
    workers: null,
    modelAccounts: null,
    workspaceLayout: null,
  }
  const view = render(
    <AssistantContext.Provider value={environment}>
      <div data-pane-id={paneId}>
        <NewPanePicker paneId={paneId} />
      </div>
    </AssistantContext.Provider>,
  )
  return { ...view, dispatch: store.dispatch }
}

describe('NewPanePicker', () => {
  it('moves focus with arrow keys between options', () => {
    hydrateWorkspace(createDefaultWorkspaceLayout(createPane('chat', null, 'chat-1')), null)
    const newId = splitFocusedPane('row')
    expect(newId).toBeTruthy()
    if (!newId) return
    renderPicker(newId)

    const options = screen
      .getAllByRole('button')
      .filter((el) => el.classList.contains('pane-new-option'))
    expect(options).toHaveLength(4)
    const first = options[0]
    const second = options[1]
    const last = options[3]
    expect(first && second && last).toBeTruthy()
    if (!first || !second || !last) return
    first.focus()
    fireEvent.keyDown(first, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(second)
    fireEvent.keyDown(second, { key: 'End' })
    expect(document.activeElement).toBe(last)
    fireEvent.keyDown(last, { key: 'Home' })
    expect(document.activeElement).toBe(first)
  })

  it('fills the focused new pane as chat from the first option', () => {
    hydrateWorkspace(createDefaultWorkspaceLayout(createPane('chat', null, 'chat-1')), null)
    const newId = splitFocusedPane('row')
    expect(newId).toBeTruthy()
    if (!newId) return
    renderPicker(newId)
    fireEvent.click(screen.getByRole('button', { name: /Chat/i }))
    const pane = findPane(getWorkspaceState().tree, newId)
    expect(pane?.kind).toBe('chat')
    expect(listPanes(getWorkspaceState().tree).some((entry) => entry.kind === 'new')).toBe(false)
  })

  it('opens a terminal right away in place of the picker without touching the rail', async () => {
    const openTerminal = stubRuns()
    const pickerId = chatAndPicker()
    const { dispatch } = renderPicker(pickerId)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /New terminal/ }))
    })
    expect(openTerminal).toHaveBeenCalledWith({ location: LOCAL_LOCATION, folder: '~' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(dispatch).not.toHaveBeenCalled()
    const panes = listPanes(getWorkspaceState().tree)
    expect(panes.map((pane) => pane.kind)).toEqual(['chat', 'terminal'])
    expect(findPane(getWorkspaceState().tree, pickerId)?.ref).toBe(TERM)
  })

  it('reuses the last terminal location and folder', async () => {
    window.localStorage.setItem(
      'maru.last-terminal',
      JSON.stringify({ location: 'ssh:test-box', folder: '/srv/app' }),
    )
    const openTerminal = stubRuns()
    renderPicker(chatAndPicker())
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /New terminal/ }))
    })
    expect(openTerminal).toHaveBeenCalledWith({ location: 'ssh:test-box', folder: '/srv/app' })
  })

  it('asks for New run for this picker without opening the rail', () => {
    const pickerId = chatAndPicker()
    const requests: unknown[] = []
    subscribeRunLaunch((request) => requests.push(request))
    const { dispatch } = renderPicker(pickerId)
    fireEvent.click(screen.getByRole('button', { name: /Open run/ }))
    expect(requests).toEqual([{ intoPaneId: pickerId }])
    expect(dispatch).not.toHaveBeenCalled()
  })

  it('closes the picker pane on Escape', () => {
    renderPicker(chatAndPicker())
    fireEvent.keyDown(screen.getByRole('button', { name: /Chat/ }), { key: 'Escape' })
    expect(listPanes(getWorkspaceState().tree).map((pane) => pane.kind)).toEqual(['chat'])
  })

  it('closes the picker on a click outside its pane but not inside it', () => {
    const pickerId = chatAndPicker()
    renderPicker(pickerId)
    fireEvent.pointerDown(screen.getByRole('list', { name: 'New pane' }))
    expect(findPane(getWorkspaceState().tree, pickerId)?.kind).toBe('new')
    fireEvent.pointerDown(document.body)
    expect(findPane(getWorkspaceState().tree, pickerId)).toBeNull()
  })
})
