import { useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import type { Agent } from '../../shared/assistant'
import { documentShortcutLabel } from '../appShortcuts'
import { searchDocuments } from '../artifacts/commands'
import { useResolvedAppearance } from './agentAppearance'
import { AgentAvatar, Avatar } from './Avatar'
import { BotComputerStatus } from './BotComputer'
import { ConversationMenu } from './ConversationMenu'
import { shortcutLabel, useAssistant, useAssistantState } from './context'
import { getBotGroup, loadBotGroups, subscribeBotGroups } from './groups'
import { selectCurrentAgent, type AssistantState } from './store'
import { resolveTheme, useAppearance } from './settings'
import { IconButton } from './ui'
import { useT } from '../i18n'
import { isSplit } from '../workspace/splitTree'
import { focusedChatPane, useWorkspaceState } from '../workspace/workspaceStore'

function ContextChip({
  state,
  agent,
  onOpen,
}: {
  state: AssistantState
  agent: Agent | null
  onOpen?: () => void
}) {
  const t = useT()
  const appearance = useResolvedAppearance(agent?.id ?? '', agent?.name ?? '')
  useSyncExternalStore(subscribeBotGroups, loadBotGroups, loadBotGroups)
  const view = state.view
  if (!view) return null

  if (view.kind === 'group') {
    const group = getBotGroup(view.groupId)
    const name = group?.name ?? t('sidebar.titlebar.team')
    return (
      <div
        className="context-chip"
        data-team=""
        aria-label={t('sidebar.titlebar.teamLabel', { name })}
      >
        {agent && (
          <span className="bot-avatar-frame">
            <Avatar appearance={appearance} size="xs" variant="character" />
          </span>
        )}
        <span className="context-chip-name">{name}</span>
      </div>
    )
  }

  const agentName = agent ? appearance.displayName : t('sidebar.titlebar.agent')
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
  botRailOpen?: boolean
  onToggleBotRail?(): void
}

export function TitleBar({
  collapsed,
  onToggleCollapsed,
  onSearch,
  onNewBot,
  onOpenBotInfo,
  botRailOpen = false,
  onToggleBotRail,
}: Props) {
  const t = useT()
  const { platform } = useAssistant()
  const state = useAssistantState()
  const workspace = useWorkspaceState()
  const titlebar = useRef<HTMLElement>(null)
  const chatPaneId = focusedChatPane(
    workspace.tree,
    workspace.maximizedPaneId ?? workspace.focusedPaneId,
  )?.id

  useLayoutEffect(() => {
    if (collapsed || !isSplit(workspace.tree)) return
    const bar = titlebar.current
    const area = bar?.closest('.assistant')?.querySelector(':scope > .assistant-body > .workspace')
    const chat = chatPaneId
      ? area?.querySelector(`.workspace-slot[data-pane-id="${CSS.escape(chatPaneId)}"]`)
      : null
    if (!bar || !area || !chat || typeof ResizeObserver !== 'function') return

    const updateCenter = () => {
      const frame = area.getBoundingClientRect()
      const pane = chat.getBoundingClientRect()
      if (frame.width === 0 || pane.width === 0 || getComputedStyle(chat).visibility === 'hidden') {
        bar.style.removeProperty('--titlebar-chat-center-ratio')
        return
      }
      const center = (pane.left + pane.width / 2 - frame.left) / frame.width
      bar.style.setProperty('--titlebar-chat-center-ratio', center.toFixed(4))
    }
    const observer = new ResizeObserver(updateCenter)
    observer.observe(area)
    observer.observe(chat)
    updateCenter()
    return () => {
      observer.disconnect()
      bar.style.removeProperty('--titlebar-chat-center-ratio')
    }
  }, [chatPaneId, collapsed, workspace.tree, workspace.focusedPaneId, workspace.maximizedPaneId])

  const agent = useMemo(() => selectCurrentAgent(state), [state])
  const isTeamChat = state.view?.kind === 'group'
  const searchLabel = t('sidebar.titlebar.search', { shortcut: shortcutLabel(platform, 'K') })
  const documentsShortcut = documentShortcutLabel('search-documents', platform)
  const documentsLabel = `${t('sidebar.palette.searchDocuments')} (${documentsShortcut})`
  const appearance = useAppearance()
  const resolvedTheme = resolveTheme(appearance.theme)

  return (
    <header
      ref={titlebar}
      className="titlebar"
      data-team-chat={isTeamChat ? '' : undefined}
      data-theme={resolvedTheme}
      data-material={appearance.material}
      aria-label={t('sidebar.titlebar.toolbar')}
    >
      <div className="titlebar-section titlebar-start">
        <IconButton
          label={collapsed ? t('sidebar.expandSidebar') : t('sidebar.collapseSidebar')}
          icon="sidebar"
          iconSize={14}
          aria-controls="assistant-sidebar"
          aria-expanded={!collapsed}
          onClick={onToggleCollapsed}
        />
        <IconButton label={searchLabel} icon="search" iconSize={14} onClick={onSearch} />
        {onNewBot && (
          <IconButton
            className="icon-button titlebar-new-bot"
            label={t('sidebar.newBot')}
            icon="plus"
            iconSize={14}
            onClick={onNewBot}
          />
        )}
      </div>
      <div
        className="titlebar-workspace"
        data-bot-rail={onToggleBotRail ? '' : undefined}
        data-avatar-gaze-agent={state.view?.kind === 'agent' ? state.view.agentId : undefined}
      >
        {isTeamChat && (
          <span className="titlebar-team-label">{t('sidebar.titlebar.teamChat')}</span>
        )}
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
        </div>
        <div className="titlebar-section titlebar-end">
          {agent && state.view?.kind === 'agent' && <BotComputerStatus agent={agent} />}
          <ConversationMenu />
          {onToggleBotRail && (
            <IconButton
              label={t(botRailOpen ? 'sidebar.info.close' : 'sidebar.info.openRail')}
              icon="info"
              iconSize={14}
              aria-controls="bot-info-rail"
              aria-expanded={botRailOpen}
              onClick={onToggleBotRail}
            />
          )}
          <IconButton
            label={documentsLabel}
            icon="fileText"
            iconSize={14}
            onClick={searchDocuments}
          />
        </div>
      </div>
    </header>
  )
}
