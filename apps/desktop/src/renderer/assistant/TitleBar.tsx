import { useMemo, useSyncExternalStore } from 'react'
import type { Agent } from '../../shared/assistant'
import { useResolvedAppearance } from './agentAppearance'
import { AgentAvatar, WorkingRing } from './Avatar'
import { useBotWorking } from './avatarActivity'
import { BotComputerStatus } from './BotComputer'
import { shortcutLabel, useAssistant, useAssistantState } from './context'
import { getBotGroup, loadBotGroups, subscribeBotGroups } from './groups'
import { selectCurrentAgent, type AssistantState } from './store'
import { resolveTheme, useAppearance } from './settings'
import { IconButton } from './ui'

function ContextChip({ state, agent }: { state: AssistantState; agent: Agent | null }) {
  const appearance = useResolvedAppearance(agent?.id ?? '', agent?.name ?? '')
  useSyncExternalStore(subscribeBotGroups, loadBotGroups, loadBotGroups)
  const working = useBotWorking(agent?.id ?? '')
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

  return (
    <div className="context-chip" data-static="true" aria-label={agentName}>
      {agent && (
        <span className="bot-avatar-frame">
          <AgentAvatar id={agent.id} name={agent.name} size="xs" />
          {working ? <WorkingRing /> : null}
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
  const { store, platform } = useAssistant()
  const state = useAssistantState()
  const agent = useMemo(() => selectCurrentAgent(state), [state])
  const railOpen = state.rail.open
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
        <ContextChip state={state} agent={agent} />
        {agent && state.view?.kind === 'agent' && <BotComputerStatus agent={agent} />}
      </div>
      <div className="titlebar-section titlebar-end">
        {agent && onOpenBotInfo && state.view?.kind === 'agent' && (
          <IconButton label="Bot info" icon="info" onClick={() => onOpenBotInfo(agent.id)} />
        )}
        <IconButton
          label={railOpen ? 'Hide activity' : 'Show activity'}
          icon="panelRight"
          aria-pressed={railOpen}
          onClick={() => store.dispatch({ type: 'rail-open', open: !railOpen })}
        />
      </div>
    </header>
  )
}
