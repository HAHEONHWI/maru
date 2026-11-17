import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { useMemo, useSyncExternalStore } from 'react'
import type { Agent } from '../../shared/assistant'
import { useResolvedAppearance } from './agentAppearance'
import { AgentAvatar } from './Avatar'
import { BotComputerStatus } from './BotComputer'
import { shortcutLabel, useAssistant, useAssistantState, usePortalContainer } from './context'
import { STATUS_LABELS } from './format'
import { getBotGroup, loadBotGroups, subscribeBotGroups } from './groups'
import { Icon } from './icons'
import { selectCurrentAgent, type AssistantState } from './store'
import { resolveTheme, useAppearance } from './settings'
import { IconButton } from './ui'

function ContextChip({ state, agent }: { state: AssistantState; agent: Agent | null }) {
  const appearance = useResolvedAppearance(agent?.id ?? '', agent?.name ?? '')
  useSyncExternalStore(subscribeBotGroups, loadBotGroups, loadBotGroups)
  const view = state.view
  if (!view) return null

  if (view.kind === 'group') {
    const group = getBotGroup(view.groupId)
    const name = group?.name ?? 'Group'
    return (
      <div className="context-chip" data-static="true" aria-label={`${name}, group`}>
        <span className="context-chip-name">{name}</span>
        <span className="context-chip-sep" aria-hidden="true">
          ·
        </span>
        <span className="context-chip-session">Group</span>
      </div>
    )
  }

  const briefings = view.kind === 'briefings'
  const agentName = agent ? appearance.displayName : 'Agent'
  const subtitle = briefings
    ? 'Routines only'
    : agent?.activity
      ? agent.activity
      : agent
        ? STATUS_LABELS[agent.status]
        : null

  return (
    <div
      className="context-chip"
      data-static="true"
      aria-label={briefings ? `${agentName}, Routines only` : agentName}
    >
      {agent && <AgentAvatar id={agent.id} name={agent.name} size="xs" />}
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

function ActionsMenu() {
  const container = usePortalContainer()
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger className="icon-button" aria-label="Actions">
        <Icon name="more" size={18} />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal container={container}>
        <DropdownMenu.Content className="menu" side="bottom" align="end" sideOffset={6}>
          <DropdownMenu.Item className="menu-item" disabled>
            <Icon name="share" />
            Share (coming soon)
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

type Props = {
  collapsed: boolean
  onToggleCollapsed(): void
  onSearch(): void
  onNewBot?(): void
  onNewChat?(): void
  onOpenBotInfo?(agentId: string): void
}

export function TitleBar({
  collapsed,
  onToggleCollapsed,
  onSearch,
  onNewBot,
  onNewChat,
  onOpenBotInfo,
}: Props) {
  const { store, platform } = useAssistant()
  const state = useAssistantState()
  const agent = useMemo(() => selectCurrentAgent(state), [state])
  const railOpen = state.rail.open
  const searchLabel = `Search (${shortcutLabel(platform, 'K')})`
  const handleNewBot = onNewBot ?? onNewChat ?? (() => undefined)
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
        <ActionsMenu />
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
