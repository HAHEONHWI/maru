// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AssistantApi } from '../../shared/assistant'
import type { ModelAccountsApi } from '../../shared/model-accounts'
import { NO_OVERRIDES } from '../../shared/session-settings'
import { AssistantContext } from './context'
import { ModelAccountsSettings } from './ModelAccountsSettings'
import { createAssistantStore } from './store'
import { UiProvider } from './ui'

afterEach(() => {
  cleanup()
})

function assistantApi(): AssistantApi {
  return {
    snapshot: vi.fn(async () => ({
      index: {
        connection: {
          kind: 'connected' as const,
          serverVersion: 'test',
          scopes: ['operator.admin'],
          methods: ['models.authStatus', 'models.authSetApiKey'],
        },
        agents: [],
        sessions: [],
        routines: [],
      },
      runs: [],
      subagents: [],
    })),
    openSession: vi.fn(async () => []),
    readSession: vi.fn(async () => []),
    send: vi.fn(async () => ({ ok: true as const, runId: 'r' })),
    abort: vi.fn(async () => undefined),
    react: vi.fn(async () => ({ ok: true as const, reactions: [] })),
    listReactions: vi.fn(async () => ({})),
    setRoutineEnabled: vi.fn(async () => ({ ok: true as const })),
    updateRoutineSchedule: vi.fn(async () => ({ ok: true as const })),
    runRoutine: vi.fn(async () => ({ ok: true as const })),
    openRoutineSession: vi.fn(async () => ({ ok: false as const, error: 'No session yet' })),
    deleteAgent: vi.fn(async () => ({ ok: false as const, error: 'unavailable' })),
    createGroupSession: vi.fn(async (input) => ({
      ok: true as const,
      sessionKey: input.sessionKey,
    })),
    deleteGroupSession: vi.fn(async () => ({ ok: true as const })),
    setSessionLabel: vi.fn(async () => ({ ok: true as const })),
    agentToAgentPolicy: vi.fn(async () => ({
      ok: true as const,
      policy: { enabled: true, allow: null, canPatch: true },
    })),
    enableAgentToAgent: vi.fn(async () => ({ ok: true as const })),
    requestScopeUpgrade: vi.fn(async () => undefined),
    controls: vi.fn(async () => ({
      models: [],
      settings: NO_OVERRIDES,
      defaults: {
        model: null,
        thinkingLevel: null,
        thinkingLevels: [],
        permissionMode: null,
      },
    })),
    patchSession: vi.fn(async () => ({
      ok: true as const,
      view: {
        models: [],
        settings: NO_OVERRIDES,
        defaults: {
          model: null,
          thinkingLevel: null,
          thinkingLevels: [],
          permissionMode: null,
        },
      },
    })),
    subscribe: vi.fn(() => () => undefined),
  }
}

function renderWith(api: ModelAccountsApi) {
  const store = createAssistantStore(assistantApi())
  store.start()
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
        modelAccounts: api,
        workspaceLayout: null,
      }}
    >
      <UiProvider container={null}>
        <ModelAccountsSettings />
      </UiProvider>
    </AssistantContext.Provider>,
  )
}

describe('ModelAccountsSettings', () => {
  it('lists accounts and clears the API key field after save', async () => {
    let savedKey: string | null = null
    const api: ModelAccountsApi = {
      list: vi.fn(async () => ({
        connected: true,
        access: { canManage: true as const },
        providers: [
          {
            provider: 'anthropic',
            displayName: 'Anthropic',
            status: 'ok' as const,
            expiryLabel: null,
            profiles: [
              {
                profileId: 'anthropic:default',
                authType: 'api_key' as const,
                status: 'ok' as const,
                expiryLabel: null,
                usedByAgents: ['Chief'],
              },
            ],
            loginOptions: [],
            usageSummary: null,
          },
        ],
        catalog: [{ id: 'anthropic', label: 'Anthropic' }],
        error: null,
      })),
      setApiKey: vi.fn(async (input) => {
        savedKey = input.apiKey
        return {
          ok: true as const,
          provider: input.provider,
          profileId: `${input.provider}:default`,
          warning: null,
          probe: {
            provider: input.provider,
            status: 'ok',
            latencyMs: 3,
            error: null,
            results: [],
          },
        }
      }),
      probe: vi.fn(async () => ({
        ok: true as const,
        probe: {
          provider: 'anthropic',
          status: 'ok',
          latencyMs: 1,
          error: null,
          results: [],
        },
      })),
      remove: vi.fn(async () => ({
        ok: true as const,
        provider: 'anthropic',
        removedProfiles: ['anthropic:default'],
      })),
      loginStart: vi.fn(async () => ({ ok: false as const, error: 'n/a' })),
      loginNext: vi.fn(async () => ({ ok: false as const, error: 'n/a' })),
      loginCancel: vi.fn(async () => undefined),
    }

    renderWith(api)
    await waitFor(() => expect(screen.getByText(/Used by Chief/)).toBeTruthy())
    expect(screen.getByText(/anthropic:••••ault/)).toBeTruthy()
    expect(screen.getAllByText('Anthropic').length).toBeGreaterThan(0)

    const keyInput = screen.getByLabelText('API key') as HTMLInputElement
    fireEvent.change(keyInput, { target: { value: 'sk-live-secret' } })
    expect(keyInput.value).toBe('sk-live-secret')

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    })

    await waitFor(() => expect(savedKey).toBe('sk-live-secret'))
    expect((screen.getByLabelText('API key') as HTMLInputElement).value).toBe('')
    expect(api.setApiKey).toHaveBeenCalledWith(
      expect.objectContaining({ provider: 'anthropic', apiKey: 'sk-live-secret', probe: false }),
    )
  })

  it('shows the read-only reason when manage is denied', async () => {
    const api: ModelAccountsApi = {
      list: vi.fn(async () => ({
        connected: true,
        access: {
          canManage: false as const,
          reason:
            'Read-only: listing works with operator.read, but adding or removing accounts needs operator.admin.',
        },
        providers: [],
        catalog: [],
        error: null,
      })),
      setApiKey: vi.fn(),
      probe: vi.fn(),
      remove: vi.fn(),
      loginStart: vi.fn(),
      loginNext: vi.fn(),
      loginCancel: vi.fn(),
    }
    renderWith(api)
    await waitFor(() => expect(screen.getByText(/needs operator.admin/)).toBeTruthy())
    expect(screen.queryByLabelText('API key')).toBeNull()
  })

  it('shows why the account list failed and loads it again on Retry', async () => {
    let failing = true
    const api: ModelAccountsApi = {
      list: vi.fn(async () => {
        if (failing) throw new Error('request timed out after 90000ms')
        return {
          connected: true,
          access: { canManage: true as const },
          providers: [],
          catalog: [],
          error: null,
        }
      }),
      setApiKey: vi.fn(async () => ({ ok: false as const, error: 'n/a' })),
      probe: vi.fn(async () => ({ ok: false as const, error: 'n/a' })),
      remove: vi.fn(async () => ({ ok: false as const, error: 'n/a' })),
      loginStart: vi.fn(async () => ({ ok: false as const, error: 'n/a' })),
      loginNext: vi.fn(async () => ({ ok: false as const, error: 'n/a' })),
      loginCancel: vi.fn(async () => undefined),
    }
    renderWith(api)

    await waitFor(() =>
      expect(screen.getByText(/Couldn’t load model accounts\. request timed out/)).toBeTruthy(),
    )
    failing = false
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))

    await waitFor(() => expect(screen.getByText(/No model accounts yet/)).toBeTruthy())
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
  })
})
