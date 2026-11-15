import * as Collapsible from '@radix-ui/react-collapsible'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { useMemo } from 'react'
import type { Agent, Session } from '../../shared/assistant'
import { Avatar, CountBadge, StatusDot } from './Avatar'
import { useAssistant, useAssistantState, useNow, usePortalContainer } from './context'
import { formatAge, STATUS_LABELS } from './format'
import { Icon } from './icons'
import {
  isSessionUnread,
  openSessionKey,
  selectAgents,
  selectBriefingUnread,
  selectRecentSessions,
} from './store'
import { PanelResizeHandle } from './PanelResizeHandle'
import { Hint, IconButton } from './ui'

const VISIBLE_RECENT = 8

export type SettingsSection = 'general' | 'connection' | 'runs' | 'usage'

type Props = {
  collapsed: boolean
  onToggleCollapsed(): void
  onSearch(): void
  onNewChat(): void
  onOpenSettings(section: SettingsSection): void
  width: number
  widthMin: number
  widthMax: number
  onWidthChange(width: number): void
  onWidthReset(): void
  onResizeDragChange(dragging: boolean): void
}

function agentLabel(agent: Agent): string {
  const unread = agent.unread ? `, ${agent.unread} unread` : ''
  return `${agent.name}, ${STATUS_LABELS[agent.status]}${unread}`
}

function AgentTile({
  agent,
  selected,
  onSelect,
}: {
  agent: Agent
  selected: boolean
  onSelect(): void
}) {
  return (
    <Hint label={agent.name} side="right">
      <button
        type="button"
        className="agent-tile"
        aria-pressed={selected}
        aria-label={agentLabel(agent)}
        onClick={onSelect}
      >
        <span className="agent-tile-avatar">
          <Avatar id={agent.id} name={agent.name} emoji={agent.emoji} size="lg" />
          <StatusDot status={agent.status} />
          <CountBadge count={agent.unread} label="unread" />
        </span>
        <span className="agent-tile-name">{agent.name}</span>
      </button>
    </Hint>
  )
}

function SessionRow({
  session,
  agent,
  current,
  unread,
  now,
  onSelect,
}: {
  session: Session
  agent: Agent | undefined
  current: boolean
  unread: boolean
  now: number
  onSelect(): void
}) {
  return (
    <button
      type="button"
      className="session-row"
      aria-current={current ? 'page' : undefined}
      data-unread={unread || undefined}
      onClick={onSelect}
    >
      <Avatar
        id={agent?.id ?? session.agentId}
        name={agent?.name ?? session.agentId}
        emoji={agent?.emoji ?? null}
        size="sm"
      />
      <span className="session-row-text">
        <span className="session-row-head">
          <span className="session-row-title">{session.title}</span>
          <span className="session-row-age">{formatAge(session.updatedAt, now)}</span>
        </span>
        <span className="session-row-preview">{session.preview}</span>
      </span>
      {unread && <span className="unread-dot" aria-label="Unread" />}
    </button>
  )
}

function UserChip({
  collapsed,
  onOpenSettings,
}: {
  collapsed: boolean
  onOpenSettings(section: SettingsSection): void
}) {
  const container = usePortalContainer()
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger className="user-chip" aria-label="Account menu">
        <span className="avatar" data-size="sm" data-glyph="initial" data-variant="user">
          Y
        </span>
        {!collapsed && (
          <>
            <span className="user-chip-name">You</span>
            <Icon name="more" />
          </>
        )}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal container={container}>
        <DropdownMenu.Content
          className="menu"
          data-width={collapsed ? 'content' : 'trigger'}
          side="top"
          align="start"
          sideOffset={6}
          aria-label="Account"
        >
          <DropdownMenu.Item className="menu-item" onSelect={() => onOpenSettings('usage')}>
            <Icon name="usage" />
            Usage
          </DropdownMenu.Item>
          <DropdownMenu.Item className="menu-item" onSelect={() => onOpenSettings('connection')}>
            <Icon name="globe" />
            Connection
          </DropdownMenu.Item>
          <DropdownMenu.Item className="menu-item" onSelect={() => onOpenSettings('general')}>
            <Icon name="settings" />
            Settings
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

export function Sidebar({
  collapsed,
  onToggleCollapsed,
  onSearch,
  onNewChat,
  onOpenSettings,
  width,
  widthMin,
  widthMax,
  onWidthChange,
  onWidthReset,
  onResizeDragChange,
}: Props) {
  const { store } = useAssistant()
  const state = useAssistantState()
  const now = useNow(true, 60_000)
  const agents = useMemo(() => selectAgents(state), [state])
  const recent = useMemo(() => selectRecentSessions(state), [state])
  const briefingUnread = selectBriefingUnread(state)
  const view = state.view
  const openKey = openSessionKey(state)
  const agentsById = new Map(agents.map((agent) => [agent.id, agent]))
  const visible = recent.slice(0, VISIBLE_RECENT)
  const hidden = recent.slice(VISIBLE_RECENT)

  const row = (session: Session) => (
    <li key={session.key}>
      <SessionRow
        session={session}
        agent={agentsById.get(session.agentId)}
        current={session.key === openKey}
        unread={isSessionUnread(state, session)}
        now={now}
        onSelect={() => store.dispatch({ type: 'select-session', sessionKey: session.key })}
      />
    </li>
  )

  return (
    <aside className="sidebar" aria-label="Agents and chats">
      <div className="sidebar-top">
        <IconButton
          label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          icon="sidebar"
          hintSide="right"
          onClick={onToggleCollapsed}
        />
        <span className="sidebar-top-spacer" />
        <IconButton label="Search" icon="search" onClick={onSearch} />
        <IconButton label="New chat" icon="compose" onClick={onNewChat} />
      </div>

      <nav className="sidebar-scroll" aria-label="Agents">
        <Hint label="Briefings" side="right">
          <button
            type="button"
            className="briefings-entry"
            aria-current={view?.kind === 'briefings' ? 'page' : undefined}
            aria-label={briefingUnread ? `Briefings, ${briefingUnread} unread` : 'Briefings'}
            onClick={() => store.dispatch({ type: 'select-briefings' })}
          >
            <span className="briefings-icon">
              <Icon name="inbox" size={18} />
            </span>
            <span className="briefings-label">Briefings</span>
            <CountBadge count={briefingUnread} label="unread briefings" />
          </button>
        </Hint>

        <div className="agent-grid">
          {agents.map((agent) => (
            <AgentTile
              key={agent.id}
              agent={agent}
              selected={view?.kind === 'agent' && view.agentId === agent.id}
              onSelect={() => store.dispatch({ type: 'select-agent', agentId: agent.id })}
            />
          ))}
        </div>

        {!collapsed && recent.length > 0 && (
          <section className="session-section" aria-label="Recent chats">
            <h2 className="section-label">Recent</h2>
            <ul className="session-list">{visible.map(row)}</ul>
            {hidden.length > 0 && (
              <Collapsible.Root>
                <Collapsible.Trigger className="hidden-toggle">
                  <Icon name="chevronRight" size={14} />
                  Hidden
                  <span className="hidden-count">{hidden.length}</span>
                </Collapsible.Trigger>
                <Collapsible.Content>
                  <ul className="session-list">{hidden.map(row)}</ul>
                </Collapsible.Content>
              </Collapsible.Root>
            )}
          </section>
        )}
      </nav>

      <div className="sidebar-bottom">
        <UserChip collapsed={collapsed} onOpenSettings={onOpenSettings} />
      </div>

      {!collapsed && (
        <PanelResizeHandle
          label="Resize sidebar"
          edge="end"
          value={width}
          min={widthMin}
          max={widthMax}
          direction={1}
          onChange={onWidthChange}
          onReset={onWidthReset}
          onDragChange={onResizeDragChange}
        />
      )}
    </aside>
  )
}
