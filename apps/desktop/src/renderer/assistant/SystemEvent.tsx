import * as Collapsible from '@radix-ui/react-collapsible'
import { useSyncExternalStore } from 'react'
import { useAssistantState } from './context'
import { AgentAvatar } from './Avatar'
import { useResolvedAppearance } from './agentAppearance'
import { getBotGroupBySessionKey, loadBotGroups, subscribeBotGroups } from './groups'
import { Icon } from './icons'
import type { SystemEvent as SystemEventModel } from './sysEvents'
import { systemEventIcon } from './sysEvents'
import type { Work } from './timeline'
import { WorkTrace } from './WorkTrace'

/**
 * Compact, collapsible host notice: icon (or sending-bot avatar) + one line.
 * Never rendered as a user bubble. Silent internal turns may fold their work
 * trace into the expanded detail ("… · handled silently").
 */
export function SystemEvent({ event, work }: { event: SystemEventModel; work?: Work }) {
  const agents = useAssistantState().index.agents
  useSyncExternalStore(subscribeBotGroups, loadBotGroups, loadBotGroups)
  const sourceAgentId = event.sourceAgentId
  const sourceAgent = sourceAgentId ? agents.find((agent) => agent.id === sourceAgentId) : undefined
  const appearance = useResolvedAppearance(
    sourceAgentId ?? '',
    sourceAgent?.name ?? sourceAgentId ?? '',
  )
  const group =
    event.sourceSessionKey && event.kind === 'group-message'
      ? getBotGroupBySessionKey(event.sourceSessionKey)
      : undefined
  const showAvatar =
    (event.kind === 'inter-session' ||
      event.kind === 'handoff' ||
      event.kind === 'group-message') &&
    !!sourceAgentId
  const label =
    event.kind === 'group-message'
      ? `from group ${group?.name ?? event.label.replace(/^from group /, '')}`
      : event.kind === 'inter-session' && sourceAgentId
        ? `Message from ${appearance.displayName || sourceAgentId}`
        : event.kind === 'handoff' && sourceAgentId
          ? `→ handed to ${appearance.displayName || sourceAgentId}`
          : event.label

  return (
    <Collapsible.Root className="system-event">
      <Collapsible.Trigger className="system-event-toggle" aria-label={`${label}. Show details`}>
        {showAvatar && sourceAgentId ? (
          <AgentAvatar id={sourceAgentId} name={sourceAgent?.name ?? sourceAgentId} size="xs" />
        ) : (
          <Icon name={systemEventIcon(event.kind)} size={14} />
        )}
        <span className="system-event-label">{label}</span>
        <Icon name="chevronDown" size={12} />
      </Collapsible.Trigger>
      <Collapsible.Content className="system-event-detail">
        <pre className="system-event-raw">{event.rawText}</pre>
        {work && (
          <div className="system-event-work">
            <WorkTrace work={work} />
          </div>
        )}
      </Collapsible.Content>
    </Collapsible.Root>
  )
}
