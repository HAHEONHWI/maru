import type {
  AccountCapabilities,
  AccountList,
  AccountSkill,
  AccountTool,
  AccountToolGroup,
} from '../../shared/account-capabilities'
import { formatGatewayError } from './parse'

type Gateway = { request(method: string, params?: unknown): Promise<unknown> }

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null
}

function parseTool(raw: unknown): AccountTool | null {
  if (!isRecord(raw)) return null
  const id = str(raw.id)
  if (!id) return null
  return { id, label: str(raw.label) ?? id, description: str(raw.description) ?? '' }
}

/** `tools.catalog` result → tool groups. Null when the reply is not a catalog. */
export function parseToolsCatalog(raw: unknown): AccountToolGroup[] | null {
  if (!isRecord(raw) || !Array.isArray(raw.groups)) return null
  return raw.groups.flatMap((group): AccountToolGroup[] => {
    if (!isRecord(group) || !Array.isArray(group.tools)) return []
    const id = str(group.id)
    if (!id) return []
    const tools = group.tools.flatMap((tool) => parseTool(tool) ?? [])
    return tools.length > 0 ? [{ id, label: str(group.label) ?? id, tools }] : []
  })
}

/** `skills.status` result → skills. The protocol has no result schema, so rows are checked one by one. */
export function parseSkillsStatus(raw: unknown): AccountSkill[] | null {
  if (!isRecord(raw) || !Array.isArray(raw.skills)) return null
  return raw.skills.flatMap((skill): AccountSkill[] => {
    if (!isRecord(skill)) return []
    const name = str(skill.name)
    if (!name) return []
    const state =
      skill.disabled === true ? 'disabled' : skill.eligible === false ? 'unavailable' : 'ready'
    return [{ name, description: str(skill.description), state }]
  })
}

async function load<T>(
  gateway: Gateway,
  method: string,
  params: Record<string, unknown>,
  parse: (raw: unknown) => T[] | null,
): Promise<AccountList<T>> {
  try {
    const items = parse(await gateway.request(method, params))
    return items
      ? { ok: true, items }
      : { ok: false, error: `The Gateway sent an unexpected ${method} reply.` }
  } catch (error) {
    return { ok: false, error: formatGatewayError(error, method) }
  }
}

export async function fetchAccountCapabilities(
  gateway: Gateway | null,
  defaultAgentId: string | null,
): Promise<AccountCapabilities> {
  if (!gateway) {
    const offline = { ok: false, error: 'Not connected to the Gateway' } as const
    return { tools: offline, skills: offline }
  }
  const params = defaultAgentId ? { agentId: defaultAgentId } : {}
  const [tools, skills] = await Promise.all([
    load(gateway, 'tools.catalog', params, parseToolsCatalog),
    load(gateway, 'skills.status', params, parseSkillsStatus),
  ])
  return { tools, skills }
}
