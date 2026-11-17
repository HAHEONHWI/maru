import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { useAssistant, useAssistantState } from '../assistant/context'
import { openSessionKey, selectAgents } from '../assistant/store'
import { guestWebContentsId } from '../browser/guestRegistry'
import { PaneBody } from './PaneBodies'
import { PaneSplitHandle } from './PaneSplitHandle'
import { findPane, isPane, listPanes, type LayoutNode } from './splitTree'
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

function SplitView({
  node,
  focusedPaneId,
  maximizedPaneId,
  pointerPassthrough,
  onOpenConnection,
  onDragChange,
}: {
  node: LayoutNode
  focusedPaneId: string
  maximizedPaneId: string | null
  pointerPassthrough: boolean
  onOpenConnection(): void
  onDragChange: (dragging: boolean) => void
}): ReactNode {
  if (isPane(node)) {
    const maximized = maximizedPaneId === node.id
    const concealed = Boolean(maximizedPaneId) && !maximized
    return (
      <div
        className="workspace-slot"
        data-pane-id={node.id}
        data-focused={node.id === focusedPaneId || undefined}
        data-maximized={maximized || undefined}
        data-concealed={concealed || undefined}
        onPointerDown={() => focusPane(node.id)}
      >
        <PaneBody
          key={node.id}
          pane={node}
          focused={node.id === focusedPaneId}
          maximized={maximized}
          concealed={concealed}
          pointerPassthrough={pointerPassthrough}
          onOpenConnection={onOpenConnection}
        />
      </div>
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
          focusedPaneId={focusedPaneId}
          maximizedPaneId={maximizedPaneId}
          pointerPassthrough={pointerPassthrough}
          onOpenConnection={onOpenConnection}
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
export function Workspace({ onOpenConnection }: { onOpenConnection(): void }) {
  const workspace = useWorkspaceState()
  const assistant = useAssistantState()
  const { store } = useAssistant()
  const [resizing, setResizing] = useState(false)
  const openKey = openSessionKey(assistant)
  const panes = useMemo(() => listPanes(workspace.tree), [workspace.tree])
  const chatRestoreDone = useRef(false)
  const keyshortcuts = useWorkspaceKeyboard()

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

    if (!chatRestoreDone.current && assistant.index.connection.kind !== 'connecting') {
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
        const newest = agent
          ? assistant.index.sessions.find(
              (session) => session.agentId === agent.id && !session.briefing,
            )
          : null
        if (chatPane) replaceChatPaneRef(chatPane.id, newest?.key ?? null)
        if (newest) store.dispatch({ type: 'select-session', sessionKey: newest.key })
        else if (agent) store.dispatch({ type: 'select-agent', agentId: agent.id })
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

  // Keep the full tree mounted when a pane is maximized so terminals and
  // browser guests are only suspended, not remounted (ADR 0010 / #123).
  const layoutNode: LayoutNode = panes.length === 1 && panes[0] ? panes[0] : workspace.tree

  return (
    <div
      className="workspace"
      role="group"
      aria-label="Workspace"
      aria-keyshortcuts={keyshortcuts}
      tabIndex={-1}
      data-pane-count={panes.length}
      data-resizing={resizing || undefined}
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
        focusedPaneId={workspace.focusedPaneId}
        maximizedPaneId={workspace.maximizedPaneId}
        pointerPassthrough={resizing}
        onOpenConnection={onOpenConnection}
        onDragChange={setResizing}
      />
    </div>
  )
}
