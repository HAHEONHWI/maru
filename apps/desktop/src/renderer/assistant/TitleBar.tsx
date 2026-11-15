import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { useMemo } from 'react'
import type { Agent, Session } from '../../shared/assistant'
import { useResolvedAppearance } from './agentAppearance'
import { AgentAvatar } from './Avatar'
import {
  shortcutLabel,
  useAssistant,
  useAssistantState,
  useNow,
  usePortalContainer,
} from './context'
import { formatAge } from './format'
import { Icon } from './icons'
import {
  isSessionUnread,
  openSessionKey,
  selectAgentSessions,
  selectBriefingSessions,
  selectCurrentAgent,
  type AssistantState,
} from './store'
import { Hint, IconButton } from './ui'

type SwitcherEntry = {
  key: string
  title: string
  detail: string
  current: boolean
  unread: boolean
}

function ContextSwitcher({
  state,
  agent,
  now,
}: {
  state: AssistantState
  agent: Agent | null
  now: number
}) {
  const { store } = useAssistant()
  const container = usePortalContainer()
  const appearance = useResolvedAppearance(agent?.id ?? '', agent?.name ?? '')
  const view = state.view
  if (!view) return null

  const briefings = view.kind === 'briefings'
  const openKey = openSessionKey(state)
  const agentName = agent ? appearance.displayName : 'Agent'
  const sessions: Session[] = briefings
    ? selectBriefingSessions(state)
    : selectAgentSessions(state, view.agentId)
  const openSession = openKey ? sessions.find((session) => session.key === openKey) : undefined
  const sessionTitle = view.session?.kind === 'existing' && openSession ? openSession.title : null
  const entries: SwitcherEntry[] = sessions.map((session) => ({
    key: session.key,
    title: session.title,
    detail: formatAge(session.updatedAt, now),
    current: session.key === openKey,
    unread: isSessionUnread(state, session),
  }))

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger
        className="context-chip"
        aria-label={`${briefings ? 'Briefings' : agentName} chats`}
      >
        {briefings ? (
          <span className="context-chip-icon">
            <Icon name="inbox" size={14} />
          </span>
        ) : (
          agent && <AgentAvatar id={agent.id} name={agent.name} size="xs" />
        )}
        <span className="context-chip-name">{briefings ? 'Briefings' : agentName}</span>
        {sessionTitle && (
          <>
            <span className="context-chip-sep" aria-hidden="true">
              ·
            </span>
            <span className="context-chip-session">{sessionTitle}</span>
          </>
        )}
        <Icon name="chevronDown" size={14} />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal container={container}>
        <DropdownMenu.Content className="menu" side="bottom" align="center" sideOffset={6}>
          <DropdownMenu.Item
            className="menu-item"
            onSelect={() =>
              store.dispatch(
                view.kind === 'briefings'
                  ? { type: 'select-briefings' }
                  : { type: 'new-chat', agentId: view.agentId },
              )
            }
          >
            <Icon name={briefings ? 'inbox' : 'compose'} />
            {briefings ? 'All briefings' : 'New chat'}
          </DropdownMenu.Item>
          {entries.length > 0 && <DropdownMenu.Separator className="menu-separator" />}
          <div className="menu-scroll">
            {entries.map((entry) => (
              <DropdownMenu.Item
                key={entry.key}
                className="menu-item"
                aria-current={entry.current ? 'true' : undefined}
                onSelect={() => store.dispatch({ type: 'select-session', sessionKey: entry.key })}
              >
                <span className="menu-item-title">{entry.title}</span>
                {entry.unread && <span className="unread-dot" aria-label="Unread" />}
                <span className="menu-item-detail">{entry.detail}</span>
              </DropdownMenu.Item>
            ))}
          </div>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

function ActionsMenu() {
  const container = usePortalContainer()
  return (
    <DropdownMenu.Root>
      <Hint label="Actions">
        <DropdownMenu.Trigger className="icon-button" aria-label="Actions">
          <Icon name="more" size={18} />
        </DropdownMenu.Trigger>
      </Hint>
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
  onNewChat(): void
}

export function TitleBar({ collapsed, onToggleCollapsed, onSearch, onNewChat }: Props) {
  const { store, platform } = useAssistant()
  const state = useAssistantState()
  const now = useNow(true, 60_000)
  const agent = useMemo(() => selectCurrentAgent(state), [state])
  const railOpen = state.rail.open
  const searchLabel = `Search (${shortcutLabel(platform, 'K')})`

  return (
    <header className="titlebar" aria-label="Toolbar">
      <div className="titlebar-section titlebar-start">
        <IconButton
          label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          icon="sidebar"
          onClick={onToggleCollapsed}
        />
        <IconButton label={searchLabel} icon="search" onClick={onSearch} />
        <IconButton label="New chat" icon="compose" onClick={onNewChat} />
      </div>
      <div className="titlebar-section titlebar-center">
        <ContextSwitcher state={state} agent={agent} now={now} />
      </div>
      <div className="titlebar-section titlebar-end">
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
