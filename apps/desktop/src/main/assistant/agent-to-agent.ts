import type {
  AgentToAgentPolicy,
  AgentToAgentPolicyResult,
  EnableAgentToAgentResult,
} from '../../shared/groups'

type Gateway = { request(method: string, params?: unknown): Promise<unknown> }

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null
}

/** Locates the authored config object inside a Gateway `config.get` snapshot. */
export function configObjectFromSnapshot(snapshot: unknown): Record<string, unknown> | null {
  if (!isRecord(snapshot)) return null
  for (const key of ['config', 'parsed', 'value', 'snapshot'] as const) {
    const candidate = snapshot[key]
    if (isRecord(candidate)) return candidate
  }
  // Some Gateways return the config fields at the top level next to `hash`.
  if (isRecord(snapshot.tools) || isRecord(snapshot.agents) || isRecord(snapshot.models)) {
    return snapshot
  }
  return null
}

export function readAgentToAgentPolicy(
  snapshot: unknown,
  scopes: readonly string[],
  methods: readonly string[],
): AgentToAgentPolicy {
  const config = configObjectFromSnapshot(snapshot)
  const tools = isRecord(config?.tools) ? config.tools : null
  const agentToAgent = isRecord(tools?.agentToAgent) ? tools.agentToAgent : null
  const enabled = agentToAgent?.enabled === false ? false : true
  let allow: string[] | null = null
  if (Array.isArray(agentToAgent?.allow)) {
    allow = agentToAgent.allow.filter((entry): entry is string => typeof entry === 'string')
  }
  const canPatch =
    methods.includes('config.patch') &&
    methods.includes('config.get') &&
    scopes.includes('operator.admin')
  return { enabled, allow, canPatch }
}

export async function fetchAgentToAgentPolicy(
  gateway: Gateway | null,
  scopes: readonly string[],
  methods: readonly string[],
): Promise<AgentToAgentPolicyResult> {
  if (!gateway) return { ok: false, error: 'Not connected to the Gateway' }
  if (!methods.includes('config.get')) {
    return {
      ok: false,
      error: 'This Gateway does not advertise config.get; agent-to-agent status is unknown.',
    }
  }
  if (!scopes.includes('operator.read') && !scopes.includes('operator.admin')) {
    return { ok: false, error: 'Reading Gateway config needs operator.read.' }
  }
  try {
    const snapshot = await gateway.request('config.get', {})
    return { ok: true, policy: readAgentToAgentPolicy(snapshot, scopes, methods) }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { ok: false, error: message }
  }
}

export async function enableAgentToAgentOnGateway(
  gateway: Gateway | null,
  scopes: readonly string[],
  methods: readonly string[],
): Promise<EnableAgentToAgentResult> {
  if (!gateway) return { ok: false, error: 'Not connected to the Gateway' }
  if (!methods.includes('config.patch') || !methods.includes('config.get')) {
    return { ok: false, error: 'This Gateway cannot patch config from Maru.' }
  }
  if (!scopes.includes('operator.admin')) {
    return { ok: false, error: 'Enabling agent-to-agent messaging needs operator.admin.' }
  }
  try {
    const snapshot = await gateway.request('config.get', {})
    if (!isRecord(snapshot)) return { ok: false, error: 'Unexpected config.get payload' }
    const hash = str(snapshot.hash) ?? str(snapshot.baseHash)
    const patch = { tools: { agentToAgent: { enabled: true } } }
    await gateway.request('config.patch', {
      raw: JSON.stringify(patch),
      ...(hash ? { baseHash: hash } : {}),
    })
    return { ok: true }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { ok: false, error: message }
  }
}
