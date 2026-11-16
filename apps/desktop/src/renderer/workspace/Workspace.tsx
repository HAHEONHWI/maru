import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react'
import type { BrowserAppShortcut } from '../../shared/browser'
import { useAssistantState } from '../assistant/context'
import { openSessionKey } from '../assistant/store'
import { guestWebContentsId } from '../browser/guestRegistry'
import { PaneBody } from './PaneBodies'
import { PaneSplitHandle } from './PaneSplitHandle'
import { findPane, isPane, listPanes, type LayoutNode } from './splitTree'
import { focusPaneContent } from './focusPaneContent'
import { useWorkspaceKeyboard } from './useWorkspaceKeyboard'
import {
  bindChatPane,
  closeWorkspacePane,
  evenWorkspaceSplit,
  focusNeighborPane,
  focusPane,
  getWorkspaceState,
  moveFocusedPane,
  nudgeWorkspaceSplit,
  openUrlInPane,
  requestClosePane,
  resizeWorkspaceSplit,
  splitFocusedPane,
  toggleMaximizeFocused,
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
  onWorkspaceShortcut,
}: {
  node: LayoutNode
  focusedPaneId: string
  maximizedPaneId: string | null
  pointerPassthrough: boolean
  onOpenConnection(): void
  onDragChange: (dragging: boolean) => void
  onWorkspaceShortcut?: (shortcut: BrowserAppShortcut) => void
}): ReactNode {
  if (isPane(node)) {
    return (
      <div
        className="workspace-slot"
        data-pane-id={node.id}
        data-focused={node.id === focusedPaneId || undefined}
        data-maximized={maximizedPaneId === node.id || undefined}
        onPointerDown={() => focusPane(node.id)}
      >
        <PaneBody
          key={node.id}
          pane={node}
          focused={node.id === focusedPaneId}
          maximized={maximizedPaneId === node.id}
          pointerPassthrough={pointerPassthrough}
          onOpenConnection={onOpenConnection}
          onWorkspaceShortcut={node.id === focusedPaneId ? onWorkspaceShortcut : undefined}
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
          onWorkspaceShortcut={onWorkspaceShortcut}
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
 * Center-column workspace: split tree of chat / terminal / run / browser panes.
 * Keyboard split/focus/move/maximize/close and browser guest mounting (#119).
 * Pop-out and layout restore are later issues.
 */
export function Workspace({ onOpenConnection }: { onOpenConnection(): void }) {
  const workspace = useWorkspaceState()
  const assistant = useAssistantState()
  const [resizing, setResizing] = useState(false)
  const openKey = openSessionKey(assistant)
  const panes = useMemo(() => listPanes(workspace.tree), [workspace.tree])
  const keyshortcuts = useWorkspaceKeyboard()

  useEffect(() => {
    bindChatPane(openKey)
  }, [openKey])

  // Guest window.open → new browser pane (spec 0013). Chat/terminal links are #120.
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

  const onWorkspaceShortcut = useCallback((shortcut: BrowserAppShortcut) => {
    switch (shortcut) {
      case 'close-pane': {
        const current = getWorkspaceState()
        const pane = findPane(current.tree, current.focusedPaneId)
        if (!pane) return
        if (pane.kind === 'terminal' && pane.ref) {
          requestClosePane(pane.id)
          return
        }
        closeWorkspacePane(pane.id)
        focusAfter(getWorkspaceState().focusedPaneId)
        return
      }
      case 'split-right':
        focusAfter(splitFocusedPane('row'))
        return
      case 'split-down':
        focusAfter(splitFocusedPane('column'))
        return
      case 'focus-left':
        focusAfter(focusNeighborPane('left'))
        return
      case 'focus-right':
        focusAfter(focusNeighborPane('right'))
        return
      case 'focus-up':
        focusAfter(focusNeighborPane('up'))
        return
      case 'focus-down':
        focusAfter(focusNeighborPane('down'))
        return
      case 'move-left':
        focusAfter(moveFocusedPane('left'))
        return
      case 'move-right':
        focusAfter(moveFocusedPane('right'))
        return
      case 'move-up':
        focusAfter(moveFocusedPane('up'))
        return
      case 'move-down':
        focusAfter(moveFocusedPane('down'))
        return
      case 'maximize':
        toggleMaximizeFocused()
        focusAfter(getWorkspaceState().focusedPaneId)
        return
      default:
        // palette / bot-N / pop-out / find: later issues
        break
    }
  }, [])

  const maximized = workspace.maximizedPaneId
    ? findPane(workspace.tree, workspace.maximizedPaneId)
    : null
  const layoutNode: LayoutNode =
    maximized ?? (panes.length === 1 && panes[0] ? panes[0] : workspace.tree)

  return (
    <div
      className="workspace"
      role="group"
      aria-label="Workspace"
      aria-keyshortcuts={keyshortcuts}
      tabIndex={-1}
      data-resizing={resizing || undefined}
      data-maximized={workspace.maximizedPaneId || undefined}
    >
      <SplitView
        node={layoutNode}
        focusedPaneId={workspace.focusedPaneId}
        maximizedPaneId={workspace.maximizedPaneId}
        pointerPassthrough={resizing}
        onOpenConnection={onOpenConnection}
        onDragChange={setResizing}
        onWorkspaceShortcut={onWorkspaceShortcut}
      />
    </div>
  )
}
