/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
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
})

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
  return render(
    <AssistantContext.Provider value={environment}>
      <div data-pane-id={paneId}>
        <NewPanePicker paneId={paneId} />
      </div>
    </AssistantContext.Provider>,
  )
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
})
