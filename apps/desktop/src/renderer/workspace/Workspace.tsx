import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { useAssistant, useAssistantState } from '../assistant/context'
import { mainSessionKey } from '../../shared/assistant'
import { openSessionKey, selectAgents } from '../assistant/store'
import { PANE_SHOWN_EVENT } from '../assistant/stickToBottom'
import { guestWebContentsId } from '../browser/guestRegistry'
import { RunLaunchHost } from '../runs/LaunchDialogs'
import { PaneBody } from './PaneBodies'
import { PaneSplitHandle } from './PaneSplitHandle'
import {
  findPane,
  isPane,
  isTabs,
  listPanes,
  listTabGroups,
  type LayoutNode,
  type PaneNode,
  type TabsNode,
} from './splitTree'
import { tabElementId, tabPanelId } from './paneLabel'
import { TabDragLayer } from './TabDragLayer'
import { TabStrip } from './TabStrip'
import { cancelTabDrag, useTabDrag } from './tabDrag'
import { focusPaneContent } from './focusPaneContent'
import { useWorkspaceKeyboard } from './useWorkspaceKeyboard'
import {
  bindChatPane,
  dismissWorkspaceLoadNotice,
  evenWorkspaceSplit,
  focusPane,
  getWorkspaceState,
  nudgeWorkspaceSplit,
  openUrlInPane,
  replaceChatPaneRef,
  resizeWorkspaceSplit,
  restoredChatSessionKey,
  useWorkspaceState,
} from './workspaceStore'
import './workspace.css'

/**
 * One detached element per pane id. Pane bodies render into it through a
 * portal, and the slot in the split tree only adopts it. Closing, splitting,
 * or moving a sibling reshapes the tree (a split collapses, a pane changes
 * depth), but the body's React parent never changes, so it keeps its state:
 * the chat draft, an open Worker pane, the Worker dock, terminals (#325).
 */
type PaneHosts = {
  get(paneId: string): HTMLElement
  prune(liveIds: ReadonlySet<string>): void
}

function createPaneHosts(): PaneHosts {
  const hosts = new Map<string, HTMLElement>()
  return {
    get(paneId) {
      let host = hosts.get(paneId)
      if (!host) {
        host = document.createElement('div')
        host.className = 'workspace-slot-host'
        // Portal content does not bubble React events through the slot, so focus on press here.
        host.addEventListener('pointerdown', () => focusPane(paneId))
        hosts.set(paneId, host)
      }
      return host
    },
    prune(liveIds) {
      for (const [paneId, host] of hosts) {
        if (liveIds.has(paneId)) continue
        host.remove()
        hosts.delete(paneId)
      }
    },
  }
}

function PaneSlot({
  pane,
  hosts,
  focusedPaneId,
  maximizedPaneId,
  tab,
}: {
  pane: PaneNode
  hosts: PaneHosts
  focusedPaneId: string
  maximizedPaneId: string | null
  tab?: { readonly active: boolean }
}): ReactNode {
  const slot = useRef<HTMLDivElement>(null)
  const maximized = maximizedPaneId === pane.id
  const concealed = Boolean(maximizedPaneId) && !maximized

  useLayoutEffect(() => {
    const element = slot.current
    if (!element) return
    const host = hosts.get(pane.id)
    const reattached =
      (host.parentElement !== null && host.parentElement !== element) ||
      (host.parentElement === null && host.childElementCount > 0)
    if (host.parentElement !== element) element.appendChild(host)
    if (reattached) host.dispatchEvent(new CustomEvent(PANE_SHOWN_EVENT))
    return () => {
      if (host.parentElement === element) element.removeChild(host)
    }
  }, [hosts, pane.id])

  return (
    <div
      ref={slot}
      className="workspace-slot"
      data-pane-id={pane.id}
      data-focused={pane.id === focusedPaneId || undefined}
      data-maximized={maximized || undefined}
      data-concealed={concealed || undefined}
      data-tab-hidden={(tab && !tab.active) || undefined}
      role={tab ? 'tabpanel' : undefined}
      id={tab ? tabPanelId(pane.id) : undefined}
      aria-labelledby={tab ? tabElementId(pane.id) : undefined}
    />
  )
}

function TabGroupView({
  group,
  hosts,
  focusedPaneId,
  maximizedPaneId,
}: {
  group: TabsNode
  hosts: PaneHosts
  focusedPaneId: string
  maximizedPaneId: string | null
}): ReactNode {
  const focused = group.tabs.some((tab) => tab.id === focusedPaneId)
  return (
    <div className="workspace-tabs" data-tabs-id={group.id} data-focused={focused || undefined}>
      <TabStrip group={group} focused={focused} />
      <div className="workspace-tabs-body">
        {group.tabs.map((tab) => (
          <PaneSlot
            key={tab.id}
            pane={tab}
            hosts={hosts}
            focusedPaneId={focusedPaneId}
            maximizedPaneId={maximizedPaneId}
            tab={{ active: tab.id === group.activeId }}
          />
        ))}
      </div>
    </div>
  )
}

function SplitView({
  node,
  hosts,
  focusedPaneId,
  maximizedPaneId,
  onDragChange,
}: {
  node: LayoutNode
  hosts: PaneHosts
  focusedPaneId: string
  maximizedPaneId: string | null
  onDragChange: (dragging: boolean) => void
}): ReactNode {
  if (isPane(node)) {
    return (
      <PaneSlot
        pane={node}
        hosts={hosts}
        focusedPaneId={focusedPaneId}
        maximizedPaneId={maximizedPaneId}
      />
    )
  }
  if (isTabs(node)) {
    return (
      <TabGroupView
        group={node}
        hosts={hosts}
        focusedPaneId={focusedPaneId}
        maximizedPaneId={maximizedPaneId}
      />
    )
  }

  const orientation = node.direction === 'row' ? 'vertical' : 'horizontal'
  const template = node.sizes
    .flatMap((size, index) =>
      index < node.sizes.length - 1 ? [`${size}fr`, '0px'] : [`${size}fr`],
    )
    .join(' ')

  const items: ReactNode[] = []
  node.children.forEach((child, index) => {
    items.push(
      <div key={child.id} className="workspace-split-child">
        <SplitView
          node={child}
          hosts={hosts}
          focusedPaneId={focusedPaneId}
          maximizedPaneId={maximizedPaneId}
          onDragChange={onDragChange}
        />
      </div>,
    )
    if (index < node.children.length - 1) {
      items.push(
        <PaneSplitHandle
          key={`${node.id}-gutter-${index}`}
          orientation={orientation}
          label={
            orientation === 'vertical' ? 'Resize panes horizontally' : 'Resize panes vertically'
          }
          index={index}
          sizes={node.sizes}
          onResize={(sizes) => resizeWorkspaceSplit(node.id, sizes)}
          onNudge={(delta) => nudgeWorkspaceSplit(node.id, index, delta)}
          onReset={() => evenWorkspaceSplit(node.id)}
          onDragChange={onDragChange}
        />,
      )
    }
  })

  return (
    <div
      className="workspace-split"
      data-direction={node.direction}
      style={{ '--split-template': template } as CSSProperties}
    >
      {items}
    </div>
  )
}

function focusAfter(paneId: string | null): void {
  if (!paneId) return
  const pane = findPane(getWorkspaceState().tree, paneId)
  if (!pane) return
  requestAnimationFrame(() => focusPaneContent(pane.id, pane.kind))
}

/**
 * Center-column workspace: chat / terminal / run / browser panes.
 * Restores layout from main (`workspace-layout.json`). Pane keyboard,
 * guest-relayed shortcuts, and pop-out land here (#115 / #138 / #140 / #144).
 * Browser guests mount here (#119). Palette workspace actions: #121.
 */
export function Workspace({
  onOpenConnection,
  onNewBot,
  onOpenAccount,
}: {
  onOpenConnection(): void
  onNewBot?(): void
  onOpenAccount?(): void
}) {
  const workspace = useWorkspaceState()
  const assistant = useAssistantState()
  const { store } = useAssistant()
  const [resizing, setResizing] = useState(false)
  const tabDrag = useTabDrag()
  const dragging = resizing || tabDrag !== null
  const openKey = openSessionKey(assistant)
  const panes = useMemo(() => listPanes(workspace.tree), [workspace.tree])
  const hiddenTabIds = useMemo(
    () =>
      new Set(
        listTabGroups(workspace.tree).flatMap((group) =>
          group.tabs.filter((tab) => tab.id !== group.activeId).map((tab) => tab.id),
        ),
      ),
    [workspace.tree],
  )
  const chatRestoreDone = useRef(false)
  const keyshortcuts = useWorkspaceKeyboard()
  const [hosts] = useState(createPaneHosts)

  useEffect(() => cancelTabDrag, [])

  useEffect(() => {
    hosts.prune(new Set(panes.map((pane) => pane.id)))
  }, [hosts, panes])

  useEffect(() => {
    const onMeasurePanes = (event: Event) => {
      const lean = (event as CustomEvent<{ lean?: boolean }>).detail?.lean !== false
      void import('../runs/terminal/measurePanes').then((mod) => mod.runMeasurePanesFixture(lean))
    }
    window.addEventListener('maru:measure-memory-panes', onMeasurePanes)
    return () => window.removeEventListener('maru:measure-memory-panes', onMeasurePanes)
  }, [])

  useEffect(() => {
    if (!workspace.hydrated) return

    if (!chatRestoreDone.current && assistant.index.server?.kind !== 'connecting') {
      chatRestoreDone.current = true
      const restored = restoredChatSessionKey(workspace.tree)
      if (restored) {
        const known = assistant.index.sessions.some((session) => session.key === restored)
        if (known) {
          store.dispatch({ type: 'select-session', sessionKey: restored })
          return
        }
        const agentId = /^agent:([^:]+):/.exec(restored)?.[1]
        const agent =
          selectAgents(assistant).find((candidate) => candidate.id === agentId) ??
          selectAgents(assistant)[0]
        const chatPane = panes.find((pane) => pane.kind === 'chat' && pane.ref === restored)
        if (agent) {
          const main = mainSessionKey(agent.id)
          if (chatPane) replaceChatPaneRef(chatPane.id, main)
          store.dispatch({ type: 'select-agent', agentId: agent.id })
        }
        return
      }
    }

    if (chatRestoreDone.current) bindChatPane(openKey)
  }, [workspace.hydrated, workspace.tree, assistant, panes, store, openKey])

  // Guest window.open → new browser pane (spec 0013). Chat/terminal links use openUrlInPane too.
  useEffect(() => {
    const api = window.maru?.browser
    if (!api?.onOpenUrl) return
    return api.onOpenUrl((event) => {
      const from = listPanes(getWorkspaceState().tree).find(
        (pane) =>
          pane.kind === 'browser' && guestWebContentsId(pane.id) === event.guestWebContentsId,
      )
      openUrlInPane(event.url, from ? { fromPaneId: from.id } : undefined)
      focusAfter(getWorkspaceState().focusedPaneId)
    })
  }, [])

  const layoutNode: LayoutNode = workspace.tree

  return (
    <div
      className="workspace"
      role="group"
      aria-label="Workspace"
      aria-keyshortcuts={keyshortcuts}
      tabIndex={-1}
      data-pane-count={panes.length}
      data-resizing={resizing || undefined}
      data-tab-dragging={tabDrag ? tabDrag.source.kind : undefined}
      data-maximized={workspace.maximizedPaneId || undefined}
    >
      {workspace.loadNotice && (
        <div className="workspace-layout-notice" role="status">
          <span>{workspace.loadNotice}</span>
          <button
            type="button"
            className="link-button"
            onClick={() => dismissWorkspaceLoadNotice()}
          >
            Dismiss
          </button>
        </div>
      )}
      <SplitView
        node={layoutNode}
        hosts={hosts}
        focusedPaneId={workspace.focusedPaneId}
        maximizedPaneId={workspace.maximizedPaneId}
        onDragChange={setResizing}
      />
      {panes.map((pane) => {
        const maximized = workspace.maximizedPaneId === pane.id
        return createPortal(
          <PaneBody
            pane={pane}
            focused={pane.id === workspace.focusedPaneId}
            maximized={maximized}
            concealed={
              (Boolean(workspace.maximizedPaneId) && !maximized) || hiddenTabIds.has(pane.id)
            }
            pointerPassthrough={dragging}
            onOpenConnection={onOpenConnection}
            onNewBot={onNewBot}
            onOpenAccount={onOpenAccount}
          />,
          hosts.get(pane.id),
          pane.id,
        )
      })}
      <TabDragLayer />
      {window.maru?.runs ? <RunLaunchHost /> : null}
    </div>
  )
}
