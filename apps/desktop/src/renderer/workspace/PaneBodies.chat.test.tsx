// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AssistantApi } from '../../shared/assistant'
import { AssistantContext } from '../assistant/context'
import { createAssistantStore } from '../assistant/store'
import { UiProvider } from '../assistant/ui'
import { PaneBody } from './PaneBodies'
import { createPane, resetPaneIds } from './splitTree'
import { resetWorkspaceState } from './workspaceStore'

vi.mock('../assistant/Conversation', () => ({
  Conversation: () => <div data-testid="conversation" />,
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

describe('fixed chat pane', () => {
  it('renders the conversation with no pane header', () => {
    const { container } = render(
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
    expect(screen.getByTestId('conversation')).toBeTruthy()
    expect(container.querySelector('.pane-header')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Close pane' })).toBeNull()
    expect(screen.queryByRole('button', { name: /Maximize/ })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Library' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Pop out pane' })).toBeNull()
  })
})
