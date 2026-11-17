import type { BrowserAppShortcut } from '../../shared/browser'

/**
 * Pane keyboard chords from spec 0013 (Focus and keyboard).
 *
 * macOS uses ⌘. Linux/Windows use Ctrl+Shift for letter/Enter chords so
 * Ctrl+D / Ctrl+W still reach the shell. Arrow chords use Ctrl+Alt
 * (focus) and Ctrl+Alt+Shift (move) so focus and move stay distinct when
 * the app modifier already includes Shift.
 */

export type PaneKeyAction =
  | { readonly type: 'split'; readonly direction: 'row' | 'column' }
  | { readonly type: 'new-tab' }
  | { readonly type: 'focus'; readonly direction: 'left' | 'right' | 'up' | 'down' }
  | { readonly type: 'move'; readonly direction: 'left' | 'right' | 'up' | 'down' }
  | { readonly type: 'maximize' }
  | { readonly type: 'pop-out' }
  | { readonly type: 'close' }
  | { readonly type: 'cycle-region' }

type KeyFields = Pick<KeyboardEvent, 'key' | 'code' | 'shiftKey' | 'ctrlKey' | 'altKey' | 'metaKey'>

function isMac(platform: string): boolean {
  return platform === 'darwin'
}

function arrowDirection(key: string): 'left' | 'right' | 'up' | 'down' | null {
  switch (key) {
    case 'ArrowLeft':
      return 'left'
    case 'ArrowRight':
      return 'right'
    case 'ArrowUp':
      return 'up'
    case 'ArrowDown':
      return 'down'
    default:
      return null
  }
}

/** True when focus sits inside a modal dialog or the command palette. */
export function isShortcutBlockedTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  return Boolean(
    target.closest('[role="dialog"], [role="alertdialog"], [data-workspace-keys="ignore"]'),
  )
}

/**
 * Match a pane shortcut. Returns null when the event is not a pane chord.
 * Callers should `preventDefault` when this returns an action.
 */
export function matchPaneKey(event: KeyFields, platform: string): PaneKeyAction | null {
  const mac = isMac(platform)
  const arrow = arrowDirection(event.key)

  if (event.key === 'F6' && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
    return { type: 'cycle-region' }
  }

  if (mac) {
    if (!event.metaKey || event.ctrlKey) return null

    if (arrow && event.altKey) {
      return event.shiftKey
        ? { type: 'move', direction: arrow }
        : { type: 'focus', direction: arrow }
    }

    if (event.altKey) return null

    if (event.code === 'KeyT' && !event.shiftKey) {
      return { type: 'new-tab' }
    }
    if (event.code === 'KeyD') {
      return event.shiftKey
        ? { type: 'split', direction: 'column' }
        : { type: 'split', direction: 'row' }
    }
    if ((event.key === 'Enter' || event.code === 'Enter') && event.shiftKey) {
      return { type: 'maximize' }
    }
    if (event.code === 'KeyO' && event.shiftKey) {
      return { type: 'pop-out' }
    }
    if (event.code === 'KeyW' && !event.shiftKey) {
      return { type: 'close' }
    }
    return null
  }

  // Linux / Windows
  if (arrow) {
    if (!event.ctrlKey || !event.altKey || event.metaKey) return null
    return event.shiftKey ? { type: 'move', direction: arrow } : { type: 'focus', direction: arrow }
  }

  // New tab uses Ctrl+T (like a browser), not Ctrl+Shift+T (#191).
  if (
    event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    !event.shiftKey &&
    event.code === 'KeyT'
  ) {
    return { type: 'new-tab' }
  }

  if (!event.ctrlKey || !event.shiftKey || event.metaKey) return null

  if (event.code === 'KeyD') {
    // Extra Alt distinguishes split-down from split-right (Shift is already in the base).
    return event.altKey
      ? { type: 'split', direction: 'column' }
      : { type: 'split', direction: 'row' }
  }
  if ((event.key === 'Enter' || event.code === 'Enter') && !event.altKey) {
    return { type: 'maximize' }
  }
  if (event.code === 'KeyO' && !event.altKey) {
    return { type: 'pop-out' }
  }
  if (event.code === 'KeyW' && !event.altKey) {
    return { type: 'close' }
  }
  return null
}

/** Human-readable shortcut strings for tooltips and DESIGN.md. */
export function paneShortcutLabels(platform: string): {
  newTab: string
  splitRight: string
  splitDown: string
  focus: string
  move: string
  maximize: string
  popOut: string
  close: string
  cycleRegion: string
} {
  if (isMac(platform)) {
    return {
      newTab: '⌘T',
      splitRight: '⌘D',
      splitDown: '⌘⇧D',
      focus: '⌘⌥←↑↓→',
      move: '⌘⌥⇧←↑↓→',
      maximize: '⌘⇧↩',
      popOut: '⌘⇧O',
      close: '⌘W',
      cycleRegion: 'F6',
    }
  }
  return {
    newTab: 'Ctrl+T',
    splitRight: 'Ctrl+Shift+D',
    splitDown: 'Ctrl+Alt+Shift+D',
    focus: 'Ctrl+Alt+←↑↓→',
    move: 'Ctrl+Alt+Shift+←↑↓→',
    maximize: 'Ctrl+Shift+Enter',
    popOut: 'Ctrl+Shift+O',
    close: 'Ctrl+Shift+W',
    cycleRegion: 'F6',
  }
}

/** Space-separated list for `aria-keyshortcuts` on the workspace. */
export function paneAriaKeyshortcuts(platform: string): string {
  const labels = paneShortcutLabels(platform)
  if (isMac(platform)) {
    return 'Meta+T Meta+D Meta+Shift+D Meta+Alt+ArrowLeft Meta+Alt+Shift+ArrowLeft Meta+Shift+Enter Meta+Shift+O Meta+W F6'
  }
  return `${labels.newTab} ${labels.splitRight} ${labels.splitDown} Control+Alt+ArrowLeft Control+Alt+Shift+ArrowLeft ${labels.maximize} ${labels.popOut} ${labels.close} F6`
}

/** Map a guest-relayed shortcut to a pane action. */
export function paneActionFromBrowserShortcut(shortcut: BrowserAppShortcut): PaneKeyAction | null {
  switch (shortcut) {
    case 'new-tab':
      return { type: 'new-tab' }
    case 'split-right':
      return { type: 'split', direction: 'row' }
    case 'split-down':
      return { type: 'split', direction: 'column' }
    case 'focus-left':
      return { type: 'focus', direction: 'left' }
    case 'focus-right':
      return { type: 'focus', direction: 'right' }
    case 'focus-up':
      return { type: 'focus', direction: 'up' }
    case 'focus-down':
      return { type: 'focus', direction: 'down' }
    case 'move-left':
      return { type: 'move', direction: 'left' }
    case 'move-right':
      return { type: 'move', direction: 'right' }
    case 'move-up':
      return { type: 'move', direction: 'up' }
    case 'move-down':
      return { type: 'move', direction: 'down' }
    case 'maximize':
      return { type: 'maximize' }
    case 'pop-out':
      return { type: 'pop-out' }
    case 'close-pane':
      return { type: 'close' }
    default:
      return null
  }
}
