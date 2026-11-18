import { describe, expect, it } from 'vitest'
import { parseSendInput } from './parse'
import {
  parseControlsTarget,
  parseControlsView,
  parseModelsNotice,
  parseSettingsPatch,
} from './controls'

describe('settings patch from the renderer', () => {
  it('accepts known fields and null to clear an override', () => {
    expect(parseSettingsPatch({ model: 'acme/model-a', permissionMode: null })).toEqual({
      model: 'acme/model-a',
      permissionMode: null,
    })
  })

  it.each([
    [{}],
    [{ sandboxMode: 'off' }],
    [{ permissionMode: 'everything' }],
    [{ thinkingLevel: '' }],
    [{ model: 3 }],
    ['model'],
  ])('rejects %j', (raw) => {
    expect(parseSettingsPatch(raw)).toBeNull()
  })
})

describe('send input', () => {
  const base = { sessionKey: 'agent:chief:new', text: 'hi', files: [] }

  it('keeps a complete newSession and rejects a partial one', () => {
    const newSession = { model: null, thinkingLevel: 'high', permissionMode: 'guarded' }
    expect(parseSendInput({ ...base, newSession })).toEqual({ ...base, newSession })
    expect(parseSendInput({ ...base, newSession: { thinkingLevel: 'high' } })).toBeNull()
  })
})

describe('controls target', () => {
  it('needs an agent and takes a session key or null for a new chat', () => {
    expect(parseControlsTarget({ agentId: 'chief', sessionKey: null })).toEqual({
      agentId: 'chief',
      sessionKey: null,
    })
    expect(parseControlsTarget({ agentId: 'chief', sessionKey: '' })).toBeNull()
    expect(parseControlsTarget({ sessionKey: 'agent:chief:x' })).toBeNull()
  })
})

describe('models.list answers', () => {
  const agents = { agents: [{ id: 'chief', model: { primary: 'acme/a' } }] }

  it('reads the 2026.11 catalog shape and its unavailable models', () => {
    const view = parseControlsView(
      agents,
      'chief',
      {
        ok: true,
        raw: {
          models: [
            { id: 'a', name: 'A', provider: 'acme', alias: 'fast', tags: ['default'] },
            {
              id: 'acme/b',
              name: 'B',
              provider: 'acme',
              available: false,
              unavailableReason: 'cooldown',
            },
            { id: '', name: 'blank', provider: 'acme' },
          ],
          sessionModelRevision: 'r1',
          providerOutcomes: [{ provider: 'acme', status: 'ready' }],
        },
      },
      null,
    )
    expect(view.models.map((model) => [model.ref, model.unavailable])).toEqual([
      ['acme/a', null],
      ['acme/b', 'Paused after provider errors'],
    ])
    expect(view.modelsError).toBeNull()
    expect(view.modelsNotice).toBeNull()
  })

  it('keeps the error that stopped models.list', () => {
    const view = parseControlsView(agents, 'chief', { ok: false, error: 'Gateway denied' }, null)
    expect(view.models).toEqual([])
    expect(view.modelsError).toBe('Gateway denied')
    expect(view.defaults.model).toBe('acme/a')
  })

  it('treats an answer without a models array as an error, not an empty list', () => {
    const view = parseControlsView(agents, 'chief', { ok: true, raw: { items: [] } }, null)
    expect(view.modelsError).toBe('The Gateway answered models.list without a model list.')
  })

  it('says when the Gateway lists no models at all', () => {
    const view = parseControlsView(agents, 'chief', { ok: true, raw: { models: [] } }, null)
    expect(view.modelsError).toBeNull()
    expect(view.modelsNotice).toBe('The Gateway lists no models for this bot.')
  })

  it('notes pending providers, a failed refresh, and rejected credentials', () => {
    expect(
      parseModelsNotice({
        models: [],
        pendingProviders: ['openai'],
        refreshFailed: true,
        providerOutcomes: [
          { provider: 'anthropic', status: 'auth-rejected' },
          { provider: 'acme', status: 'ready' },
        ],
      }),
    ).toBe(
      'Still loading models from openai. The Gateway could not refresh its model list, so it may be out of date. anthropic rejected its credentials.',
    )
    expect(parseModelsNotice({ models: [] })).toBeNull()
  })

  it('passes a refresh request through the controls target', () => {
    expect(parseControlsTarget({ agentId: 'chief', sessionKey: null, refresh: true })).toEqual({
      agentId: 'chief',
      sessionKey: null,
      refresh: true,
    })
    expect(parseControlsTarget({ agentId: 'chief', sessionKey: null, refresh: 'yes' })).toEqual({
      agentId: 'chief',
      sessionKey: null,
    })
  })
})
