export type ModelChain = {
  agentId: string
  name: string
  primary: string | null
  fallbacks: string[]
  backend?: 'maru-server'
}

export type ModelChainsView =
  | {
      ok: true
      chains: ModelChain[]
      readOnlyReason: string | null
      gatewayError?: string
    }
  | { ok: false; error: string }

export type NewBotModel = {
  ref: string
  name: string
  group?: string
  unavailable: string | null
}

export type NewBotModels = {
  options: NewBotModel[]
  suggested: string | null
}

export const NO_NEW_BOT_MODELS: NewBotModels = { options: [], suggested: null }

export type SaveModelChainInput = { agentId: string; primary: string; fallbacks: string[] }

export type SaveModelChainResult = { ok: true } | { ok: false; error: string }

export const MAX_FALLBACKS = 8

const MODEL_REF = /^[a-z0-9][a-z0-9._-]{0,63}\/\S{1,200}$/i

export function isModelRef(value: unknown): value is string {
  return typeof value === 'string' && MODEL_REF.test(value)
}

export function parseSaveModelChainInput(
  raw: unknown,
): { ok: true; input: SaveModelChainInput } | { ok: false; error: string } {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false, error: 'Invalid model chain' }
  }
  const { agentId, primary, fallbacks } = raw as Record<string, unknown>
  if (typeof agentId !== 'string' || agentId.trim() === '') {
    return { ok: false, error: 'Pick a bot' }
  }
  if (!isModelRef(primary)) return { ok: false, error: 'Pick a primary model' }
  if (!Array.isArray(fallbacks) || !fallbacks.every(isModelRef)) {
    return { ok: false, error: 'Each fallback must be a provider/model reference' }
  }
  if (fallbacks.length > MAX_FALLBACKS) {
    return { ok: false, error: `Use at most ${MAX_FALLBACKS} fallbacks` }
  }
  if (new Set(fallbacks).size !== fallbacks.length || fallbacks.includes(primary)) {
    return { ok: false, error: 'Each model can appear in the chain only once' }
  }
  return { ok: true, input: { agentId, primary, fallbacks: [...fallbacks] } }
}
