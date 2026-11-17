import * as Collapsible from '@radix-ui/react-collapsible'
import { useState } from 'react'
import { useAssistantState } from './context'
import { AgentAvatar } from './Avatar'
import { useResolvedAppearance } from './agentAppearance'
import { Icon } from './icons'
import type { SystemEvent as SystemEventModel, SystemEventAction } from './sysEvents'
import { systemEventIcon } from './sysEvents'

export type SystemEventActionHandler = (action: SystemEventAction, event: SystemEventModel) => void

/**
 * Compact, collapsible host notice: icon (or sending-bot avatar) + one line.
 * Speaks-up rows can offer action buttons (spec 0020).
 * Never rendered as a user bubble.
 */
export function SystemEvent({
  event,
  onAction,
}: {
  event: SystemEventModel
  onAction?: SystemEventActionHandler
}) {
  const agents = useAssistantState().index.agents
  const sourceAgentId = event.sourceAgentId
  const sourceAgent = sourceAgentId ? agents.find((agent) => agent.id === sourceAgentId) : undefined
  const appearance = useResolvedAppearance(
    sourceAgentId ?? '',
    sourceAgent?.name ?? sourceAgentId ?? '',
  )
  const showAvatar = (event.kind === 'inter-session' || event.kind === 'handoff') && !!sourceAgentId
  const label =
    event.kind === 'inter-session' && sourceAgentId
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
        {event.actions && event.actions.length > 0 && (
          <div className="system-event-actions inline-controls">
            {event.actions.map((action) => (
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
