import { useCallback, useMemo, useRef, useState } from 'react'
import type { Agent, Session } from '../../shared/assistant'
import { Avatar, CountBadge, StatusDot } from './Avatar'
import { useAssistant, useAssistantState, useNow } from './context'
import { formatAge, STATUS_LABELS } from './format'
import { Icon } from './icons'
import {
  isSessionUnread,
  openSessionKey,
  selectAgents,
  selectBriefingUnread,
  selectRecentSessions,
} from './store'
import { useDismiss } from './useDismiss'

const VISIBLE_RECENT = 8

export type SettingsSection = 'general' | 'usage'

type Props = {
  collapsed: boolean
  onToggleCollapsed(): void
  onSearch(): void
  onNewChat(): void
  onOpenSettings(section: SettingsSection): void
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
    <button
      type="button"
      className="agent-tile"
      aria-pressed={selected}
      aria-label={agentLabel(agent)}
      title={agent.name}
      onClick={onSelect}
    >
      <span className="agent-tile-avatar">
        <Avatar id={agent.id} name={agent.name} emoji={agent.emoji} size="lg" />
        <StatusDot status={agent.status} />
        <CountBadge count={agent.unread} label="unread" />
      </span>
      <span className="agent-tile-name">{agent.name}</span>
    </button>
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
  const [open, setOpen] = useState(false)
  const container = useRef<HTMLDivElement>(null)
  const close = useCallback(() => setOpen(false), [])
  useDismiss(container, open, close)
  const choose = (section: SettingsSection) => {
    setOpen(false)
    onOpenSettings(section)
  }
  return (
    <div className="user-chip-wrap" ref={container}>
      {open && (
        <div className="menu" role="menu" aria-label="Account" data-placement="above">
          <button
            type="button"
            role="menuitem"
            className="menu-item"
            onClick={() => choose('usage')}
          >
            <Icon name="usage" />
            Usage
          </button>
          <button
            type="button"
            role="menuitem"
            className="menu-item"
            onClick={() => choose('general')}
          >
            <Icon name="settings" />
            Settings
          </button>
        </div>
      )}
      <button
        type="button"
        className="user-chip"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Account menu"
        onClick={() => setOpen((value) => !value)}
      >
        <span className="avatar" data-size="sm" data-glyph="initial" data-variant="user">
          Y
        </span>
        {!collapsed && (
          <>
            <span className="user-chip-name">You</span>
            <Icon name="more" />
          </>
        )}
      </button>
    </div>
  )
}

export function Sidebar({
  collapsed,
  onToggleCollapsed,
  onSearch,
  onNewChat,
  onOpenSettings,
}: Props) {
  const { store } = useAssistant()
  const state = useAssistantState()
  const now = useNow(true, 60_000)
  const [hiddenOpen, setHiddenOpen] = useState(false)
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
        <button
          type="button"
          className="icon-button"
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          onClick={onToggleCollapsed}
        >
          <Icon name="sidebar" size={18} />
        </button>
        <span className="sidebar-top-spacer" />
        <button
          type="button"
          className="icon-button"
          aria-label="Search"
          title="Search"
          onClick={onSearch}
        >
          <Icon name="search" size={18} />
        </button>
        <button
          type="button"
          className="icon-button"
          aria-label="New chat"
          title="New chat"
          onClick={onNewChat}
        >
          <Icon name="compose" size={18} />
        </button>
      </div>

      <nav className="sidebar-scroll" aria-label="Agents">
        <button
          type="button"
          className="briefings-entry"
          aria-current={view?.kind === 'briefings' ? 'page' : undefined}
          aria-label={briefingUnread ? `Briefings, ${briefingUnread} unread` : 'Briefings'}
          title="Briefings"
          onClick={() => store.dispatch({ type: 'select-briefings' })}
        >
          <span className="briefings-icon">
            <Icon name="inbox" size={18} />
          </span>
          <span className="briefings-label">Briefings</span>
          <CountBadge count={briefingUnread} label="unread briefings" />
        </button>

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
              <>
                <button
                  type="button"
                  className="hidden-toggle"
                  aria-expanded={hiddenOpen}
                  onClick={() => setHiddenOpen((value) => !value)}
                >
                  <Icon name={hiddenOpen ? 'chevronDown' : 'chevronRight'} size={14} />
                  Hidden
                  <span className="hidden-count">{hidden.length}</span>
                </button>
                {hiddenOpen && <ul className="session-list">{hidden.map(row)}</ul>}
              </>
            )}
          </section>
        )}
      </nav>

      <div className="sidebar-bottom">
        <UserChip collapsed={collapsed} onOpenSettings={onOpenSettings} />
      </div>
    </aside>
  )
}
