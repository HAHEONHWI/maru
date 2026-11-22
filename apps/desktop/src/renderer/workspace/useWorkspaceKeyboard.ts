import { useEffect } from 'react'
import type { AppMenuAction } from '../../shared/app-menu'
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
  closeTabOrPane,
  cycleTab,
  focusNeighborPane,
  getWorkspaceState,
  moveFocusedPane,
  openNewTab,
  requestPopOut,
  selectTab,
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

/** Ignore a duplicate menu+keydown (or menu+guest-relay) pair in the same tick. */
let lastActionKey = ''
let lastActionAt = 0

function runPaneAction(action: PaneKeyAction): void {
  const key = JSON.stringify(action)
  const now = Date.now()
  if (key === lastActionKey && now - lastActionAt < 50) return
  lastActionKey = key
  lastActionAt = now

  switch (action.type) {
    case 'split': {
      focusAfterAction(splitFocusedPane(action.direction))
      return
    }
    case 'new-tab': {
      focusAfterAction(openNewTab())
      return
    }
    case 'select-tab': {
      focusAfterAction(selectTab(action.position))
      return
    }
    case 'cycle-tab': {
      focusAfterAction(cycleTab(action.delta))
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
      closeTabOrPane(pane.id)
      if (pane.kind === 'terminal' && pane.ref && findPane(getWorkspaceState().tree, pane.id)) {
        return
      }
      focusAfterAction(getWorkspaceState().focusedPaneId)
      return
    }
    case 'cycle-region': {
      cycleWorkspaceRegion()
    }
  }
}

function actionFromAppMenu(action: AppMenuAction): PaneKeyAction | null {
  if (action === 'new-tab') return { type: 'new-tab' }
  if (action === 'close-tab') return { type: 'close' }
  if (action === 'next-tab') return { type: 'cycle-tab', delta: 1 }
  if (action === 'previous-tab') return { type: 'cycle-tab', delta: -1 }
  return null
}

/**
 * Window-level pane shortcuts (spec 0013). Skips dialogs and the palette.
 * Also handles pane chords relayed from a focused browser guest, and File menu
 * accelerators (New Tab / Close Tab) so webviews cannot swallow them (#191).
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
    const stopMenu = window.maru?.appMenu?.onAction((menuAction) => {
      const action = actionFromAppMenu(menuAction)
      if (action) runPaneAction(action)
    })

    return () => {
      window.removeEventListener('keydown', onKeyDown)
      stopBrowser?.()
      stopMenu?.()
    }
  }, [platform])

  return paneAriaKeyshortcuts(platform)
}
