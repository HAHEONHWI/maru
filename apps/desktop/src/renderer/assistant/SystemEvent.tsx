import * as Collapsible from '@radix-ui/react-collapsible'
import { useState, useSyncExternalStore } from 'react'
import { useAssistantSelector } from './context'
import type { AssistantState } from './store'
import { AgentAvatar } from './Avatar'
import { useResolvedAppearance } from './agentAppearance'
import { getBotGroup, getBotGroupBySessionKey, loadBotGroups, subscribeBotGroups } from './groups'
import { Icon } from './icons'
import type { SystemEvent as SystemEventModel, SystemEventAction } from './sysEvents'
import { systemEventIcon } from './sysEvents'
import type { Work } from './timeline'
import { WorkTrace } from './WorkTrace'

export type SystemEventActionHandler = (action: SystemEventAction, event: SystemEventModel) => void

const selectIndexAgents = (state: AssistantState) => state.index.agents

/**
 * Compact, collapsible host notice: icon (or sending-bot avatar) + one line.
 * Speaks-up rows can offer action buttons (spec 0020 memory).
 * Never rendered as a user bubble. Silent internal turns may fold their work
 * trace into the expanded detail ("… · handled silently").
 */
export function SystemEvent({
  event,
  work,
  onAction,
}: {
  event: SystemEventModel
  work?: Work
  onAction?: SystemEventActionHandler
}) {
  const agents = useAssistantSelector(selectIndexAgents)
  useSyncExternalStore(subscribeBotGroups, loadBotGroups, loadBotGroups)
  const sourceAgentId = event.sourceAgentId
  const sourceAgent = sourceAgentId ? agents.find((agent) => agent.id === sourceAgentId) : undefined
  const appearance = useResolvedAppearance(
    sourceAgentId ?? '',
    sourceAgent?.name ?? sourceAgentId ?? '',
  )
  const group =
    event.kind === 'group-message'
      ? ((event.groupId ? getBotGroup(event.groupId) : undefined) ??
        (event.sourceSessionKey ? getBotGroupBySessionKey(event.sourceSessionKey) : undefined))
      : undefined
  const showAvatar =
    (event.kind === 'inter-session' ||
      event.kind === 'handoff' ||
      event.kind === 'group-message') &&
    !!sourceAgentId
  const label =
    event.kind === 'group-message'
      ? `from team ${event.groupName ?? group?.name ?? event.label.replace(/^from (?:team|group) /, '')}`
      : event.kind === 'inter-session' && sourceAgentId
        ? `Message from ${appearance.displayName || sourceAgentId}`
        : event.kind === 'handoff' && sourceAgentId
          ? `→ handed to ${appearance.displayName || sourceAgentId}`
          : event.label
  const [dismissed, setDismissed] = useState(false)
  if (dismissed) return null

  const handleAction = (action: SystemEventAction) => {
    if (action.id === 'dismiss') {
      setDismissed(true)
      return
    }
    onAction?.(action, event)
  }

  const rawText = event.rawText.trim()
  const actions = event.actions ?? []
  const lead =
    showAvatar && sourceAgentId ? (
      <AgentAvatar id={sourceAgentId} name={sourceAgent?.name ?? sourceAgentId} size="xs" />
    ) : (
      <Icon name={systemEventIcon(event.kind)} size={14} />
    )

  if (!rawText && !work && actions.length === 0) {
    return (
      <div className="system-event">
        <div className="system-event-toggle" data-static="">
          {lead}
          <span className="system-event-label">{label}</span>
        </div>
      </div>
    )
  }

  return (
    <Collapsible.Root className="system-event">
      <Collapsible.Trigger className="system-event-toggle" aria-label={`${label}. Show details`}>
        {lead}
        <span className="system-event-label">{label}</span>
        <Icon name="chevronDown" size={12} />
      </Collapsible.Trigger>
      <Collapsible.Content className="system-event-detail">
        {rawText && <pre className="system-event-raw">{event.rawText}</pre>}
        {work && (
          <div className="system-event-work">
            <WorkTrace work={work} />
          </div>
        )}
        {actions.length > 0 && (
          <div className="system-event-actions inline-controls">
            {actions.map((action) => (
              <button
                key={action.id}
                type="button"
                className="text-button"
                data-variant={action.id === 'dismiss' ? undefined : 'primary'}
                onClick={() => handleAction(action)}
              >
                {action.label}
              </button>
            ))}
          </div>
        )}
      </Collapsible.Content>
    </Collapsible.Root>
  )
}
