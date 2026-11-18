import { describe, expect, it } from 'vitest'
import { parseSaveModelChainInput } from '../../shared/model-chains'
import { listModelChains, modelChainPatch, parseModelChains, saveModelChain } from './model-chains'

const ADMIN = ['operator.read', 'operator.write', 'operator.admin']
const METHODS = ['agents.list', 'config.get', 'config.patch']

function fakeGateway(answers: Record<string, unknown>) {
  const sent: { method: string; params: unknown }[] = []
  return {
    sent,
    async request(method: string, params?: unknown) {
      sent.push({ method, params })
      const answer = answers[method]
      if (answer instanceof Error) throw answer
      return answer
    },
  }
}

const agentsList = {
  defaultId: 'chief',
  mainKey: 'main',
  scope: 'per-sender',
  agents: [
    {
      id: 'chief',
      identity: { name: 'Chief' },
      model: { primary: 'anthropic/claude-test', fallbacks: ['openai/gpt-test'] },
    },
    { id: 'writer', name: 'Writer', model: { primary: 'openai/gpt-test' } },
    { id: '' },
  ],
}

describe('parseModelChains', () => {
  it('reads each bot’s primary and ordered fallbacks from agents.list', () => {
    expect(parseModelChains(agentsList)).toEqual([
      {
        agentId: 'chief',
        name: 'Chief',
        primary: 'anthropic/claude-test',
        fallbacks: ['openai/gpt-test'],
      },
      { agentId: 'writer', name: 'Writer', primary: 'openai/gpt-test', fallbacks: [] },
    ])
    expect(parseModelChains(null)).toEqual([])
  })
})

describe('modelChainPatch', () => {
  const input = {
    agentId: 'writer',
    primary: 'openai/gpt-test',
    fallbacks: ['anthropic/claude-test', 'local/llama-test'],
  }

  it('sets the bot’s entry and sends the whole list unchanged otherwise', () => {
    const config = {
      agents: {
        defaults: { model: { primary: 'anthropic/claude-test' } },
        list: [
          { id: 'chief', default: true, workspace: '~/chief' },
          { id: 'writer', model: 'openai/gpt-test', tools: { profile: 'coding' } },
        ],
      },
    }
    expect(modelChainPatch(config, input, false)).toEqual({
      ok: true,
      patch: {
        agents: {
          list: [
            { id: 'chief', default: true, workspace: '~/chief' },
            {
              id: 'writer',
              model: {
                primary: 'openai/gpt-test',
                fallbacks: ['anthropic/claude-test', 'local/llama-test'],
              },
              tools: { profile: 'coding' },
            },
          ],
        },
      },
    })
  })

  it('keeps other model fields when the entry already uses the object form', () => {
    const config = {
      agents: {
        list: [{ id: 'writer', model: { primary: 'x/y', fallbacks: ['a/b'], extra: 1 } }],
      },
    }
    const built = modelChainPatch(config, input, false)
    expect(built.ok && built.patch).toEqual({
      agents: {
        list: [
          {
            id: 'writer',
            model: { primary: input.primary, fallbacks: input.fallbacks, extra: 1 },
          },
        ],
      },
    })
  })

  it('writes the defaults for the implicit default bot of a Gateway with no list', () => {
    const config = { agents: { defaults: { model: { primary: 'x/y' }, workspace: '~/w' } } }
    expect(modelChainPatch(config, { ...input, agentId: 'main' }, true)).toEqual({
      ok: true,
      patch: {
        agents: { defaults: { model: { primary: input.primary, fallbacks: input.fallbacks } } },
      },
    })
  })

  it('refuses a bot with no entry, and a list holding a masked secret', () => {
    expect(modelChainPatch({ agents: { list: [{ id: 'chief' }] } }, input, false)).toMatchObject({
      ok: false,
      error: expect.stringContaining('No entry for writer'),
    })
    const masked = {
      agents: { list: [{ id: 'writer', env: { TOKEN: '__OPENCLAW_REDACTED__' } }] },
    }
    expect(modelChainPatch(masked, input, false)).toMatchObject({
      ok: false,
      error: expect.stringContaining('masked a secret'),
    })
  })
})

describe('saveModelChain', () => {
  const input = { agentId: 'chief', primary: 'anthropic/claude-test', fallbacks: ['a/b'] }

  it('patches the config with the base hash it read', async () => {
    const gateway = fakeGateway({
      'agents.list': agentsList,
      'config.get': { hash: 'h1', config: { agents: { list: [{ id: 'chief' }] } } },
      'config.patch': { ok: true },
    })

    expect(await saveModelChain(gateway, ADMIN, METHODS, input)).toEqual({ ok: true })
    const patch = gateway.sent.find((request) => request.method === 'config.patch')
    expect(patch?.params).toEqual({
      raw: JSON.stringify({
        agents: {
          list: [{ id: 'chief', model: { primary: input.primary, fallbacks: input.fallbacks } }],
        },
      }),
      baseHash: 'h1',
      note: 'Maru: model fallbacks for chief',
    })
  })

  it('sends nothing without the admin scope', async () => {
    const gateway = fakeGateway({})
    expect(await saveModelChain(gateway, ['operator.read'], METHODS, input)).toEqual({
      ok: false,
      error: 'Saving fallbacks needs the operator.admin scope.',
    })
    expect(gateway.sent).toEqual([])
  })

  it('reports a rejected patch', async () => {
    const gateway = fakeGateway({
      'agents.list': agentsList,
      'config.get': { hash: 'h1', config: { agents: { list: [{ id: 'chief' }] } } },
      'config.patch': new Error('config changed since last load'),
    })
    expect(await saveModelChain(gateway, ADMIN, METHODS, input)).toEqual({
      ok: false,
      error: 'config changed since last load',
    })
  })
})

describe('listModelChains', () => {
  it('says why a device that can read cannot save', async () => {
    const view = await listModelChains(
      fakeGateway({ 'agents.list': agentsList }),
      ['operator.read'],
      METHODS,
    )
    expect(view).toMatchObject({
      ok: true,
      readOnlyReason: 'Saving fallbacks needs the operator.admin scope.',
    })
  })
})

describe('parseSaveModelChainInput', () => {
  it.each([
    [{ agentId: '', primary: 'a/b', fallbacks: [] }, 'Pick a bot'],
    [{ agentId: 'chief', primary: 'nope', fallbacks: [] }, 'Pick a primary model'],
    [{ agentId: 'chief', primary: 'a/b', fallbacks: ['c'] }, 'provider/model'],
    [{ agentId: 'chief', primary: 'a/b', fallbacks: ['a/b'] }, 'only once'],
    [{ agentId: 'chief', primary: 'a/b', fallbacks: ['c/d', 'c/d'] }, 'only once'],
  ])('rejects %j', (raw, reason) => {
    const parsed = parseSaveModelChainInput(raw)
    expect(parsed.ok).toBe(false)
    expect(!parsed.ok && parsed.error).toContain(reason)
  })

  it('accepts a primary with distinct fallbacks', () => {
    expect(
      parseSaveModelChainInput({
        agentId: 'chief',
        primary: 'openrouter/meta/llama:free',
        fallbacks: ['a/b'],
      }),
    ).toEqual({
      ok: true,
      input: { agentId: 'chief', primary: 'openrouter/meta/llama:free', fallbacks: ['a/b'] },
    })
  })
})
