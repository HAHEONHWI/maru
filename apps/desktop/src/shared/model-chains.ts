export type ModelChain = {
  agentId: string
  name: string
  primary: string | null
  fallbacks: string[]
}

export type ModelChainsView =
  | {
      ok: true
      chains: ModelChain[]
      readOnlyReason: string | null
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

export type SaveModelChainInput = {
  agentId: string
  primary: string
  fallbacks: string[]
  /** Omitted leaves the bot's effort unchanged. Null clears it. */
  effort?: string | null
}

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
  const { agentId, primary, fallbacks, effort } = raw as Record<string, unknown>
  if (typeof agentId !== 'string' || agentId.trim() === '') {
    return { ok: false, error: 'Pick a bot' }
  }
  if (!isModelRef(primary)) return { ok: false, error: 'Pick a primary model' }
  const parsedEffort = parseEffort(effort)
  if (!parsedEffort.ok) return parsedEffort
  if (!Array.isArray(fallbacks) || !fallbacks.every(isModelRef)) {
    return { ok: false, error: 'Each fallback must be a provider/model reference' }
  }
  if (fallbacks.length > MAX_FALLBACKS) {
    return { ok: false, error: `Use at most ${MAX_FALLBACKS} fallbacks` }
  }
  if (new Set(fallbacks).size !== fallbacks.length || fallbacks.includes(primary)) {
    return { ok: false, error: 'Each model can appear in the chain only once' }
  }
  return {
    ok: true,
    input: {
      agentId,
      primary,
      fallbacks: [...fallbacks],
      ...(parsedEffort.effort === undefined ? {} : { effort: parsedEffort.effort }),
    },
  }
}

function parseEffort(
  effort: unknown,
): { ok: true; effort: string | null | undefined } | { ok: false; error: string } {
  if (effort === undefined) return { ok: true, effort: undefined }
  if (effort === null) return { ok: true, effort: null }
  if (typeof effort === 'string' && effort.length > 0 && effort.length <= 32) {
    return { ok: true, effort }
  }
  return { ok: false, error: 'Pick an effort' }
}
