import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { useAssistantState } from '../assistant/context'
import { openSessionKey } from '../assistant/store'
import { PaneBody } from './PaneBodies'
import { PaneSplitHandle } from './PaneSplitHandle'
import { findPane, isPane, listPanes, type LayoutNode } from './splitTree'
import { useWorkspaceKeyboard } from './useWorkspaceKeyboard'
import {
  bindChatPane,
  evenWorkspaceSplit,
  focusPane,
  nudgeWorkspaceSplit,
  resizeWorkspaceSplit,
  useWorkspaceState,
} from './workspaceStore'
import './workspace.css'

function SplitView({
  node,
  focusedPaneId,
  maximizedPaneId,
  onOpenConnection,
  onDragChange,
}: {
  node: LayoutNode
  focusedPaneId: string
  maximizedPaneId: string | null
  onOpenConnection(): void
  onDragChange: (dragging: boolean) => void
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

/**
 * Center-column workspace: split tree of chat / terminal / run panes.
 * Keyboard split/focus/move/maximize/close land here (#115). Pop-out, restore,
 * browser, and palette workspace actions are later issues.
 *
 * Pane bodies use stable `key={pane.id}` under each slot. A later pass can move
 * to a flat host + portals (ADR 0010) if remounts during tree edits become an issue.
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
        onOpenConnection={onOpenConnection}
        onDragChange={setResizing}
      />
    </div>
  )
}
