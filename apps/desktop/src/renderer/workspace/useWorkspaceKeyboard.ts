import { useEffect } from 'react'
import { useAssistant } from '../assistant/context'
import { findPane } from './splitTree'
import { focusPaneContent, cycleWorkspaceRegion } from './focusPaneContent'
import { isShortcutBlockedTarget, matchPaneKey, paneAriaKeyshortcuts } from './workspaceKeys'
import {
  closeWorkspacePane,
  focusNeighborPane,
  getWorkspaceState,
  moveFocusedPane,
  requestClosePane,
  splitFocusedPane,
  toggleMaximizeFocused,
} from './workspaceStore'

function focusAfterAction(paneId: string | null): void {
  if (!paneId) return
  const pane = findPane(getWorkspaceState().tree, paneId)
  if (!pane) return
  // Defer so React can commit the new tree / focused attributes first.
  requestAnimationFrame(() => focusPaneContent(pane.id, pane.kind))
}

/**
 * Window-level pane shortcuts (spec 0013). Skips dialogs and the palette.
 * Pop-out (⌘⇧O) and the command palette are separate issues.
 */
export function useWorkspaceKeyboard(): string {
  const { platform } = useAssistant()

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isShortcutBlockedTarget(event.target)) return
      const action = matchPaneKey(event, platform)
      if (!action) return

      event.preventDefault()
      event.stopPropagation()

      switch (action.type) {
        case 'split': {
          const id = splitFocusedPane(action.direction)
          focusAfterAction(id)
          return
        }
        case 'focus': {
          const id = focusNeighborPane(action.direction)
          focusAfterAction(id)
          return
        }
        case 'move': {
          const id = moveFocusedPane(action.direction)
          focusAfterAction(id)
          return
        }
        case 'maximize': {
          toggleMaximizeFocused()
          focusAfterAction(getWorkspaceState().focusedPaneId)
          return
        }
        case 'close': {
          const state = getWorkspaceState()
          const pane = findPane(state.tree, state.focusedPaneId)
          if (!pane) return
          if (pane.kind === 'terminal' && pane.ref) {
            requestClosePane(pane.id)
            return
          }
          closeWorkspacePane(pane.id)
          focusAfterAction(getWorkspaceState().focusedPaneId)
          return
        }
        case 'cycle-region': {
          cycleWorkspaceRegion()
          return
        }
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [platform])

  return paneAriaKeyshortcuts(platform)
}
