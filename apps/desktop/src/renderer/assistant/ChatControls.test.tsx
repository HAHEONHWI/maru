// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AssistantApi, ConnectionState } from '../../shared/assistant'
import { NO_OVERRIDES, type ControlsView, type PatchResult } from '../../shared/session-settings'
import { ModelControls, PermissionControl } from './ChatControls'
import { AssistantContext } from './context'
import { chatDefaultsStore } from './settings'
import { createAssistantStore } from './store'
import { UiProvider } from './ui'
import { useChatControls } from './useChatControls'

afterEach(() => {
  cleanup()
  chatDefaultsStore.set(NO_OVERRIDES)
})

const LEVELS = ['low', 'medium', 'high', 'xhigh'].map((id) => ({ id, label: id }))

const VIEW: ControlsView = {
  models: [
    {
      ref: 'acme/a',
      name: 'Model A',
      unavailable: null,
      thinkingLevels: LEVELS,
      thinkingDefault: null,
    },
    {
      ref: 'acme/b',
      name: 'Model B',
      unavailable: null,
      thinkingLevels: LEVELS,
      thinkingDefault: null,
    },
  ],
  settings: { model: null, thinkingLevel: 'high', permissionMode: 'guarded' },
  defaults: {
    model: 'acme/a',
    thinkingLevel: 'medium',
    thinkingLevels: LEVELS,
    permissionMode: 'full',
  },
}

const connected = (scopes: string[]): ConnectionState => ({
  kind: 'connected',
  serverVersion: 'test',
  scopes,
  methods: ['models.list', 'sessions.patch'],
})

function Harness({
  sessionKey,
  connection,
}: {
  sessionKey: string | null
  connection: ConnectionState
}) {
  const model = useChatControls('chief', sessionKey, {
    backend: 'gateway',
    connected: connection.kind === 'connected',
    connection,
  })
  return (
    <>
      <PermissionControl model={model} agentName="Chief" />
      <ModelControls model={model} />
      {model.error && <p role="alert">{model.error}</p>}
      <output data-testid="settings">{JSON.stringify(model.settings)}</output>
    </>
  )
}

function setup({
  sessionKey = 'agent:chief:desk' as string | null,
  scopes = ['operator.read', 'operator.write'],
  controls = async (): Promise<ControlsView> => VIEW,
  patch = async (): Promise<PatchResult> => ({
    ok: true,
    view: { ...VIEW, settings: { ...VIEW.settings, model: 'acme/b' } },
  }),
}: {
  sessionKey?: string | null
  scopes?: string[]
  controls?: (target: unknown) => Promise<ControlsView>
  patch?: () => Promise<PatchResult>
} = {}) {
  const api = {
    controls: vi.fn(controls),
    patchSession: vi.fn(patch),
  } as unknown as AssistantApi
  const store = createAssistantStore(api)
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
        modelAccounts: null,
        workspaceLayout: null,
      }}
    >
      <UiProvider container={null}>
        <Harness sessionKey={sessionKey} connection={connected(scopes)} />
      </UiProvider>
    </AssistantContext.Provider>,
  )
  return api
}

const open = async (name: RegExp) => {
  fireEvent.keyDown(screen.getByRole('button', { name }), { key: 'Enter' })
  await act(async () => undefined)
}

describe('chat controls', () => {
  it('shows the chat’s current model, effort, and permission from the Gateway', async () => {
    setup()
    await act(async () => undefined)

    expect(screen.getByRole('button', { name: 'Model: Model A' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Reasoning effort: High' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Permissions: Ask first' })).toBeTruthy()
  })

  it('patches the chat when a model is picked and shows what the Gateway saved', async () => {
    const api = setup()
    await act(async () => undefined)

    await open(/^Model:/)
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Model B' }))
    await act(async () => undefined)

    expect(api.patchSession).toHaveBeenCalledWith('agent:chief:desk', { model: 'acme/b' })
    expect(screen.getByRole('button', { name: 'Model: Model B' })).toBeTruthy()
  })

  it('puts the old value back and says why when the Gateway rejects a change', async () => {
    setup({
      patch: async () => ({ ok: false, error: 'This run cannot apply permissions while active.' }),
    })
    await act(async () => undefined)

    await open(/^Permissions:/)
    fireEvent.click(screen.getByRole('menuitemradio', { name: /Auto review/ }))
    await act(async () => undefined)

    expect(screen.getByRole('button', { name: 'Permissions: Ask first' })).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toContain('cannot apply permissions while active')
  })

  it('keeps full access unavailable without the admin scope and names the scope', async () => {
    const api = setup()
    await act(async () => undefined)

    await open(/^Permissions:/)
    const full = screen.getByRole('menuitemradio', { name: /^Full access/ })
    expect(full.getAttribute('aria-disabled')).toBe('true')
    expect(full.textContent).toContain('needs the operator.admin scope')
    expect(api.patchSession).not.toHaveBeenCalled()
  })

  it('asks for confirmation before turning on full access', async () => {
    const api = setup({ scopes: ['operator.admin'] })
    await act(async () => undefined)

    await open(/^Permissions:/)
    fireEvent.click(screen.getByRole('menuitemradio', { name: /^Full access/ }))
    expect(screen.getByRole('alertdialog', { name: /full access for Chief/ })).toBeTruthy()
    expect(api.patchSession).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Allow full access' }))
    await act(async () => undefined)
    expect(api.patchSession).toHaveBeenCalledWith('agent:chief:desk', { permissionMode: 'full' })
  })

  it('disables every control with the reason when the device lacks write scope', async () => {
    setup({ scopes: ['operator.read'] })
    await act(async () => undefined)

    const model = screen.getByRole('button', { name: /^Model:/ })
    expect(model.getAttribute('aria-disabled')).toBe('true')
    expect(model.getAttribute('aria-label')).toContain(
      'Needs the operator.write scope. This device has operator.read.',
    )
  })

  it('starts a new chat from the Settings defaults and keeps changes local until the first send', async () => {
    chatDefaultsStore.set({ model: 'acme/b', thinkingLevel: 'low', permissionMode: 'full' })
    const api = setup({ sessionKey: null })
    await act(async () => undefined)

    expect(JSON.parse(screen.getByTestId('settings').textContent ?? '')).toEqual({
      model: 'acme/b',
      thinkingLevel: 'low',
      permissionMode: null,
    })
    await open(/^Reasoning effort:/)
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Extra high' }))
    await act(async () => undefined)

    expect(screen.getByRole('button', { name: 'Reasoning effort: Extra high' })).toBeTruthy()
    expect(api.patchSession).not.toHaveBeenCalled()
  })

  it('shows why the model list failed and retries with a catalog refresh', async () => {
    const failed: ControlsView = {
      ...VIEW,
      models: [],
      modelsError: 'Gateway denied models.list: missing scope operator.read',
    }
    // Like the Gateway: once a refresh rebuilt the catalog, later reads see it too.
    let rebuilt = false
    const api = setup({
      controls: async (target) => {
        if ((target as { refresh?: boolean }).refresh) rebuilt = true
        return rebuilt ? VIEW : failed
      },
    })
    await act(async () => undefined)

    await open(/^Model:/)
    expect(screen.getByRole('status').textContent).toBe(
      'Couldn’t load models. Gateway denied models.list: missing scope operator.read',
    )
    fireEvent.click(screen.getByRole('menuitem', { name: 'Retry' }))
    await act(async () => undefined)

    expect(api.controls).toHaveBeenLastCalledWith({
      agentId: 'chief',
      sessionKey: 'agent:chief:desk',
      refresh: true,
    })
    await open(/^Model:/)
    expect(screen.getByRole('menuitemradio', { name: 'Model B' })).toBeTruthy()
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('opens the model menu with the error and Retry when the controls cannot be read', async () => {
    const api = setup({
      controls: async () => {
        throw new Error('request timed out after 90000ms')
      },
    })
    await act(async () => undefined)

    const chip = screen.getByRole('button', { name: /^Model:/ })
    expect(chip.getAttribute('aria-disabled')).toBeNull()
    await open(/^Model:/)
    expect(screen.getByRole('status').textContent).toContain('request timed out')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Retry' }))
    await act(async () => undefined)
    expect(api.controls).toHaveBeenCalledTimes(2)
  })

  it('says when the Gateway is still loading some providers', async () => {
    setup({
      controls: async () => ({ ...VIEW, modelsNotice: 'Still loading models from acme.' }),
    })
    await act(async () => undefined)

    await open(/^Model:/)
    expect(screen.getByRole('status').textContent).toBe('Still loading models from acme.')
    expect(screen.getByRole('menuitemradio', { name: 'Model A' })).toBeTruthy()
  })
})
