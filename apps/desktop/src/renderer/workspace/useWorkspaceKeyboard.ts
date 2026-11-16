import { useEffect } from 'react'
import { useAssistant } from '../assistant/context'
import { findPane } from './splitTree'
import { focusPaneContent, cycleWorkspaceRegion } from './focusPaneContent'
import {
  isShortcutBlockedTarget,
  matchPaneKey,
  paneActionFromBrowserShortcut,
  paneAriaKeyshortcuts,
  type PaneKeyAction,
} from './workspaceKeys'
import {
  closeWorkspacePane,
  focusNeighborPane,
  getWorkspaceState,
  moveFocusedPane,
  requestClosePane,
  requestPopOut,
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

function runPaneAction(action: PaneKeyAction): void {
  switch (action.type) {
    case 'split': {
      focusAfterAction(splitFocusedPane(action.direction))
      return
    }
    case 'focus': {
      focusAfterAction(focusNeighborPane(action.direction))
      return
    }
    case 'move': {
      focusAfterAction(moveFocusedPane(action.direction))
      return
    }
    case 'maximize': {
      toggleMaximizeFocused()
      focusAfterAction(getWorkspaceState().focusedPaneId)
      return
    }
    case 'pop-out': {
      const state = getWorkspaceState()
      const pane = findPane(state.tree, state.focusedPaneId)
      if (!pane) return
      requestPopOut(pane.id, pane.ref ?? pane.kind)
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
    }
  }
}

/**
 * Window-level pane shortcuts (spec 0013). Skips dialogs and the palette.
 * Also handles pane chords relayed from a focused browser guest.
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
      runPaneAction(action)
    }

    window.addEventListener('keydown', onKeyDown)
    const stopBrowser = window.maru?.browser?.onAppShortcut((shortcut) => {
      const action = paneActionFromBrowserShortcut(shortcut)
      if (action) runPaneAction(action)
    })

    return () => {
      window.removeEventListener('keydown', onKeyDown)
      stopBrowser?.()
    }
  }, [platform])

  return paneAriaKeyshortcuts(platform)
}
