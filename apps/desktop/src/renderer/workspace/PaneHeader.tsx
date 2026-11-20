import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import type { DragEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '../assistant/icons'
import { IconButton } from '../assistant/ui'
import { KIND_ICON } from './paneLabel'
import type { PaneKind } from './splitTree'
import { POPOUT_DRAG_TYPE } from './tabDrag'

export type PaneMoveAction = {
  readonly id: string
  readonly label: string
  onSelect(): void
}

type Props = {
  kind: PaneKind
  title: string
  secondary?: ReactNode
  focused: boolean
  /** Extra actions before the shared pop-out / maximize / close group (e.g. Find, Library). */
  leadingActions?: ReactNode
  maximized: boolean
  maximizeShortcut?: string
  closeShortcut?: string
  popOutShortcut?: string
  /** When set, the window is a pop-out: show Dock back, hide Maximize. */
  poppedOut?: boolean
  moveActions?: readonly PaneMoveAction[]
  inTabs?: boolean
  tabSlot?: HTMLElement | null
  onTitlePointerDown?: (event: ReactPointerEvent<HTMLElement>) => void
  dockDragId?: string
  onPopOut?: () => void
  onDockBack?: () => void
  onMaximize(): void
  onClose(): void
}

/** One-line pane chrome: kind icon, title, secondary label; hover/focus-only icon controls. */
export function PaneHeader({
  kind,
  title,
  secondary,
  focused,
  leadingActions,
  maximized,
  maximizeShortcut,
  closeShortcut,
  popOutShortcut,
  poppedOut = false,
  moveActions = [],
  inTabs = false,
  tabSlot = null,
  onTitlePointerDown,
  dockDragId,
  onPopOut,
  onDockBack,
  onMaximize,
  onClose,
}: Props) {
  const maximizeLabel = maximized ? 'Restore pane' : 'Maximize pane'
  const maximizeHint = maximizeShortcut ? `${maximizeLabel} (${maximizeShortcut})` : maximizeLabel
  const closeHint = closeShortcut ? `Close pane (${closeShortcut})` : 'Close pane'
  const popOutHint = popOutShortcut ? `Pop out (${popOutShortcut})` : 'Pop out'
  const dockHint = popOutShortcut ? `Dock back (${popOutShortcut})` : 'Dock back'

  const actions = (
    <span className="pane-header-actions">
      {leadingActions}
      {moveActions.length > 0 ? (
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <IconButton
              className="pane-header-button"
              label="Move pane"
              icon="panelRight"
              iconSize={14}
              size="sm"
            />
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content className="menu" side="bottom" align="end" sideOffset={6}>
              {moveActions.map((action) => (
                <DropdownMenu.Item key={action.id} className="menu-item" onSelect={action.onSelect}>
                  {action.label}
                </DropdownMenu.Item>
              ))}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      ) : null}
      {poppedOut ? (
        onDockBack ? (
          <IconButton
            className="pane-header-button"
            label={dockHint}
            icon="share"
            iconSize={14}
            size="sm"
            onClick={onDockBack}
          />
        ) : null
      ) : onPopOut ? (
        <IconButton
          className="pane-header-button"
          label={popOutHint}
          icon="share"
          iconSize={14}
          size="sm"
          onClick={onPopOut}
        />
      ) : null}
      {!poppedOut ? (
        <IconButton
          className="pane-header-button"
          label={maximizeHint}
          icon={maximized ? 'restore' : 'maximize'}
          iconSize={14}
          size="sm"
          onClick={onMaximize}
        />
      ) : null}
      {inTabs ? null : (
        <IconButton
          className="pane-header-button"
          label={closeHint}
          icon="close"
          iconSize={14}
          size="sm"
          onClick={onClose}
        />
      )}
    </span>
  )

  if (inTabs) {
    if (!tabSlot) return null
    return createPortal(
      <div className="pane-header pane-header-merged" data-focused={focused || undefined}>
        {secondary ? <span className="pane-header-secondary">{secondary}</span> : null}
        {actions}
      </div>,
      tabSlot,
    )
  }

  function onGripDragStart(event: DragEvent<HTMLSpanElement>): void {
    if (!dockDragId) return
    event.dataTransfer.setData(POPOUT_DRAG_TYPE, dockDragId)
    event.dataTransfer.setData('text/plain', title)
    event.dataTransfer.effectAllowed = 'move'
  }

  return (
    <header
      className="pane-header"
      data-focused={focused || undefined}
      data-popped-out={poppedOut || undefined}
    >
      <span
        className="pane-header-main"
        data-draggable={onTitlePointerDown ? true : undefined}
        onPointerDown={onTitlePointerDown}
      >
        {dockDragId ? (
          <span
            className="pane-header-grip"
            draggable
            title="Drag onto a tab strip to dock as a tab"
            onDragStart={onGripDragStart}
          >
            <Icon name={KIND_ICON[kind]} size={14} />
          </span>
        ) : (
          <Icon name={KIND_ICON[kind]} size={14} />
        )}
        <span className="pane-header-title">{title}</span>
        {secondary ? <span className="pane-header-secondary">{secondary}</span> : null}
      </span>
      {actions}
    </header>
  )
}
