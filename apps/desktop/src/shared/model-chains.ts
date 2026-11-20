/** One bot's model chain: the model it tries first, then each fallback in order. */
export type ModelChain = {
  agentId: string
  name: string
  /** `provider/model`, or null when the Gateway reports none for this bot. */
  primary: string | null
  fallbacks: string[]
  /** Set for a Maru Server bot, whose chain is saved with `bot.update`. */
  backend?: 'maru-server'
}

export type ModelChainsView =
  | {
      ok: true
      chains: ModelChain[]
      /** Null when this device can save chains; otherwise why not, such as a missing scope. */
      readOnlyReason: string | null
      /** Why the Gateway's chains are missing while Maru Server bots are listed. */
      gatewayError?: string
    }
  | { ok: false; error: string }

export type SaveModelChainInput = { agentId: string; primary: string; fallbacks: string[] }

export type SaveModelChainResult = { ok: true } | { ok: false; error: string }

/** OpenClaw keeps fallback chains short; a longer chain only delays the error. */
export const MAX_FALLBACKS = 8

/** Model refs are `provider/model`; the model part may hold more slashes and colons. */
const MODEL_REF = /^[a-z0-9][a-z0-9._-]{0,63}\/\S{1,200}$/i

export function isModelRef(value: unknown): value is string {
  return typeof value === 'string' && MODEL_REF.test(value)
}

/**
 * Validates a save from the renderer: a known bot, a primary, and distinct fallbacks that
 * differ from it. Returns the cleaned input, or why it is not valid.
 */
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
