import type {
  ModelChain,
  ModelChainsView,
  SaveModelChainInput,
  SaveModelChainResult,
} from '../../shared/model-chains'
import { configObjectFromSnapshot } from './agent-to-agent'
import { formatGatewayError } from './parse'

type Gateway = { request(method: string, params?: unknown): Promise<unknown> }

type Raw = Record<string, unknown>

function isRecord(value: unknown): value is Raw {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null
}

/** `config.get` masks secrets with this marker; writing it back would replace the real value. */
const REDACTED = /__OPENCLAW_REDACTED__/

function holdsRedacted(value: unknown): boolean {
  if (typeof value === 'string') return REDACTED.test(value)
  if (Array.isArray(value)) return value.some(holdsRedacted)
  if (isRecord(value)) return Object.values(value).some(holdsRedacted)
  return false
}

/** Reads each bot's `model.primary` and `model.fallbacks` from an `agents.list` answer. */
export function parseModelChains(raw: unknown): ModelChain[] {
  const agents = isRecord(raw) && Array.isArray(raw.agents) ? raw.agents.filter(isRecord) : []
  return agents.flatMap((agent): ModelChain[] => {
    const agentId = str(agent.id)
    if (!agentId) return []
    const identity = isRecord(agent.identity) ? agent.identity : {}
    const model = isRecord(agent.model) ? agent.model : {}
    const fallbacks = Array.isArray(model.fallbacks)
      ? model.fallbacks.filter((ref): ref is string => str(ref) !== null)
      : []
    return [
      {
        agentId,
        name: str(identity.name) ?? str(agent.name) ?? agentId,
        primary: str(model.primary) ?? str(agent.model),
        fallbacks,
      },
    ]
  })
}

/** Why this connection cannot save a chain, or null when it can. */
export function modelChainsReadOnlyReason(
  scopes: readonly string[],
  methods: readonly string[],
): string | null {
  if (!methods.includes('config.get') || !methods.includes('config.patch')) {
    return 'This Gateway does not offer config.get and config.patch, so Maru cannot save fallbacks.'
  }
  if (!scopes.includes('operator.admin')) {
    return 'Saving fallbacks needs the operator.admin scope.'
  }
  return null
}

export async function listModelChains(
  gateway: Gateway | null,
  scopes: readonly string[],
  methods: readonly string[],
): Promise<ModelChainsView> {
  if (!gateway) return { ok: false, error: 'Connect to the Gateway to see model fallbacks.' }
  try {
    const agents = await gateway.request('agents.list', {})
    return {
      ok: true,
      chains: parseModelChains(agents),
      readOnlyReason: modelChainsReadOnlyReason(scopes, methods),
    }
  } catch (error) {
    return { ok: false, error: formatGatewayError(error, 'agents.list') }
  }
}

function withChain(model: unknown, input: SaveModelChainInput): Raw {
  const rest = isRecord(model) ? model : {}
  return { ...rest, primary: input.primary, fallbacks: input.fallbacks }
}

/**
 * The `config.patch` body that sets one bot's chain. The bot's entry in `agents.list` gets
 * `model: { primary, fallbacks }`; the whole list is sent so the patch means the same whether
 * the Gateway merges list entries by id or replaces the array. A Gateway with no list runs one
 * implicit default bot, whose chain lives in `agents.defaults.model`.
 */
export function modelChainPatch(
  config: Raw,
  input: SaveModelChainInput,
  isDefaultAgent: boolean,
): { ok: true; patch: Raw } | { ok: false; error: string } {
  const agents = isRecord(config.agents) ? config.agents : {}
  const list = Array.isArray(agents.list) ? agents.list : []
  const index = list.findIndex((entry) => isRecord(entry) && entry.id === input.agentId)
  if (index >= 0) {
    if (holdsRedacted(list)) {
      return {
        ok: false,
        error:
          'The Gateway masked a secret in the bot list, so Maru will not rewrite it. Set the fallbacks in the Gateway config instead.',
      }
    }
    const entry = list[index] as Raw
    const next = list.with(index, { ...entry, model: withChain(entry.model, input) })
    return { ok: true, patch: { agents: { list: next } } }
  }
  if (list.length === 0 && isDefaultAgent) {
    const defaults = isRecord(agents.defaults) ? agents.defaults : {}
    return {
      ok: true,
      patch: { agents: { defaults: { model: withChain(defaults.model, input) } } },
    }
  }
  return {
    ok: false,
    error: `No entry for ${input.agentId} in the Gateway config, so Maru cannot set its fallbacks.`,
  }
}

/** Saves one bot's chain with `config.get` then `config.patch`, guarded by the config hash. */
export async function saveModelChain(
  gateway: Gateway | null,
  scopes: readonly string[],
  methods: readonly string[],
  input: SaveModelChainInput,
): Promise<SaveModelChainResult> {
  if (!gateway) return { ok: false, error: 'Not connected to the Gateway' }
  const readOnly = modelChainsReadOnlyReason(scopes, methods)
  if (readOnly) return { ok: false, error: readOnly }
  try {
    const listed = await gateway.request('agents.list', {})
    const defaultId = isRecord(listed) ? str(listed.defaultId) : null
    const snapshot = await gateway.request('config.get', {})
    const config = configObjectFromSnapshot(snapshot)
    if (!isRecord(snapshot) || !config) {
      return { ok: false, error: 'The Gateway answered config.get without a config.' }
    }
    const built = modelChainPatch(config, input, defaultId === input.agentId)
    if (!built.ok) return built
    const hash = str(snapshot.hash) ?? str(snapshot.baseHash)
    await gateway.request('config.patch', {
      raw: JSON.stringify(built.patch),
      ...(hash ? { baseHash: hash } : {}),
      note: `Maru: model fallbacks for ${input.agentId}`,
    })
    return { ok: true }
  } catch (error) {
    return { ok: false, error: formatGatewayError(error, 'config.patch') }
  }
}
