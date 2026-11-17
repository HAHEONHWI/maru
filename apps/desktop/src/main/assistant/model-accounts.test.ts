import type { Bridge } from '@chaeyn/maru-openclaw-bridge/core'
import { describe, expect, it } from 'vitest'
import {
  agentsByProvider,
  parseAuthStatus,
  parseProbe,
  parseProviderId,
  parseSetApiKeyInput,
  parseWizardResult,
  setApiKey,
  listModelAccounts,
  removeAccount,
  startLogin,
  continueLogin,
} from './model-accounts'

type Gateway = Pick<Bridge, 'request'>

function gateway(handler: (method: string, params?: unknown) => unknown): Gateway {
  return {
    request: async <T>(method: string, params?: unknown) => handler(method, params) as T,
  }
}

describe('parseProviderId', () => {
  it('accepts common provider ids', () => {
    expect(parseProviderId('anthropic')).toBe('anthropic')
    expect(parseProviderId('openai-compatible')).toBe('openai-compatible')
  })

  it('rejects empty and unsafe ids', () => {
    expect(parseProviderId('')).toBeNull()
    expect(parseProviderId('bad id')).toBeNull()
    expect(parseProviderId('../x')).toBeNull()
  })

  it('trims surrounding spaces', () => {
    expect(parseProviderId(' anthropic ')).toBe('anthropic')
  })
})

describe('parseSetApiKeyInput', () => {
  it('requires provider and non-empty key', () => {
    expect(parseSetApiKeyInput({ provider: 'anthropic', apiKey: ' sk-test ' })).toEqual({
      provider: 'anthropic',
      apiKey: 'sk-test',
      baseUrl: null,
      agentId: null,
      probe: true,
    })
    expect(parseSetApiKeyInput({ provider: 'anthropic', apiKey: '   ' })).toBeNull()
  })

  it('validates optional base URLs', () => {
    expect(
      parseSetApiKeyInput({
        provider: 'openai-compatible',
        apiKey: 'key',
        baseUrl: 'https://api.example.com/v1',
      })?.baseUrl,
    ).toBe('https://api.example.com/v1')
    expect(
      parseSetApiKeyInput({
        provider: 'openai-compatible',
        apiKey: 'key',
        baseUrl: 'ftp://bad.example',
      }),
    ).toBeNull()
  })
})

describe('parseAuthStatus', () => {
  it('maps profiles, usage, and login options', () => {
    const usage = agentsByProvider({
      agents: [
        { id: 'chief', identity: { name: 'Chief' }, model: { primary: 'anthropic/claude' } },
        { id: 'brief', name: 'Briefer', model: 'openai/gpt' },
      ],
    })
    expect(usage.get('anthropic')).toEqual(['Chief'])
    expect(usage.get('openai')).toEqual(['Briefer'])

    const providers = parseAuthStatus(
      {
        providers: [
          {
            provider: 'anthropic',
            displayName: 'Anthropic',
            status: 'ok',
            profiles: [
              {
                profileId: 'anthropic:default',
                type: 'api_key',
                status: 'ok',
              },
            ],
            loginOptions: [{ id: 'anthropic-api-key', label: 'API key' }],
          },
        ],
        providerCapabilities: [
          {
            provider: 'openai',
            displayName: 'OpenAI',
            loginOptions: [{ id: 'openai-oauth', label: 'Sign in with ChatGPT' }],
          },
        ],
      },
      usage,
    )

    expect(providers).toEqual([
      {
        provider: 'anthropic',
        displayName: 'Anthropic',
        status: 'ok',
        expiryLabel: null,
        profiles: [
          {
            profileId: 'anthropic:default',
            authType: 'api_key',
            status: 'ok',
            expiryLabel: null,
            usedByAgents: ['Chief'],
          },
        ],
        loginOptions: [{ id: 'anthropic-api-key', label: 'API key', hint: null }],
        usageSummary: null,
      },
      {
        provider: 'openai',
        displayName: 'OpenAI',
        status: 'missing',
        expiryLabel: null,
        profiles: [],
        loginOptions: [{ id: 'openai-oauth', label: 'Sign in with ChatGPT', hint: null }],
        usageSummary: null,
      },
    ])
  })
})

describe('parseProbe and wizard', () => {
  it('parses probe rows', () => {
    expect(
      parseProbe({
        provider: 'anthropic',
        status: 'ok',
        latencyMs: 11,
        results: [{ profileId: 'anthropic:default', label: 'default', status: 'ok' }],
      }),
    ).toEqual({
      provider: 'anthropic',
      status: 'ok',
      latencyMs: 11,
      error: null,
      results: [
        {
          profileId: 'anthropic:default',
          label: 'default',
          status: 'ok',
          error: null,
        },
      ],
    })
  })

  it('parses wizard running and done states', () => {
    expect(
      parseWizardResult(
        {
          sessionId: 's1',
          done: false,
          step: {
            id: 'open',
            type: 'action',
            title: 'Open browser',
            externalUrl: 'https://example.com/oauth',
          },
        },
        null,
      ),
    ).toMatchObject({
      kind: 'running',
      sessionId: 's1',
      step: {
        id: 'open',
        type: 'action',
        externalUrl: 'https://example.com/oauth',
      },
    })
    expect(parseWizardResult({ sessionId: 's1', done: true }, 's1')).toEqual({
      kind: 'done',
      sessionId: 's1',
    })
  })
})

describe('Gateway operations', () => {
  it('lists accounts and soft-fails missing methods', async () => {
    const view = await listModelAccounts(
      gateway((method) => {
        if (method === 'models.authStatus') {
          return {
            providers: [
              {
                provider: 'anthropic',
                status: 'ok',
                profiles: [{ profileId: 'anthropic:default', type: 'api_key', status: 'ok' }],
              },
            ],
          }
        }
        if (method === 'agents.list') {
          return {
            agents: [
              { id: 'chief', identity: { name: 'Chief' }, model: { primary: 'anthropic/x' } },
            ],
          }
        }
        throw new Error(`unexpected ${method}`)
      }),
      ['operator.read', 'operator.admin'],
      ['models.authStatus', 'models.authSetApiKey'],
    )
    expect(view.error).toBeNull()
    expect(view.providers[0]?.profiles[0]?.usedByAgents).toEqual(['Chief'])
    expect(view.access).toEqual({ canManage: true })

    const disconnected = await listModelAccounts(null, [], [])
    expect(disconnected.connected).toBe(false)
    expect(disconnected.error).toMatch(/Connect/)
  })

  it('saves an API key, refreshes, and probes without echoing the key', async () => {
    const calls: { method: string; params: unknown }[] = []
    const result = await setApiKey(
      gateway((method, params) => {
        calls.push({ method, params })
        if (method === 'models.authSetApiKey') {
          return { provider: 'anthropic', profileId: 'anthropic:default' }
        }
        if (method === 'models.authRefresh') return {}
        if (method === 'models.probe') {
          return {
            provider: 'anthropic',
            status: 'ok',
            latencyMs: 5,
            results: [{ profileId: 'anthropic:default', label: 'default', status: 'ok' }],
          }
        }
        throw new Error(`unexpected ${method}`)
      }),
      { provider: 'anthropic', apiKey: 'sk-secret-value', probe: true },
    )
    expect(result).toMatchObject({
      ok: true,
      provider: 'anthropic',
      profileId: 'anthropic:default',
      probe: { status: 'ok' },
    })
    expect(JSON.stringify(result)).not.toContain('sk-secret-value')
    expect(calls.map((call) => call.method)).toEqual([
      'models.authSetApiKey',
      'models.authRefresh',
      'models.probe',
    ])
  })

  it('patches baseUrl before saving a compatible key', async () => {
    const calls: { method: string; params: unknown }[] = []
    const result = await setApiKey(
      gateway((method, params) => {
        calls.push({ method, params })
        if (method === 'config.get') return { hash: 'h1' }
        if (method === 'config.patch') return { ok: true }
        if (method === 'models.authSetApiKey') {
          return { provider: 'openai-compatible', profileId: 'openai-compatible:default' }
        }
        if (method === 'models.authRefresh') return {}
        throw new Error(`unexpected ${method}`)
      }),
      {
        provider: 'openai-compatible',
        apiKey: 'key',
        baseUrl: 'https://api.example.com/v1',
        probe: false,
      },
    )
    expect(result.ok).toBe(true)
    expect(calls[0]).toEqual({ method: 'config.get', params: {} })
    expect(calls[1]?.method).toBe('config.patch')
    const patch = calls[1]?.params as { raw: string; baseHash: string }
    expect(JSON.parse(patch.raw)).toEqual({
      models: {
        providers: {
          'openai-compatible': {
            baseUrl: 'https://api.example.com/v1',
            api: 'openai-completions',
          },
        },
      },
    })
    expect(patch.baseHash).toBe('h1')
  })

  it('removes a profile and refreshes', async () => {
    const result = await removeAccount(
      gateway((method) => {
        if (method === 'models.authLogout') {
          return { provider: 'anthropic', removedProfiles: ['anthropic:default'] }
        }
        if (method === 'models.authRefresh') return {}
        throw new Error(method)
      }),
      { provider: 'anthropic', profileIds: ['anthropic:default'] },
    )
    expect(result).toEqual({
      ok: true,
      provider: 'anthropic',
      removedProfiles: ['anthropic:default'],
    })
  })

  it('starts and continues a login wizard', async () => {
    const start = await startLogin(
      gateway((method, params) => {
        expect(method).toBe('models.authLogin')
        expect(params).toMatchObject({ authChoice: 'openai-oauth', sessionId: 'fixed' })
        return {
          sessionId: 'fixed',
          done: false,
          step: { id: 'code', type: 'text', title: 'Paste code', sensitive: true },
        }
      }),
      { authChoice: 'openai-oauth' },
      () => 'fixed',
    )
    expect(start).toMatchObject({
      ok: true,
      wizard: { kind: 'running', sessionId: 'fixed', step: { id: 'code', sensitive: true } },
    })

    const next = await continueLogin(
      gateway((method, params) => {
        if (method === 'wizard.next') {
          expect(params).toEqual({
            sessionId: 'fixed',
            answer: { stepId: 'code', value: 'abc' },
          })
          return { sessionId: 'fixed', done: true }
        }
        if (method === 'models.authRefresh') return {}
        throw new Error(method)
      }),
      { sessionId: 'fixed', stepId: 'code', value: 'abc' },
    )
    expect(next).toEqual({ ok: true, wizard: { kind: 'done', sessionId: 'fixed' } })
  })

  it('surfaces missing-scope errors from setApiKey', async () => {
    const result = await setApiKey(
      gateway(() => {
        throw {
          code: 'FORBIDDEN',
          message: 'missing scope: operator.admin',
          details: {
            code: 'MISSING_SCOPE',
            missingScope: 'operator.admin',
            requiredScopes: ['operator.admin'],
          },
        }
      }),
      { provider: 'anthropic', apiKey: 'x', probe: false },
    )
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toMatch(/missing scope operator.admin/)
  })
})
