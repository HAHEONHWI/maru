import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import {
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type DragEvent,
  type KeyboardEvent,
  type ReactElement,
} from 'react'
import {
  mainSessionKey,
  type Agent,
  type ConnectionState,
  type Session,
} from '../../shared/assistant'
import type { BotGroup } from '../../shared/groups'
import { useResolvedAppearance } from './agentAppearance'
import {
  loadAgentOrder,
  mergeReorderedIds,
  moveIdBy,
  orderAgents,
  reorderIds,
  saveAgentOrder,
  subscribeAgentOrder,
} from './agentOrder'
import { AgentAvatar, CountBadge, StatusDot } from './Avatar'
import { useAssistant, useAssistantState, usePortalContainer } from './context'
import { DeleteAgentDialog } from './DeleteAgentDialog'
import { BotComputerMark } from './BotComputer'
import { EditAgentDialog } from './EditAgentDialog'
import { STATUS_LABELS } from './format'
import { loadBotGroups, loadPendingBotGroups, subscribeBotGroups } from './groups'
import { hideAgent, loadHiddenAgents, subscribeHiddenAgents, unhideAgent } from './hiddenAgents'
import { Icon } from './icons'
import { ManageGroupDialog } from './ManageGroupDialog'
import { setAgentMuted, setGroupMuted, useNotificationSettings } from './notificationPrefs'
import { NewGroupDialog } from './NewGroupDialog'
import {
  loadPinnedAgents,
  pinAgent,
  savePinnedAgents,
  subscribePinnedAgents,
  unpinAgent,
} from './pinnedAgents'
import { PanelResizeHandle } from './PanelResizeHandle'
import {
  pinnedColumns,
  rosterLayout,
  SIDEBAR_RAIL_WIDTH,
  truncatePreview,
  type RosterLayout,
} from './rosterLayout'
import { selectAgentPending, selectAgents } from './store'
import { SubscriptionsRail } from './SubscriptionsRail'
import { resolveTheme, sidebarSurfaceColor, useAppearance } from './settings'
import { Hint, IconButton } from './ui'
import { useJobSubtitles } from './useJobSubtitles'

export type SettingsSection =
  | 'general'
  | 'notifications'
  | 'connection'
  | 'account'
  | 'memory'
  | 'briefings'
  | 'workspaces'
  | 'devices'
  | 'connectors'
  | 'setup'
  | 'cleanup'
  | 'usage'

type Props = {
  collapsed: boolean
  onToggleCollapsed(): void
  onNewBot?(): void
  onOpenSettings(section: SettingsSection): void
  onOpenBotInfo?(agentId: string): void
  width: number
  widthMin: number
  widthMax: number
  onWidthChange(width: number): void
  onWidthReset(): void
  onCollapseToRail(): void
  onResizeDragChange(dragging: boolean): void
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

function railTooltip(name: string, agent: Agent, subtitle: string | null = null): string {
  if (agent.activity) return `${name} · ${agent.activity}`
  if (subtitle) return `${name} · ${subtitle}`
  return `${name} · ${STATUS_LABELS[agent.status]}`
}

function mainPreview(sessions: readonly Session[], agentId: string): string {
  return sessions.find((session) => session.key === mainSessionKey(agentId))?.preview ?? ''
}

function useUnreadBadgeCount(agentId: string, unread: number): number {
  const muted = useNotificationSettings().mutedAgents.includes(agentId)
  return muted ? 0 : unread
}

const BOT_DRAG_MIME = 'application/x-maru-bot'

type BotSection = 'pinned' | 'unpinned'

type DragPayload = {
  section: BotSection
  agentId: string
}

type BotReorderProps = {
  dragging: boolean
  dropTarget: boolean
  canMoveUp: boolean
  canMoveDown: boolean
  onMoveUp(): void
  onMoveDown(): void
  onDragStart(event: DragEvent<HTMLButtonElement>): void
  onDragOver(event: DragEvent<HTMLButtonElement>): void
  onDragLeave(event: DragEvent<HTMLButtonElement>): void
  onDrop(event: DragEvent<HTMLButtonElement>): void
  onDragEnd(): void
  onKeyDown(event: KeyboardEvent<HTMLButtonElement>): void
}

function parseDragPayload(dataTransfer: DataTransfer | null): DragPayload | null {
  if (!dataTransfer) return null
  const raw = dataTransfer.getData(BOT_DRAG_MIME)
  if (!raw) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return null
    const row = parsed as Record<string, unknown>
    if (
      (row.section !== 'pinned' && row.section !== 'unpinned') ||
      typeof row.agentId !== 'string'
    ) {
      return null
    }
    return { section: row.section, agentId: row.agentId }
  } catch {
    return null
  }
}

function StackedAvatars({
  memberIds,
  agents,
  layout,
}: {
  memberIds: readonly string[]
  agents: readonly Agent[]
  layout: RosterLayout
}) {
  if (layout === 'rail') {
    const firstId = memberIds[0]
    const firstAgent = firstId ? agents.find((candidate) => candidate.id === firstId) : undefined
    const extra = Math.max(0, memberIds.length - 1)
    return (
      <span className="group-rail-avatar" aria-hidden="true">
        {firstId && <AgentAvatar id={firstId} name={firstAgent?.name ?? firstId} size="md" />}
        {extra > 0 && <span className="group-rail-badge">+{String(extra)}</span>}
      </span>
    )
  }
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
  pending,
  selected,
  layout,
  onSelect,
  onEdit,
  onDelete,
}: {
  group: BotGroup
  agents: readonly Agent[]
  pending: boolean
  selected: boolean
  layout: RosterLayout
  onSelect(): void
  onEdit(): void
  onDelete(): void
}) {
  const container = usePortalContainer()
  const [menuOpen, setMenuOpen] = useState(false)
  const [anchor, setAnchor] = useState<{ x: number; y: number } | null>(null)
  const muted = useNotificationSettings().mutedGroups.includes(group.sessionKey)
  const memberNames = group.memberIds
    .map((id) => agents.find((agent) => agent.id === id)?.name ?? id)
    .join(', ')
  const compact = layout === 'rail'
  const botCount = group.memberIds.length === 1 ? '1 bot' : `${String(group.memberIds.length)} bots`
  const hintLabel = compact
    ? memberNames
      ? `${group.name} · ${memberNames}`
      : group.name
    : memberNames

  return (
    <>
      <span
        onContextMenu={(event) => {
          event.preventDefault()
          setAnchor({ x: event.clientX, y: event.clientY })
          setMenuOpen(true)
        }}
      >
        <Hint label={hintLabel} side="right">
          <button
            type="button"
            className={compact ? 'group-row group-row-rail' : 'group-row'}
            data-pending={pending || undefined}
            aria-busy={pending || undefined}
            aria-pressed={selected}
            aria-label={`${group.name}, ${botCount}`}
            onClick={onSelect}
          >
            <StackedAvatars memberIds={group.memberIds} agents={agents} layout={layout} />
            {!compact && (
              <span className="group-row-meta">
                <span className="group-row-name">{group.name}</span>
                <span className="group-row-count">{botCount}</span>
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
              Edit team
            </DropdownMenu.Item>
            <DropdownMenu.Item
              className="menu-item"
              onSelect={() => void setGroupMuted(group.sessionKey, !muted)}
            >
              {muted ? 'Unmute notifications' : 'Mute notifications'}
            </DropdownMenu.Item>
            <DropdownMenu.Separator className="menu-separator" />
            <DropdownMenu.Item className="menu-item" data-tone="danger" onSelect={onDelete}>
              Delete team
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
  hidden,
  connection,
  onSelect,
  onEdit,
  onInfo,
  onDelete,
  canMoveUp,
  canMoveDown,
  onMoveUp,
  onMoveDown,
  gridCell = false,
  children,
}: {
  agent: Agent
  pinned: boolean
  hidden: boolean
  connection: ConnectionState
  onSelect(): void
  onEdit(): void
  onInfo(): void
  onDelete(): void
  canMoveUp?: boolean
  canMoveDown?: boolean
  onMoveUp?(): void
  onMoveDown?(): void
  gridCell?: boolean
  children: ReactElement
}) {
  const container = usePortalContainer()
  const [menuOpen, setMenuOpen] = useState(false)
  const [anchor, setAnchor] = useState<{ x: number; y: number } | null>(null)
  const deleteReason = deleteDisabledReason(agent, connection)
  const deleteOk = canDeleteAgent(agent, connection)
  const muted = useNotificationSettings().mutedAgents.includes(agent.id)

  return (
    <>
      <span
        className={gridCell ? 'agent-grid-cell' : undefined}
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
              onSelect={() => {
                if (pinned) {
                  unpinAgent(agent.id)
                  return
                }
                unhideAgent(agent.id)
                pinAgent(agent.id)
              }}
            >
              {pinned ? 'Unpin' : 'Pin'}
            </DropdownMenu.Item>
            {onMoveUp && onMoveDown && (
              <>
                <DropdownMenu.Item className="menu-item" disabled={!canMoveUp} onSelect={onMoveUp}>
                  Move up
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  className="menu-item"
                  disabled={!canMoveDown}
                  onSelect={onMoveDown}
                >
                  Move down
                </DropdownMenu.Item>
              </>
            )}
            <DropdownMenu.Item
              className="menu-item"
              onSelect={() => {
                if (hidden) {
                  unhideAgent(agent.id)
                  return
                }
                unpinAgent(agent.id)
                hideAgent(agent.id)
              }}
            >
              {hidden ? 'Show in roster' : 'Hide bot'}
            </DropdownMenu.Item>
            <DropdownMenu.Item
              className="menu-item"
              onSelect={() => void setAgentMuted(agent.id, !muted)}
            >
              {muted ? 'Unmute notifications' : 'Mute notifications'}
            </DropdownMenu.Item>
            <DropdownMenu.Item className="menu-item" onSelect={onInfo}>
              Bot info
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
  layout,
  connection,
  subtitle,
  reorder,
  onSelect,
  onEdit,
  onInfo,
  onDelete,
}: {
  agent: Agent
  selected: boolean
  layout: RosterLayout
  connection: ConnectionState
  subtitle: string | null
  reorder: BotReorderProps
  onSelect(): void
  onEdit(): void
  onInfo(): void
  onDelete(): void
}) {
  const state = useAssistantState()
  const pending = selectAgentPending(state, agent.id)
  const appearance = useResolvedAppearance(agent.id, agent.name)
  const badgeCount = useUnreadBadgeCount(agent.id, agent.unread)
  const hover =
    layout === 'rail'
      ? railTooltip(appearance.displayName, agent, subtitle)
      : (agent.activity ?? STATUS_LABELS[agent.status])
  const rail = layout === 'rail'

  return (
    <BotMenu
      agent={agent}
      pinned
      hidden={false}
      connection={connection}
      gridCell={!rail}
      canMoveUp={reorder.canMoveUp}
      canMoveDown={reorder.canMoveDown}
      onMoveUp={reorder.onMoveUp}
      onMoveDown={reorder.onMoveDown}
      onSelect={onSelect}
      onEdit={onEdit}
      onInfo={onInfo}
      onDelete={onDelete}
    >
      <Hint label={hover} side="right">
        <button
          type="button"
          className={rail ? 'bot-rail-item' : 'agent-tile'}
          draggable
          aria-pressed={selected}
          aria-label={botLabel(appearance.displayName, agent)}
          aria-keyshortcuts={
            rail
              ? 'Alt+ArrowUp Alt+ArrowDown'
              : 'Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight'
          }
          data-pending={pending || undefined}
          data-dragging={reorder.dragging || undefined}
          data-drop-target={reorder.dropTarget || undefined}
          onClick={onSelect}
          onDragStart={reorder.onDragStart}
          onDragOver={reorder.onDragOver}
          onDragLeave={reorder.onDragLeave}
          onDrop={reorder.onDrop}
          onDragEnd={reorder.onDragEnd}
          onKeyDown={reorder.onKeyDown}
        >
          <span className={rail ? 'bot-rail-avatar' : 'agent-tile-avatar'}>
            <AgentAvatar id={agent.id} name={agent.name} size={rail ? 'md' : 'xl'} />
            <StatusDot status={agent.status} />
            <BotComputerMark agent={agent} />
            <CountBadge count={badgeCount} label="unread" />
          </span>
          {!rail && <span className="agent-tile-name">{appearance.displayName}</span>}
        </button>
      </Hint>
    </BotMenu>
  )
}

function UnpinnedRow({
  agent,
  selected,
  layout,
  preview,
  hidden = false,
  connection,
  subtitle,
  reorder,
  onSelect,
  onEdit,
  onInfo,
  onDelete,
}: {
  agent: Agent
  selected: boolean
  layout: RosterLayout
  preview: string
  hidden?: boolean
  connection: ConnectionState
  subtitle: string | null
  reorder?: BotReorderProps
  onSelect(): void
  onEdit(): void
  onInfo(): void
  onDelete(): void
}) {
  const state = useAssistantState()
  const pending = selectAgentPending(state, agent.id)
  const appearance = useResolvedAppearance(agent.id, agent.name)
  const badgeCount = useUnreadBadgeCount(agent.id, agent.unread)
  const rail = layout === 'rail'
  const line = subtitle ?? truncatePreview(preview, layout)
  const hover = rail
    ? railTooltip(appearance.displayName, agent, subtitle)
    : (agent.activity ??
      (line ||
        (agent.title
          ? `${STATUS_LABELS[agent.status]} · ${agent.title}`
          : STATUS_LABELS[agent.status])))

  return (
    <BotMenu
      agent={agent}
      pinned={false}
      hidden={hidden}
      connection={connection}
      canMoveUp={reorder?.canMoveUp}
      canMoveDown={reorder?.canMoveDown}
      onMoveUp={reorder?.onMoveUp}
      onMoveDown={reorder?.onMoveDown}
      onSelect={onSelect}
      onEdit={onEdit}
      onInfo={onInfo}
      onDelete={onDelete}
    >
      <Hint label={hover} side="right">
        <button
          type="button"
          className={rail ? 'bot-rail-item' : 'bot-row'}
          draggable={reorder ? true : undefined}
          aria-pressed={selected}
          aria-label={botLabel(appearance.displayName, agent)}
          aria-keyshortcuts={reorder ? 'Alt+ArrowUp Alt+ArrowDown' : undefined}
          data-pending={pending || undefined}
          data-dragging={reorder?.dragging || undefined}
          data-drop-target={reorder?.dropTarget || undefined}
          onClick={onSelect}
          onDragStart={reorder?.onDragStart}
          onDragOver={reorder?.onDragOver}
          onDragLeave={reorder?.onDragLeave}
          onDrop={reorder?.onDrop}
          onDragEnd={reorder?.onDragEnd}
          onKeyDown={reorder?.onKeyDown}
        >
          <span className={rail ? 'bot-rail-avatar' : 'bot-row-avatar'}>
            <AgentAvatar id={agent.id} name={agent.name} size="md" />
            <StatusDot status={agent.status} />
            <BotComputerMark agent={agent} />
            <CountBadge count={badgeCount} label="unread" />
          </span>
          {!rail && (
            <span className="bot-row-text">
              <span className="bot-row-name">{appearance.displayName}</span>
              {line && <span className="bot-row-preview">{line}</span>}
            </span>
          )}
        </button>
      </Hint>
    </BotMenu>
  )
}

function HiddenRow({
  agent,
  selected,
  layout,
  preview,
  connection,
  subtitle,
  onSelect,
  onEdit,
  onInfo,
  onDelete,
}: {
  agent: Agent
  selected: boolean
  layout: RosterLayout
  preview: string
  connection: ConnectionState
  subtitle: string | null
  onSelect(): void
  onEdit(): void
  onInfo(): void
  onDelete(): void
}) {
  const appearance = useResolvedAppearance(agent.id, agent.name)
  const badgeCount = useUnreadBadgeCount(agent.id, agent.unread)
  const line = subtitle ?? truncatePreview(preview, layout)
  const hover =
    agent.activity ??
    (line ||
      (agent.title
        ? `${STATUS_LABELS[agent.status]} · ${agent.title}`
        : STATUS_LABELS[agent.status]))

  return (
    <BotMenu
      agent={agent}
      pinned={false}
      hidden
      connection={connection}
      onSelect={onSelect}
      onEdit={onEdit}
      onInfo={onInfo}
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
            <AgentAvatar id={agent.id} name={agent.name} size="md" />
            <StatusDot status={agent.status} />
            <BotComputerMark agent={agent} />
            <CountBadge count={badgeCount} label="unread" />
          </span>
          <span className="bot-row-text">
            <span className="bot-row-name">{appearance.displayName}</span>
            {line && <span className="bot-row-preview">{line}</span>}
          </span>
        </button>
      </Hint>
    </BotMenu>
  )
}

function UserChip({
  layout,
  onOpenSettings,
}: {
  layout: RosterLayout
  onOpenSettings(section: SettingsSection): void
}) {
  const container = usePortalContainer()
  const compact = layout === 'rail'
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger className="user-chip" aria-label="Account menu">
        <span className="avatar" data-size="sm" data-glyph="initial" data-variant="user">
          Y
        </span>
        {!compact && (
          <>
            <span className="user-chip-name">You</span>
            <Icon name="more" />
          </>
        )}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal container={container}>
        <DropdownMenu.Content
          className="menu"
          data-width={compact ? 'content' : 'trigger'}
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
  onNewBot,
  onOpenSettings,
  onOpenBotInfo,
  width,
  widthMin,
  widthMax,
  onWidthChange,
  onWidthReset,
  onCollapseToRail,
  onResizeDragChange,
}: Props) {
  const handleNewBot = onNewBot ?? (() => undefined)
  const { store } = useAssistant()
  const state = useAssistantState()
  const agents = useMemo(() => selectAgents(state), [state])
  const agentIds = useMemo(() => agents.map((agent) => agent.id), [agents])
  const jobSubtitles = useJobSubtitles(agentIds)
  const sessions = state.index.sessions
  const view = state.view
  const connection = state.index.connection
  const layout = rosterLayout(width, collapsed)
  const pinnedIds = useSyncExternalStore(subscribePinnedAgents, loadPinnedAgents, loadPinnedAgents)
  const hiddenIds = useSyncExternalStore(subscribeHiddenAgents, loadHiddenAgents, loadHiddenAgents)
  const agentOrder = useSyncExternalStore(subscribeAgentOrder, loadAgentOrder, loadAgentOrder)
  const groups = useSyncExternalStore(subscribeBotGroups, loadBotGroups, loadBotGroups)
  const pendingGroups = useSyncExternalStore(
    subscribeBotGroups,
    loadPendingBotGroups,
    loadPendingBotGroups,
  )
  const pinnedSet = useMemo(() => new Set(pinnedIds), [pinnedIds])
  const hiddenSet = useMemo(() => new Set(hiddenIds), [hiddenIds])
  const pinned = useMemo(() => {
    const byId = new Map(agents.map((agent) => [agent.id, agent]))
    return pinnedIds.flatMap((id) => {
      const agent = byId.get(id)
      return agent ? [agent] : []
    })
  }, [agents, pinnedIds])
  const unpinned = useMemo(
    () =>
      orderAgents(
        agents.filter((agent) => !pinnedSet.has(agent.id) && !hiddenSet.has(agent.id)),
        agentOrder,
      ),
    [agents, pinnedSet, hiddenSet, agentOrder],
  )
  const hidden = useMemo(
    () => agents.filter((agent) => hiddenSet.has(agent.id) && !pinnedSet.has(agent.id)),
    [agents, hiddenSet, pinnedSet],
  )
  const columns = pinnedColumns(width, collapsed)
  const [editing, setEditing] = useState<Agent | null>(null)
  const [deleting, setDeleting] = useState<Agent | null>(null)
  const [creatingGroup, setCreatingGroup] = useState(false)
  const [hiddenOpen, setHiddenOpen] = useState(false)
  const [managingGroup, setManagingGroup] = useState<{
    group: BotGroup
    mode: 'edit' | 'delete'
  } | null>(null)
  const dragRef = useRef<DragPayload | null>(null)
  const [dragging, setDragging] = useState<DragPayload | null>(null)
  const [dropTarget, setDropTarget] = useState<DragPayload | null>(null)

  const clearDrag = () => {
    dragRef.current = null
    setDragging(null)
    setDropTarget(null)
  }

  const reorderSection = (section: BotSection, fromId: string, toId: string) => {
    if (section === 'pinned') {
      const visible = pinned.map((agent) => agent.id)
      const next = reorderIds(visible, fromId, toId)
      if (next.every((id, index) => id === visible[index])) return
      savePinnedAgents(mergeReorderedIds(next, pinnedIds))
      return
    }
    const visible = unpinned.map((agent) => agent.id)
    const next = reorderIds(visible, fromId, toId)
    if (next.every((id, index) => id === visible[index])) return
    saveAgentOrder(mergeReorderedIds(next, agentOrder))
  }

  const moveSectionBy = (section: BotSection, agentId: string, delta: -1 | 1): boolean => {
    if (section === 'pinned') {
      const visible = pinned.map((agent) => agent.id)
      const next = moveIdBy(visible, agentId, delta)
      if (next.every((id, index) => id === visible[index])) return false
      savePinnedAgents(mergeReorderedIds(next, pinnedIds))
      return true
    }
    const visible = unpinned.map((agent) => agent.id)
    const next = moveIdBy(visible, agentId, delta)
    if (next.every((id, index) => id === visible[index])) return false
    saveAgentOrder(mergeReorderedIds(next, agentOrder))
    return true
  }

  const reorderPropsFor = (
    section: BotSection,
    agentId: string,
    index: number,
    total: number,
  ): BotReorderProps => ({
    dragging: dragging?.section === section && dragging.agentId === agentId,
    dropTarget: dropTarget?.section === section && dropTarget.agentId === agentId,
    canMoveUp: index > 0,
    canMoveDown: index < total - 1,
    onMoveUp: () => {
      moveSectionBy(section, agentId, -1)
    },
    onMoveDown: () => {
      moveSectionBy(section, agentId, 1)
    },
    onDragStart: (event) => {
      const payload: DragPayload = { section, agentId }
      dragRef.current = payload
      setDragging(payload)
      setDropTarget(null)
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = 'move'
        event.dataTransfer.setData(BOT_DRAG_MIME, JSON.stringify(payload))
        event.dataTransfer.setData('text/plain', agentId)
      }
    },
    onDragOver: (event) => {
      const active = dragRef.current ?? parseDragPayload(event.dataTransfer)
      if (!active || active.section !== section) return
      event.preventDefault()
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
      if (active.agentId === agentId) {
        setDropTarget(null)
        return
      }
      setDropTarget((current) =>
        current?.section === section && current.agentId === agentId
          ? current
          : { section, agentId },
      )
    },
    onDragLeave: (event) => {
      const related = event.relatedTarget as Node | null
      if (related && event.currentTarget.contains(related)) return
      setDropTarget((current) =>
        current?.section === section && current.agentId === agentId ? null : current,
      )
    },
    onDrop: (event) => {
      const active = dragRef.current ?? parseDragPayload(event.dataTransfer)
      clearDrag()
      if (!active || active.section !== section || active.agentId === agentId) return
      event.preventDefault()
      reorderSection(section, active.agentId, agentId)
    },
    onDragEnd: clearDrag,
    onKeyDown: (event) => {
      if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
      const horizontal = section === 'pinned' && layout !== 'rail'
      let delta: -1 | 1 | null = null
      if (event.key === 'ArrowUp' || (horizontal && event.key === 'ArrowLeft')) delta = -1
      else if (event.key === 'ArrowDown' || (horizontal && event.key === 'ArrowRight')) delta = 1
      if (delta === null) return
      event.preventDefault()
      const target = event.currentTarget
      if (moveSectionBy(section, agentId, delta)) {
        queueMicrotask(() => {
          if (target.isConnected && document.activeElement !== target) target.focus()
        })
      }
    },
  })

  const selectAgent = (agentId: string) => store.dispatch({ type: 'select-agent', agentId })
  const appearance = useAppearance()
  const resolvedTheme = resolveTheme(appearance.theme)
  const sidebarBg = sidebarSurfaceColor(resolvedTheme)

  return (
    <aside
      className="sidebar"
      data-roster-layout={layout}
      data-theme={resolvedTheme}
      data-material={appearance.material}
      style={appearance.material === 'solid' ? { backgroundColor: sidebarBg } : undefined}
      aria-label="Bot roster"
    >
      <nav className="sidebar-scroll" aria-label="Bots">
        {pinned.length > 0 && (
          <div
            className={layout === 'rail' ? 'bot-rail-stack' : 'agent-grid'}
            role="group"
            style={
              layout === 'rail'
                ? undefined
                : ({ '--agent-grid-cols': String(columns) } as CSSProperties)
            }
            aria-label="Pinned bots"
          >
            {pinned.map((agent, index) => (
              <PinnedTile
                key={agent.id}
                agent={agent}
                selected={view?.kind === 'agent' && view.agentId === agent.id}
                layout={layout}
                connection={connection}
                subtitle={jobSubtitles.get(agent.id) ?? null}
                reorder={reorderPropsFor('pinned', agent.id, index, pinned.length)}
                onSelect={() => selectAgent(agent.id)}
                onEdit={() => setEditing(agent)}
                onInfo={() => onOpenBotInfo?.(agent.id)}
                onDelete={() => setDeleting(agent)}
              />
            ))}
          </div>
        )}

        {layout === 'rail' && pinned.length > 0 && unpinned.length > 0 && (
          <div className="bot-rail-divider" role="separator" />
        )}

        {unpinned.length > 0 && (
          <ul className={layout === 'rail' ? 'bot-rail-stack' : 'bot-list'} aria-label="Bots">
            {unpinned.map((agent, index) => (
              <li key={agent.id}>
                <UnpinnedRow
                  agent={agent}
                  selected={view?.kind === 'agent' && view.agentId === agent.id}
                  layout={layout}
                  preview={mainPreview(sessions, agent.id)}
                  connection={connection}
                  subtitle={jobSubtitles.get(agent.id) ?? null}
                  reorder={reorderPropsFor('unpinned', agent.id, index, unpinned.length)}
                  onSelect={() => selectAgent(agent.id)}
                  onEdit={() => setEditing(agent)}
                  onInfo={() => onOpenBotInfo?.(agent.id)}
                  onDelete={() => setDeleting(agent)}
                />
              </li>
            ))}
          </ul>
        )}

        {layout !== 'rail' && hidden.length > 0 && (
          <div className="hidden-bots" role="group" aria-label="Hidden bots">
            <button
              type="button"
              className="hidden-bots-toggle"
              aria-expanded={hiddenOpen}
              onClick={() => setHiddenOpen((open) => !open)}
            >
              <Icon name={hiddenOpen ? 'chevronDown' : 'chevronRight'} size={14} />
              <span>Hidden bots {String(hidden.length)}</span>
            </button>
            {hiddenOpen && (
              <ul className="bot-list" aria-label="Hidden bots list">
                {hidden.map((agent) => (
                  <li key={agent.id}>
                    <HiddenRow
                      agent={agent}
                      selected={view?.kind === 'agent' && view.agentId === agent.id}
                      layout={layout}
                      preview={mainPreview(sessions, agent.id)}
                      connection={connection}
                      subtitle={jobSubtitles.get(agent.id) ?? null}
                      onSelect={() => selectAgent(agent.id)}
                      onEdit={() => setEditing(agent)}
                      onInfo={() => onOpenBotInfo?.(agent.id)}
                      onDelete={() => setDeleting(agent)}
                    />
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {layout === 'rail' && hidden.length > 0 && (
          <>
            {(pinned.length > 0 || unpinned.length > 0) && (
              <div className="bot-rail-divider" role="separator" />
            )}
            <ul className="bot-rail-stack" aria-label="Hidden bots">
              {hidden.map((agent) => (
                <li key={agent.id}>
                  <UnpinnedRow
                    agent={agent}
                    selected={view?.kind === 'agent' && view.agentId === agent.id}
                    layout={layout}
                    preview={mainPreview(sessions, agent.id)}
                    hidden
                    connection={connection}
                    subtitle={jobSubtitles.get(agent.id) ?? null}
                    onSelect={() => selectAgent(agent.id)}
                    onEdit={() => setEditing(agent)}
                    onInfo={() => onOpenBotInfo?.(agent.id)}
                    onDelete={() => setDeleting(agent)}
                  />
                </li>
              ))}
            </ul>
          </>
        )}

        {layout !== 'rail' && (
          <div className="groups-section" role="group" aria-label="Teams">
            <div className="groups-header">
              <span className="groups-heading">Teams</span>
              <Hint label="New team" side="right">
                <button
                  type="button"
                  className="groups-new"
                  aria-label="New team"
                  onClick={() => setCreatingGroup(true)}
                >
                  <Icon name="compose" size={14} />
                  <span>New team</span>
                </button>
              </Hint>
            </div>
            {groups.length > 0 && (
              <ul className="group-list" aria-label="Teams">
                {groups.map((group) => (
                  <li key={group.id}>
                    <GroupRow
                      group={group}
                      agents={agents}
                      pending={pendingGroups.has(group.id)}
                      selected={view?.kind === 'group' && view.groupId === group.id}
                      layout={layout}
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
        )}

        {layout === 'rail' && groups.length > 0 && (
          <>
            {(pinned.length > 0 || unpinned.length > 0 || hidden.length > 0) && (
              <div className="bot-rail-divider" role="separator" />
            )}
            <ul className="bot-rail-stack" aria-label="Teams">
              {groups.map((group) => (
                <li key={group.id}>
                  <GroupRow
                    group={group}
                    agents={agents}
                    pending={pendingGroups.has(group.id)}
                    selected={view?.kind === 'group' && view.groupId === group.id}
                    layout={layout}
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
          </>
        )}
      </nav>

      <div className="sidebar-bottom">
        {layout === 'rail' ? (
          <div className="sidebar-rail-actions">
            <SubscriptionsRail
              layout={layout}
              onOpenSubscriptions={() => onOpenSettings('account')}
            />
            <IconButton
              label="Expand sidebar"
              icon="sidebar"
              hintSide="right"
              onClick={onToggleCollapsed}
            />
            <IconButton label="New bot" icon="plus" hintSide="right" onClick={handleNewBot} />
            <IconButton
              label="New team"
              icon="compose"
              hintSide="right"
              onClick={() => setCreatingGroup(true)}
            />
            <UserChip layout={layout} onOpenSettings={onOpenSettings} />
          </div>
        ) : (
          <>
            <SubscriptionsRail
              layout={layout}
              onOpenSubscriptions={() => onOpenSettings('account')}
            />
            <UserChip layout={layout} onOpenSettings={onOpenSettings} />
          </>
        )}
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
          connected={connection.kind === 'connected'}
          onClose={() => setCreatingGroup(false)}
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
            // Read the live view: Retry from the failure toast runs this after the dialog closed.
            const current = store.getState().view
            if (current?.kind === 'group' && current.groupId === managingGroup.group.id) {
              const fallback = agents.find((agent) => agent.isDefault) ?? agents[0]
              if (fallback) store.dispatch({ type: 'select-agent', agentId: fallback.id })
            }
          }}
        />
      )}
      <PanelResizeHandle
        label="Resize sidebar"
        edge="end"
        value={layout === 'rail' ? SIDEBAR_RAIL_WIDTH : width}
        min={widthMin}
        max={widthMax}
        direction={1}
        onChange={onWidthChange}
        onReset={onWidthReset}
        onDragChange={onResizeDragChange}
        onCollapse={onCollapseToRail}
      />
    </aside>
  )
}
