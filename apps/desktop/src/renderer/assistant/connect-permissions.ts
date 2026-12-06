import {
  SERVER_TOOL_EFFECTS,
  TOOL_EFFECT_LABEL,
  type ServerCatalogPart,
  type ServerConnectorTool,
  type ServerToolEffect,
} from '../../shared/server-connectors'
import { t } from '../i18n'

export type EffectCounts = Readonly<Record<ServerToolEffect, number>>

export type ToolGroup = {
  readonly key: string
  readonly title: string
  readonly tools: readonly ServerConnectorTool[]
  readonly counts: EffectCounts
}

export function effectCounts(tools: readonly ServerConnectorTool[]): EffectCounts {
  const counts: Record<ServerToolEffect, number> = { read: 0, write: 0, send: 0, irreversible: 0 }
  for (const tool of tools) counts[tool.effect] += 1
  return counts
}

export function toolGroups(
  tools: readonly ServerConnectorTool[],
  parts: readonly ServerCatalogPart[],
  title: string,
): readonly ToolGroup[] {
  const partOf = (tool: ServerConnectorTool) => {
    const tokens = new Set(tool.name.split(/[_-]/))
    return parts.find((part) => tokens.has(part.id))
  }
  const groups = [
    ...parts.map((part) => ({
      key: `part:${part.id}`,
      title: part.title,
      tools: tools.filter((tool) => partOf(tool) === part),
    })),
    { key: 'rest', title, tools: tools.filter((tool) => partOf(tool) === undefined) },
  ]
  return groups
    .filter((group) => group.tools.length > 0)
    .map((group) => ({ ...group, counts: effectCounts(group.tools) }))
}

export function permissionSummary(counts: EffectCounts): string {
  return SERVER_TOOL_EFFECTS.filter((effect) => counts[effect] > 0)
    .map((effect) =>
      t('connectors.permissions.count', {
        count: counts[effect],
        effect: t(TOOL_EFFECT_LABEL[effect]),
      }),
    )
    .join(', ')
}
