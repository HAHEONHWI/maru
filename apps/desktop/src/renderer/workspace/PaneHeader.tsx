import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import type { ReactNode } from 'react'
import { Icon, type IconName } from '../assistant/icons'
import { IconButton } from '../assistant/ui'
import type { PaneKind } from './splitTree'

const KIND_ICON: Record<PaneKind, IconName> = {
  chat: 'chat',
  terminal: 'terminal',
  run: 'terminal',
  browser: 'globe',
  new: 'plus',
}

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

  return (
    <header
      className="pane-header"
      data-focused={focused || undefined}
      data-popped-out={poppedOut || undefined}
    >
      <span className="pane-header-main">
        <Icon name={KIND_ICON[kind]} size={14} />
        <span className="pane-header-title">{title}</span>
        {secondary ? <span className="pane-header-secondary">{secondary}</span> : null}
      </span>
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
                  <DropdownMenu.Item
                    key={action.id}
                    className="menu-item"
                    onSelect={action.onSelect}
                  >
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
        <IconButton
          className="pane-header-button"
          label={closeHint}
          icon="close"
          iconSize={14}
          size="sm"
          onClick={onClose}
        />
      </span>
    </header>
  )
}
