// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AssistantApi } from '../../shared/assistant'
import { AssistantContext } from '../assistant/context'
import { createAssistantStore } from '../assistant/store'
import { UiProvider } from '../assistant/ui'
import { PaneBody } from './PaneBodies'
import { createPane, resetPaneIds } from './splitTree'
import { TerminalScreen } from '../runs/terminal/TerminalScreen'
import { useTerminalZoom } from '../runs/terminal/zoomContext'
import { resetWorkspaceState, setPaneZoom } from './workspaceStore'

vi.mock('../assistant/Conversation', () => ({
  Conversation: function Conversation() {
    return (
      <div data-testid="conversation" data-terminal-zoom={useTerminalZoom()}>
        <TerminalScreen
          mount={() => undefined}
          screenReader={false}
          announcement=""
          background=""
          linkMenu={null}
          dropStatus={null}
          label="Run terminal"
        />
      </div>
    )
  },
}))

vi.mock('../assistant/agentAppearance', () => ({
  useResolvedAppearance: () => ({ displayName: 'Bot' }),
}))

vi.mock('./paneWindowContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./paneWindowContext')>()),
  useClosePane: () => vi.fn(),
}))

const api = new Proxy(
  {},
  { get: (_, name) => (name === 'subscribe' ? () => () => undefined : async () => undefined) },
) as AssistantApi

afterEach(() => {
  cleanup()
  resetWorkspaceState()
  resetPaneIds()
})

function renderChatPane() {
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
        workspaceLayout: null,
      }}
    >
      <UiProvider container={null}>
        <PaneBody
          pane={createPane('chat', null, 'chat-1')}
          focused
          maximized={false}
          onOpenConnection={() => undefined}
        />
      </UiProvider>
    </AssistantContext.Provider>,
  )
}

describe('fixed chat pane', () => {
  it('renders the conversation with no pane header', () => {
    const { container } = renderChatPane()
    expect(screen.getByTestId('conversation')).toBeTruthy()
    expect(container.querySelector('.pane-header')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Close pane' })).toBeNull()
    expect(screen.queryByRole('button', { name: /Maximize/ })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Library' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Pop out pane' })).toBeNull()
  })

  it('keeps a terminal in a zoomed chat pane at CSS zoom 1 and scales its font instead', () => {
    setPaneZoom('chat-1', 2)
    const { container } = renderChatPane()
    expect(container.querySelector<HTMLElement>('.workspace-pane-body')?.style.zoom).toBe('2')
    expect(screen.getByRole('group', { name: 'Run terminal' }).style.zoom).toBe('0.5')
    expect(screen.getByTestId('conversation').dataset['terminalZoom']).toBe('2')
  })

  it('leaves a terminal in an unzoomed chat pane alone', () => {
    renderChatPane()
    expect(screen.getByRole('group', { name: 'Run terminal' }).style.zoom).toBe('')
  })
})
