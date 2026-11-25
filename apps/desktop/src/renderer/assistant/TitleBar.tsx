import { useMemo, useSyncExternalStore } from 'react'
import type { Agent } from '../../shared/assistant'
import { useResolvedAppearance } from './agentAppearance'
import { AgentAvatar } from './Avatar'
import { BotComputerStatus } from './BotComputer'
import { ConversationMenu } from './ConversationMenu'
import { shortcutLabel, useAssistant, useAssistantState } from './context'
import { getBotGroup, loadBotGroups, subscribeBotGroups } from './groups'
import { selectCurrentAgent, type AssistantState } from './store'
import { resolveTheme, useAppearance } from './settings'
import { IconButton } from './ui'

function ContextChip({
  state,
  agent,
  onOpen,
}: {
  state: AssistantState
  agent: Agent | null
  onOpen?: () => void
}) {
  const appearance = useResolvedAppearance(agent?.id ?? '', agent?.name ?? '')
  useSyncExternalStore(subscribeBotGroups, loadBotGroups, loadBotGroups)
  const view = state.view
  if (!view) return null

  if (view.kind === 'group') {
    const group = getBotGroup(view.groupId)
    const name = group?.name ?? 'Team'
    return (
      <div className="context-chip" data-static="true" aria-label={`${name}, team`}>
        <span className="context-chip-name">{name}</span>
        <span className="context-chip-sep" aria-hidden="true">
          ·
        </span>
        <span className="context-chip-session">Team</span>
      </div>
    )
  }

  const agentName = agent ? appearance.displayName : 'Agent'
  const subtitle = agent?.activity ?? null
  const body = (
    <>
      {agent && (
        <span className="bot-avatar-frame">
          <AgentAvatar id={agent.id} name={agent.name} size="xs" />
        </span>
      )}
      <span className="context-chip-name">{agentName}</span>
      {subtitle && (
        <>
          <span className="context-chip-sep" aria-hidden="true">
            ·
          </span>
          <span className="context-chip-session">{subtitle}</span>
        </>
      )}
    </>
  )

  if (agent && onOpen && view.kind === 'agent') {
    return (
      <button type="button" className="context-chip" aria-label={agentName} onClick={onOpen}>
        {body}
      </button>
    )
  }

  return (
    <div className="context-chip" data-static="true" aria-label={agentName}>
      {body}
    </div>
  )
}

type Props = {
  collapsed: boolean
  onToggleCollapsed(): void
  onSearch(): void
  onNewBot?(): void
  onOpenBotInfo?(agentId: string): void
}

export function TitleBar({
  collapsed,
  onToggleCollapsed,
  onSearch,
  onNewBot,
  onOpenBotInfo,
}: Props) {
  const { platform } = useAssistant()
  const state = useAssistantState()
  const agent = useMemo(() => selectCurrentAgent(state), [state])
  const searchLabel = `Search (${shortcutLabel(platform, 'K')})`
  const handleNewBot = onNewBot ?? (() => undefined)
  const appearance = useAppearance()
  const resolvedTheme = resolveTheme(appearance.theme)

  return (
    <header
      className="titlebar"
      data-theme={resolvedTheme}
      data-material={appearance.material}
      aria-label="Toolbar"
    >
      <div className="titlebar-section titlebar-start">
        <IconButton
          label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          icon="sidebar"
          onClick={onToggleCollapsed}
        />
        <IconButton label={searchLabel} icon="search" onClick={onSearch} />
        <IconButton label="New bot" icon="plus" onClick={handleNewBot} />
      </div>
      <div className="titlebar-section titlebar-center">
        <ContextChip
          state={state}
          agent={agent}
          onOpen={
            agent && onOpenBotInfo && state.view?.kind === 'agent'
              ? () => onOpenBotInfo(agent.id)
              : undefined
          }
        />
        <ConversationMenu />
        {agent && state.view?.kind === 'agent' && <BotComputerStatus agent={agent} />}
      </div>
      <div className="titlebar-section titlebar-end" />
    </header>
  )
}
