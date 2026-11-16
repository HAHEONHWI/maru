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
  /** Pop-out windows are a separate issue; button stays as a no-op until then. */
  onPopOut?: () => void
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
  onPopOut,
  onMaximize,
  onClose,
}: Props) {
  const maximizeLabel = maximized ? 'Restore pane' : 'Maximize pane'
  const maximizeHint = maximizeShortcut ? `${maximizeLabel} (${maximizeShortcut})` : maximizeLabel
  const closeHint = closeShortcut ? `Close pane (${closeShortcut})` : 'Close pane'

  return (
    <header className="pane-header" data-focused={focused || undefined}>
      <span className="pane-header-main">
        <Icon name={KIND_ICON[kind]} size={14} />
        <span className="pane-header-title">{title}</span>
        {secondary ? <span className="pane-header-secondary">{secondary}</span> : null}
      </span>
      <span className="pane-header-actions">
        {leadingActions}
        {onPopOut ? (
          <IconButton
            className="pane-header-button"
            label="Pop out"
            icon="share"
            iconSize={14}
            size="sm"
            onClick={onPopOut}
          />
        ) : null}
        <IconButton
          className="pane-header-button"
          label={maximizeHint}
          icon={maximized ? 'restore' : 'maximize'}
          iconSize={14}
          size="sm"
          onClick={onMaximize}
        />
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
