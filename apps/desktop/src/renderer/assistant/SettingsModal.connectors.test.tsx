// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AssistantApi } from '../../shared/assistant'
import { bindConnectAppsNav } from './connectAppsNav'
import { AssistantContext } from './context'
import { createFakeConnectors } from './fakeConnectors'
import { SettingsModal } from './SettingsModal'
import { createAssistantStore } from './store'
import { UiProvider } from './ui'

afterEach(() => {
  cleanup()
  delete (window as { maru?: unknown }).maru
})

function api(): AssistantApi {
  return {
    snapshot: vi.fn(async () => ({
      index: { server: { kind: 'connected' as const }, agents: [], sessions: [], routines: [] },
      runs: [],
      subagents: [],
    })),
    subscribe: vi.fn(() => () => undefined),
  } as unknown as AssistantApi
}

describe('Settings Connectors', () => {
  it('is one row that closes Settings and opens Connect apps on the connected list', async () => {
    const store = createAssistantStore(api())
    store.start()
    const onClose = vi.fn()
    const opened = vi.fn()
    const unbind = bindConnectAppsNav(opened)
    render(
      <AssistantContext.Provider
        value={{
          store,
          platform: 'linux',
          versions: null,
          hasApprovals: false,
          connection: null,
          memory: null,
          workers: null,
          workspaceLayout: null,
          serverConnectors: createFakeConnectors(),
        }}
      >
        <UiProvider container={null}>
          <SettingsModal
            section="connectors"
            connection={null}
            onSectionChange={() => undefined}
            onClose={onClose}
          />
        </UiProvider>
      </AssistantContext.Provider>,
    )
    await act(async () => undefined)
    expect(screen.queryByText('Add a custom connector')).toBeNull()
    expect(screen.queryByRole('button', { name: /Add .* account/ })).toBeNull()
    fireEvent.click(await screen.findByRole('button', { name: 'Open Connect apps' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(opened).toHaveBeenCalledWith({ view: 'connected' })
    unbind()
  })
})
