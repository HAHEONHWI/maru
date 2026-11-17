import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { useMemo, useState, useSyncExternalStore, type ReactElement } from 'react'
import type { Agent, ConnectionState } from '../../shared/assistant'
import type { BotGroup } from '../../shared/groups'
import { useResolvedAppearance } from './agentAppearance'
import { AgentAvatar, CountBadge, StatusDot } from './Avatar'
import { useAssistant, useAssistantState, usePortalContainer } from './context'
import { DeleteAgentDialog } from './DeleteAgentDialog'
import { EditAgentDialog } from './EditAgentDialog'
import { STATUS_LABELS } from './format'
import { loadBotGroups, subscribeBotGroups } from './groups'
import { Icon } from './icons'
import { ManageGroupDialog } from './ManageGroupDialog'
import { NewGroupDialog } from './NewGroupDialog'
import { loadPinnedAgents, pinAgent, subscribePinnedAgents, unpinAgent } from './pinnedAgents'
import { PanelResizeHandle } from './PanelResizeHandle'
import { selectAgents, selectBriefingUnread } from './store'
import { Hint } from './ui'
import { useJobSubtitles } from './useJobSubtitles'

export type SettingsSection =
  'general' | 'connection' | 'models' | 'briefings' | 'workspaces' | 'cleanup' | 'usage'

type Props = {
  collapsed: boolean
  onOpenSettings(section: SettingsSection): void
  width: number
  widthMin: number
  widthMax: number
  onWidthChange(width: number): void
  onWidthReset(): void
  onResizeDragChange(dragging: boolean): void
}

/** Pinned grid columns follow the live sidebar width (spec 0018). */
export function pinnedColumns(width: number): number {
  if (width < 230) return 2
  if (width < 340) return 3
  return 4
}

function canDeleteAgent(agent: Agent, connection: ConnectionState): boolean {
  if (agent.isDefault) return false
  if (connection.kind !== 'connected') return false
  return (
    connection.methods.includes('agents.delete') && connection.scopes.includes('operator.admin')
  )
}

function deleteDisabledReason(agent: Agent, connection: ConnectionState): string | null {
  if (agent.isDefault) return 'The default bot cannot be deleted.'
  if (connection.kind !== 'connected') return 'Connect to the Gateway to delete a bot.'
  if (!connection.methods.includes('agents.delete')) {
    return 'This Gateway does not advertise agents.delete.'
  }
  if (!connection.scopes.includes('operator.admin')) {
    return 'Deleting a bot needs operator.admin.'
  }
  return null
}

function botLabel(name: string, agent: Agent): string {
  const unread = agent.unread ? `, ${agent.unread} unread` : ''
  const action = agent.activity ? `, ${agent.activity}` : ''
  const title = agent.title ? `, ${agent.title}` : ''
  return `${name}${title}, ${STATUS_LABELS[agent.status]}${action}${unread}`
}

function StackedAvatars({
  memberIds,
  agents,
}: {
  memberIds: readonly string[]
  agents: readonly Agent[]
}) {
  const shown = memberIds.slice(0, 4)
  return (
    <span className="group-stack" aria-hidden="true">
      {shown.map((id, index) => {
        const agent = agents.find((candidate) => candidate.id === id)
        return (
          <span key={id} className="group-stack-item" style={{ zIndex: shown.length - index }}>
            <AgentAvatar id={id} name={agent?.name ?? id} size="sm" />
          </span>
        )
      })}
      {memberIds.length > shown.length && (
        <span className="group-stack-more">+{String(memberIds.length - shown.length)}</span>
      )}
    </span>
  )
}

function GroupRow({
  group,
  agents,
  selected,
  collapsed,
  onSelect,
  onEdit,
  onDelete,
}: {
  group: BotGroup
  agents: readonly Agent[]
  selected: boolean
  collapsed: boolean
  onSelect(): void
  onEdit(): void
  onDelete(): void
}) {
  const container = usePortalContainer()
  const [menuOpen, setMenuOpen] = useState(false)
  const [anchor, setAnchor] = useState<{ x: number; y: number } | null>(null)
  const memberNames = group.memberIds
    .map((id) => agents.find((agent) => agent.id === id)?.name ?? id)
    .join(', ')

  return (
    <>
      <span
        onContextMenu={(event) => {
          event.preventDefault()
          setAnchor({ x: event.clientX, y: event.clientY })
          setMenuOpen(true)
        }}
      >
        <Hint label={memberNames} side="right">
          <button
            type="button"
            className="group-row"
            aria-pressed={selected}
            aria-label={`${group.name}, ${String(group.memberIds.length)} bots`}
            onClick={onSelect}
          >
            <StackedAvatars memberIds={group.memberIds} agents={agents} />
            {!collapsed && (
              <span className="group-row-meta">
                <span className="group-row-name">{group.name}</span>
                <span className="group-row-count">{String(group.memberIds.length)} bots</span>
              </span>
            )}
          </button>
        </Hint>
      </span>
      <DropdownMenu.Root
        open={menuOpen}
        onOpenChange={(open) => {
          setMenuOpen(open)
          if (!open) setAnchor(null)
        }}
      >
        <DropdownMenu.Trigger asChild>
          <span
            aria-hidden="true"
            className="agent-tile-menu-anchor"
            style={anchor ? { left: anchor.x, top: anchor.y } : undefined}
          />
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal container={container}>
          <DropdownMenu.Content className="menu" side="bottom" align="start" sideOffset={4}>
            <DropdownMenu.Item className="menu-item" onSelect={onSelect}>
              Open
            </DropdownMenu.Item>
            <DropdownMenu.Item className="menu-item" onSelect={onEdit}>
              Edit group
            </DropdownMenu.Item>
            <DropdownMenu.Separator className="menu-separator" />
            <DropdownMenu.Item className="menu-item" data-tone="danger" onSelect={onDelete}>
              Delete group
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </>
  )
}

function BotMenu({
  agent,
  pinned,
  connection,
  onSelect,
  onEdit,
  onDelete,
  children,
}: {
  agent: Agent
  pinned: boolean
  connection: ConnectionState
  onSelect(): void
  onEdit(): void
  onDelete(): void
  children: ReactElement
}) {
  const container = usePortalContainer()
  const [menuOpen, setMenuOpen] = useState(false)
  const [anchor, setAnchor] = useState<{ x: number; y: number } | null>(null)
  const deleteReason = deleteDisabledReason(agent, connection)
  const deleteOk = canDeleteAgent(agent, connection)

  return (
    <>
      <span
        onContextMenu={(event) => {
          event.preventDefault()
          setAnchor({ x: event.clientX, y: event.clientY })
          setMenuOpen(true)
        }}
      >
        {children}
      </span>
      <DropdownMenu.Root
        open={menuOpen}
        onOpenChange={(open) => {
          setMenuOpen(open)
          if (!open) setAnchor(null)
        }}
      >
        <DropdownMenu.Trigger asChild>
          <span
            aria-hidden="true"
            className="agent-tile-menu-anchor"
            style={anchor ? { left: anchor.x, top: anchor.y } : undefined}
          />
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal container={container}>
          <DropdownMenu.Content className="menu" side="bottom" align="start" sideOffset={4}>
            <DropdownMenu.Item className="menu-item" onSelect={onSelect}>
              Open
            </DropdownMenu.Item>
            <DropdownMenu.Item
              className="menu-item"
              onSelect={() => (pinned ? unpinAgent(agent.id) : pinAgent(agent.id))}
            >
              {pinned ? 'Unpin' : 'Pin'}
            </DropdownMenu.Item>
            <DropdownMenu.Item className="menu-item" onSelect={onEdit}>
              Edit agent
            </DropdownMenu.Item>
            <DropdownMenu.Separator className="menu-separator" />
            <DropdownMenu.Item
              className="menu-item"
              data-tone="danger"
              disabled={!deleteOk}
              title={deleteReason ?? undefined}
              onSelect={onDelete}
            >
              Delete bot
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </>
  )
}

function PinnedTile({
  agent,
  selected,
  connection,
  subtitle,
  onSelect,
  onEdit,
  onDelete,
}: {
  agent: Agent
  selected: boolean
  connection: ConnectionState
  subtitle: string | null
  onSelect(): void
  onEdit(): void
  onDelete(): void
}) {
  const appearance = useResolvedAppearance(agent.id, agent.name)
  const line = subtitle ?? agent.title
  const hover =
    agent.activity ??
    (line ? `${STATUS_LABELS[agent.status]} · ${line}` : STATUS_LABELS[agent.status])

  return (
    <BotMenu
      agent={agent}
      pinned
      connection={connection}
      onSelect={onSelect}
      onEdit={onEdit}
      onDelete={onDelete}
    >
      <Hint label={hover} side="right">
        <button
          type="button"
          className="agent-tile"
          aria-pressed={selected}
          aria-label={botLabel(appearance.displayName, agent)}
          onClick={onSelect}
        >
          <span className="agent-tile-avatar">
            <AgentAvatar id={agent.id} name={agent.name} size="lg" />
            <StatusDot status={agent.status} />
            <CountBadge count={agent.unread} label="unread" />
          </span>
          <span className="agent-tile-name">{appearance.displayName}</span>
          {line && <span className="agent-tile-title">{line}</span>}
        </button>
      </Hint>
    </BotMenu>
  )
}

function UnpinnedRow({
  agent,
  selected,
  connection,
  collapsed,
  subtitle,
  onSelect,
  onEdit,
  onDelete,
}: {
  agent: Agent
  selected: boolean
  connection: ConnectionState
  collapsed: boolean
  subtitle: string | null
  onSelect(): void
  onEdit(): void
  onDelete(): void
}) {
  const appearance = useResolvedAppearance(agent.id, agent.name)
  const line = subtitle ?? agent.title
  const hover =
    agent.activity ??
    (line ? `${STATUS_LABELS[agent.status]} · ${line}` : STATUS_LABELS[agent.status])

  return (
    <BotMenu
      agent={agent}
      pinned={false}
      connection={connection}
      onSelect={onSelect}
      onEdit={onEdit}
      onDelete={onDelete}
    >
      <Hint label={hover} side="right">
        <button
          type="button"
          className="bot-row"
          aria-pressed={selected}
          aria-label={botLabel(appearance.displayName, agent)}
          onClick={onSelect}
        >
          <span className="bot-row-avatar">
            <AgentAvatar id={agent.id} name={agent.name} size={collapsed ? 'md' : 'sm'} />
            <StatusDot status={agent.status} />
            <CountBadge count={agent.unread} label="unread" />
          </span>
          {!collapsed && (
            <span className="bot-row-text">
              <span className="bot-row-name">{appearance.displayName}</span>
              {line && <span className="bot-row-title">{line}</span>}
            </span>
          )}
        </button>
      </Hint>
    </BotMenu>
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
  const agents = useMemo(() => selectAgents(state), [state])
  const agentIds = useMemo(() => agents.map((agent) => agent.id), [agents])
  const jobSubtitles = useJobSubtitles(agentIds)
  const briefingUnread = selectBriefingUnread(state)
  const view = state.view
  const connection = state.index.connection
  const pinnedIds = useSyncExternalStore(subscribePinnedAgents, loadPinnedAgents, loadPinnedAgents)
  const groups = useSyncExternalStore(subscribeBotGroups, loadBotGroups, loadBotGroups)
  const pinnedSet = useMemo(() => new Set(pinnedIds), [pinnedIds])
  const pinned = useMemo(() => {
    const byId = new Map(agents.map((agent) => [agent.id, agent]))
    const ordered = pinnedIds.flatMap((id) => {
      const agent = byId.get(id)
      return agent ? [agent] : []
    })
    return ordered
  }, [agents, pinnedIds])
  const unpinned = useMemo(
    () => agents.filter((agent) => !pinnedSet.has(agent.id)),
    [agents, pinnedSet],
  )
  const columns = pinnedColumns(width)
  const [editing, setEditing] = useState<Agent | null>(null)
  const [deleting, setDeleting] = useState<Agent | null>(null)
  const [creatingGroup, setCreatingGroup] = useState(false)
  const [managingGroup, setManagingGroup] = useState<{
    group: BotGroup
    mode: 'edit' | 'delete'
  } | null>(null)

  return (
    <aside className="sidebar" aria-label="Bot roster">
      <nav className="sidebar-scroll" aria-label="Bots">
        <Hint label="Briefings · Routines only" side="right">
          <button
            type="button"
            className="briefings-entry"
            aria-current={view?.kind === 'briefings' ? 'page' : undefined}
            aria-label={
              briefingUnread
                ? `Briefings, routines only, ${briefingUnread} unread`
                : 'Briefings, routines only'
            }
            onClick={() => store.dispatch({ type: 'select-briefings' })}
          >
            <span className="briefings-icon">
              <Icon name="inbox" size={18} />
            </span>
            <span className="briefings-label">Briefings</span>
            <CountBadge count={briefingUnread} label="unread briefings" />
          </button>
        </Hint>

        {pinned.length > 0 && (
          <div
            className="agent-grid"
            role="group"
            style={{ gridTemplateColumns: `repeat(${String(columns)}, minmax(0, 1fr))` }}
            aria-label="Pinned bots"
          >
            {pinned.map((agent) => (
              <PinnedTile
                key={agent.id}
                agent={agent}
                selected={view?.kind === 'agent' && view.agentId === agent.id}
                connection={connection}
                subtitle={jobSubtitles.get(agent.id) ?? null}
                onSelect={() => store.dispatch({ type: 'select-agent', agentId: agent.id })}
                onEdit={() => setEditing(agent)}
                onDelete={() => setDeleting(agent)}
              />
            ))}
          </div>
        )}

        {unpinned.length > 0 && (
          <ul className="bot-list" aria-label="Bots">
            {unpinned.map((agent) => (
              <li key={agent.id}>
                <UnpinnedRow
                  agent={agent}
                  selected={view?.kind === 'agent' && view.agentId === agent.id}
                  connection={connection}
                  collapsed={collapsed}
                  subtitle={jobSubtitles.get(agent.id) ?? null}
                  onSelect={() => store.dispatch({ type: 'select-agent', agentId: agent.id })}
                  onEdit={() => setEditing(agent)}
                  onDelete={() => setDeleting(agent)}
                />
              </li>
            ))}
          </ul>
        )}

        <div className="groups-section" role="group" aria-label="Groups">
          <div className="groups-header">
            {!collapsed && <span className="groups-heading">Groups</span>}
            <Hint label="New group" side="right">
              <button
                type="button"
                className="groups-new"
                aria-label="New group"
                disabled={agents.length < 2 || connection.kind !== 'connected'}
                onClick={() => setCreatingGroup(true)}
              >
                <Icon name="compose" size={14} />
                {!collapsed && <span>New group</span>}
              </button>
            </Hint>
          </div>
          {groups.length > 0 && (
            <ul className="group-list" aria-label="Bot groups">
              {groups.map((group) => (
                <li key={group.id}>
                  <GroupRow
                    group={group}
                    agents={agents}
                    selected={view?.kind === 'group' && view.groupId === group.id}
                    collapsed={collapsed}
                    onSelect={() =>
                      store.dispatch({
                        type: 'select-group',
                        groupId: group.id,
                        coordinatorId: group.coordinatorId,
                        sessionKey: group.sessionKey,
                      })
                    }
                    onEdit={() => setManagingGroup({ group, mode: 'edit' })}
                    onDelete={() => setManagingGroup({ group, mode: 'delete' })}
                  />
                </li>
              ))}
            </ul>
          )}
        </div>
      </nav>

      <div className="sidebar-bottom">
        <UserChip collapsed={collapsed} onOpenSettings={onOpenSettings} />
      </div>
      {editing && (
        <EditAgentDialog key={editing.id} agent={editing} onClose={() => setEditing(null)} />
      )}
      {deleting && (
        <DeleteAgentDialog key={deleting.id} agent={deleting} onClose={() => setDeleting(null)} />
      )}
      {creatingGroup && (
        <NewGroupDialog
          agents={agents}
          onClose={() => setCreatingGroup(false)}
          onCreated={(groupId, coordinatorId, sessionKey) => {
            store.dispatch({ type: 'select-group', groupId, coordinatorId, sessionKey })
          }}
        />
      )}
      {managingGroup && (
        <ManageGroupDialog
          key={`${managingGroup.group.id}:${managingGroup.mode}`}
          group={managingGroup.group}
          agents={agents}
          mode={managingGroup.mode}
          onClose={() => setManagingGroup(null)}
          onChanged={() => undefined}
          onDeleted={() => {
            if (view?.kind === 'group' && view.groupId === managingGroup.group.id) {
              const fallback = agents.find((agent) => agent.isDefault) ?? agents[0]
              if (fallback) store.dispatch({ type: 'select-agent', agentId: fallback.id })
            }
          }}
        />
      )}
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
