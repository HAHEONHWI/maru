// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ModelChainsView } from '../../shared/model-chains'
import { NO_OVERRIDES, type ControlsView } from '../../shared/session-settings'
import { AssistantContext, type AssistantEnvironment } from './context'
import { ModelFallbackSettings } from './ModelFallbackSettings'
import type { AssistantState, AssistantStore } from './store'
import { UiProvider } from './ui'

afterEach(cleanup)

const option = (ref: string, name: string, unavailable: string | null = null) => ({
  ref,
  name,
  unavailable,
  thinkingLevels: [],
  thinkingDefault: null,
})

const MODELS: ControlsView = {
  models: [
    option('anthropic/claude-test', 'Claude Test'),
    option('openai/gpt-test', 'GPT Test'),
    option('local/llama-test', 'Llama Test'),
    option('acme/offline', 'Offline', 'No credentials on the Gateway'),
  ],
  settings: NO_OVERRIDES,
  defaults: { model: null, thinkingLevel: null, thinkingLevels: [], permissionMode: null },
}

const CHAINS: ModelChainsView = {
  ok: true,
  readOnlyReason: null,
  chains: [
    { agentId: 'chief', name: 'Chief', primary: 'anthropic/claude-test', fallbacks: [] },
    {
      agentId: 'writer',
      name: 'Writer',
      primary: 'openai/gpt-test',
      fallbacks: ['anthropic/claude-test'],
    },
  ],
}

function setup(chains: () => Promise<ModelChainsView> = async () => CHAINS) {
  const state = { index: { connection: { kind: 'connected' } } } as unknown as AssistantState
  const store = {
    getState: () => state,
    subscribe: () => () => undefined,
    modelChains: vi.fn(chains),
    saveModelChain: vi.fn(async () => ({ ok: true as const })),
    controls: vi.fn(async () => MODELS),
  }
  render(
    <AssistantContext.Provider
      value={{ store: store as unknown as AssistantStore } as AssistantEnvironment}
    >
      <UiProvider container={null}>
        <ModelFallbackSettings />
      </UiProvider>
    </AssistantContext.Provider>,
  )
  return store
}

const openMenu = async (name: RegExp) => {
  fireEvent.keyDown(screen.getByRole('button', { name }), { key: 'Enter' })
  await act(async () => undefined)
}

describe('ModelFallbackSettings', () => {
  it('shows each bot’s chain and warns when a bot has no fallback', async () => {
    setup()
    await act(async () => undefined)

    expect(
      screen.getByText('anthropic/claude-test only. If it fails, this bot cannot answer.'),
    ).toBeTruthy()
    expect(screen.getByText('openai/gpt-test → anthropic/claude-test')).toBeTruthy()
  })

  it('adds and orders fallbacks, then saves the chain only on Save', async () => {
    const store = setup()
    await act(async () => undefined)

    fireEvent.click(screen.getByRole('button', { name: 'Edit fallbacks for Chief' }))
    await act(async () => undefined)
    await openMenu(/^Add a fallback for Chief/)
    expect(screen.queryByRole('menuitemradio', { name: 'Offline' })).toBeNull()
    expect(screen.queryByRole('menuitemradio', { name: 'Claude Test' })).toBeNull()
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'GPT Test' }))
    await act(async () => undefined)
    await openMenu(/^Add a fallback for Chief/)
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Llama Test' }))
    await act(async () => undefined)
    fireEvent.click(screen.getByRole('button', { name: 'Move Llama Test up' }))
    expect(store.saveModelChain).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await act(async () => undefined)

    expect(store.saveModelChain).toHaveBeenCalledWith({
      agentId: 'chief',
      primary: 'anthropic/claude-test',
      fallbacks: ['local/llama-test', 'openai/gpt-test'],
    })
    expect(store.modelChains).toHaveBeenCalledTimes(2)
  })

  it('keeps Edit off with the reason when this device cannot save', async () => {
    setup(async () => ({
      ...CHAINS,
      readOnlyReason: 'Saving fallbacks needs the operator.admin scope.',
    }))
    await act(async () => undefined)

    expect(screen.getByText('Saving fallbacks needs the operator.admin scope.')).toBeTruthy()
    const edit = screen.getByRole('button', { name: 'Edit fallbacks for Chief' })
    expect((edit as HTMLButtonElement).disabled).toBe(true)
  })

  it('shows a failed read with Retry', async () => {
    let fail = true
    const store = setup(async () =>
      fail ? { ok: false, error: 'Gateway denied agents.list' } : CHAINS,
    )
    await act(async () => undefined)

    expect(screen.getByText('Gateway denied agents.list')).toBeTruthy()
    fail = false
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await act(async () => undefined)
    expect(store.modelChains).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('button', { name: 'Edit fallbacks for Chief' })).toBeTruthy()
  })
})
